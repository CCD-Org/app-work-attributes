import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import {
  ISSUE_BATCH, LIST_BATCH, PROPERTY_KEY, allRules, applySeed, logWorkAvailable, chunks, epicOf, exportFields, fieldStates, fieldText, formatDuration, inRange,
  adfText, migrate, pickValues, removeField, stripOps, sinceMs, validateConfig, valuesOf, worklogRequest, exportRows,
} from './lib/attributes';
import { SEED_ID, seedFields } from './lib/dictionary';
import { compactTimesheet, monthRange, normalizeAccountIds } from './lib/timesheet';

const CONFIG_KEY = 'config';
const TIME_BUDGET_MS = 20000;   // wywolanie resolvera ma ~25 s - zostawiamy zapas na odpowiedz
const JOB_PREFIX = 'delete-job:';   // stan zadania czyszczenia historii usunietego pola
const CLEANUP_BUDGET_MS = 600000;   // konsument kolejki ma timeoutSeconds 900 - po tym czasie kontynuacja w nowym zdarzeniu
const deleteQueue = new Queue({ key: 'delete-field-history' });

const resolver = new Resolver();

/** Reguly seeda: strona (context.siteUrl, produkcja na kilku stronach) albo context.environmentType (POC vs docelowa). */
async function loadConfig(context) {
  const raw = await kvs.get(CONFIG_KEY);
  // slowniki Klient/Branza i Produkt (FRG-13): raz w kazdym srodowisku, potem konfiguracja tylko z UI
  const r = applySeed(raw, SEED_ID, seedFields(context?.environmentType, context?.siteUrl));
  if (r.error) {
    console.error(`work attributes seed ${SEED_ID}: ${r.error}`);
    return migrate(raw);
  }
  if (r.changed) await kvs.set(CONFIG_KEY, r.config);
  return r.config;
}

async function jira(method, path, body, asApp = false) {
  const res = await (asApp ? api.asApp() : api.asUser()).requestJira(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const e = await res.json();
      msg = [...(e.errorMessages || []), ...Object.values(e.errors || {})].join('; ') || msg;
    } catch { /* bez tresci */ }
    throw new Error(`Jira: ${msg}`);
  }
  return res.status === 204 ? null : res.json();
}

async function isAdmin() {
  const r = await jira('GET', route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  return Boolean(r?.permissions?.ADMINISTER?.havePermission);
}

async function timeTracking() {
  try {
    const t = await jira('GET', route`/rest/api/3/configuration/timetracking/options`);
    return { hoursPerDay: t.workingHoursPerDay || 8, daysPerWeek: t.workingDaysPerWeek || 5 };
  } catch {
    return { hoursPerDay: 8, daysPerWeek: 5 };
  }
}

/** Id regul (ze wszystkich pol), ktore pasuja do zgloszenia: pusty JQL = wszystkie zgloszenia,
 * reszta jednym wywolaniem /jql/match (ten sam JQL w kilku regulach sprawdzany raz). */
async function matchedRules(cfg, issueId) {
  const rules = [...allRules(cfg), ...(cfg.logWorkRules || [])];
  const matched = rules.filter((r) => !r.jql).map((r) => r.id);
  const jqls = [...new Set(rules.filter((r) => r.jql).map((r) => r.jql))];
  if (!jqls.length) return matched;
  const res = await jira('POST', route`/rest/api/3/jql/match`, { issueIds: [Number(issueId)], jqls });
  const hits = new Set(jqls.filter((_, i) => (res.matches?.[i]?.matchedIssues || []).map(String).includes(String(issueId))));
  return [...matched, ...rules.filter((r) => r.jql && hits.has(r.jql)).map((r) => r.id)];
}

async function issueFields(cfg, context) {
  const issue = context.extension?.issue;
  if (!issue?.id) throw new Error('No issue in context');
  const matched = await matchedRules(cfg, issue.id);
  return { issue, fields: fieldStates(cfg, matched), logWork: logWorkAvailable(cfg, matched) };
}

const safe = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (e) {
    return { error: String(e?.message || e) };
  }
};

// --- konfiguracja (strona administracyjna)
async function deleteJobs(cfg) {
  const ids = cfg.deletedFields || [];
  return (await Promise.all(ids.map((id) => kvs.get(`${JOB_PREFIX}${id}`)))).filter(Boolean)
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

resolver.define('getConfig', safe(async ({ context }) => {
  const config = await loadConfig(context);
  return { config, admin: await isAdmin(), jobs: await deleteJobs(config) };
}));

resolver.define('getDeleteJobs', safe(async ({ context }) => ({ jobs: await deleteJobs(await loadConfig(context)) })));

// trwale usuniecie pola: od razu z konfiguracji (formularz, panel, eksport), wartosci z worklogow - zadanie w tle
resolver.define('deleteField', safe(async ({ payload, context }) => {
  if (!(await isAdmin())) return { error: 'Only Jira administrators can delete fields' };
  const cfg = await loadConfig(context);
  const field = cfg.fields.find((f) => f.id === payload?.fieldId);
  if (!field) return { error: 'This field no longer exists - reload the page' };
  if (String(payload?.confirm || '').trim() !== field.label) return { error: `Type the field name "${field.label}" exactly to confirm` };
  const config = removeField(cfg, field.id);
  await kvs.set(`${JOB_PREFIX}${field.id}`, {
    fieldId: field.id, label: field.label, status: 'running', scanned: 0, cleaned: 0, failed: 0,
    startedAt: new Date().toISOString(), by: context.accountId || '',
  });
  await kvs.set(CONFIG_KEY, config);
  await deleteQueue.push({ body: { fieldId: field.id, since: 0 } });
  return { config, jobs: await deleteJobs(config) };
}));

resolver.define('getJiraFields', safe(async () => {
  const r = await jira('GET', route`/rest/api/3/field`);
  return { fields: (r || []).filter((f) => f.custom).map((f) => ({ id: f.id, name: f.name })).sort((a, b) => a.name.localeCompare(b.name)) };
}));

resolver.define('saveConfig', safe(async ({ payload }) => {
  if (!(await isAdmin())) return { error: 'Only Jira administrators can change work attributes' };
  const r = validateConfig(payload?.config, await kvs.get(CONFIG_KEY));
  if (r.error) return r;
  const withJql = [...allRules(r.config), ...(r.config.logWorkRules || []).map((x) => ({ ...x, logWork: true }))].filter((x) => x.jql);
  if (withJql.length) {
    const p = await jira('POST', route`/rest/api/3/jql/parse?validation=strict`, { queries: withJql.map((x) => x.jql) });
    const bad = (p.queries || []).map((q, i) => ({ q, rule: withJql[i] })).filter(({ q }) => q.errors?.length);
    if (bad.length) {
      const where = ({ fieldId, fieldLabel, id, logWork }) => {
        if (logWork) return `Log work availability, rule ${r.config.logWorkRules.findIndex((x) => x.id === id) + 1}`;
        const f = r.config.fields.find((x) => x.id === fieldId);
        return `${fieldLabel}, rule ${f.rules.findIndex((x) => x.id === id) + 1}`;
      };
      return { error: bad.map(({ q, rule }) => `${where(rule)}: ${q.errors.join('; ')}`).join(' | ') };
    }
  }
  await kvs.set(CONFIG_KEY, r.config);
  return { config: r.config };
}));

// --- Log work (akcja zgloszenia)
resolver.define('getLogForm', safe(async ({ context }) => {
  const { fields, logWork } = await issueFields(await loadConfig(context), context);
  return logWork ? { fields } : { unavailable: true };
}));

resolver.define('logWork', safe(async ({ payload, context }) => {
  const { issue, fields, logWork } = await issueFields(await loadConfig(context), context);
  if (!logWork) return { error: 'Log work (with category) is not available on this issue.' };
  const r = worklogRequest(payload || {}, fields, await timeTracking());
  if (r.error) return r;
  const w = await jira('POST', route`/rest/api/3/issue/${issue.key}/worklog`, r.body);
  return { id: w.id, logged: formatDuration(r.body.timeSpentSeconds) };
}));

// --- panel zgloszenia: worklogi z wartosciami pol, uzupelnienie brakujacych
resolver.define('getIssueWorklogs', safe(async ({ context }) => {
  const cfg = await loadConfig(context);
  const { issue, fields, logWork } = await issueFields(cfg, context);
  const r = await jira('GET', route`/rest/api/3/issue/${issue.key}/worklog?expand=properties&maxResults=5000`);
  const worklogs = (r.worklogs || []).map((w) => ({
    id: w.id, author: w.author?.displayName || '', started: w.started, time: formatDuration(w.timeSpentSeconds || 0),
    values: valuesOf(w, cfg), comment: adfText(w.comment),
  })).sort((a, b) => String(b.started).localeCompare(String(a.started)));
  // kolumny: pola wg regul + pola, ktore maja wartosci w istniejacych worklogach
  const used = new Set(worklogs.flatMap((w) => Object.keys(w.values)));
  const columns = cfg.fields.filter((f) => fields.some((x) => x.id === f.id) || used.has(f.id))
    .map((f) => ({ id: f.id, label: f.label, editable: fields.some((x) => x.id === f.id) }));
  return { worklogs, columns, fields, logWork };
}));

resolver.define('setValue', safe(async ({ payload, context }) => {
  const { issue, fields } = await issueFields(await loadConfig(context), context);
  const field = fields.find((f) => f.id === payload?.fieldId);
  if (!field) return { error: 'This field does not apply to this issue' };
  const v = pickValues({ [field.id]: payload.valueId }, [{ ...field, state: 'required' }]);
  if (v.error) return v;
  // uprawnienia: Jira pozwala zmienic wlasciwosc tylko temu, kto moze edytowac worklog
  const path = route`/rest/api/3/issue/${issue.key}/worklog/${payload.worklogId}/properties/${PROPERTY_KEY}`;
  let current = {};
  try {
    current = (await jira('GET', path))?.value || {};
  } catch { /* brak wlasciwosci */ }
  await jira('PUT', path, { ...current, ...v.values });
  return { ok: true };
}));

// --- eksport (strona globalna): zbiorczo, bez limitu liczby zgloszen
async function issuesById(ids, cfg, over) {
  const fetchIssues = async (idList, fields) => {
    const out = {};
    for (const batch of chunks(idList, ISSUE_BATCH)) {
      const r = await jira('POST', route`/rest/api/3/search/jql`, { jql: `id in (${batch.join(',')})`, fields, maxResults: ISSUE_BATCH });
      for (const is of r.issues || []) out[is.id] = is;
      if (over()) throw new Error('Export took too long - choose a shorter range or a project');
    }
    return out;
  };
  const issues = await fetchIssues(ids, ['summary', 'project', 'parent', 'issuetype']);
  // epik: rodzic na poziomie 1; dla podzadan - rodzic rodzica
  const epics = {};
  const via = {};
  for (const is of Object.values(issues)) {
    const e = epicOf(is);
    if (e.epic) epics[is.id] = e.epic;
    else if (e.via) via[is.id] = e.via;
  }
  if (Object.keys(via).length) {
    const parents = await fetchIssues([...new Set(Object.values(via))], ['summary', 'parent', 'issuetype']);
    for (const [id, pid] of Object.entries(via)) {
      const e = parents[pid] && epicOf(parents[pid]);
      if (e?.epic) epics[id] = e.epic;
    }
  }
  // produkt: pole na epiku (konfiguracja)
  let products = {};
  const epicIds = [...new Set(Object.values(epics).map((e) => e.id))];
  if (cfg.productField && epicIds.length) {
    const byId = await fetchIssues(epicIds, [cfg.productField]);
    products = Object.fromEntries(Object.entries(byId).map(([id, is]) => [id, fieldText((is.fields || {})[cfg.productField])]));
  }
  return Object.fromEntries(Object.entries(issues).map(([id, is]) => {
    const e = epics[id];
    const f = is.fields || {};
    return [id, {
      key: is.key, summary: f.summary || '', project: f.project?.key, projectName: f.project?.name || '',
      epic: e?.key || '', epicSummary: e?.summary || '', product: e ? products[e.id] || '' : '',
    }];
  }));
}

/** Worklogi z zakresu dat (uprawnienia zalogowanego uzytkownika) z danymi zgloszen -> { worklogs, issues, scanned } albo { error }. */
async function collectWorklogs(from, to, cfg, authors = null) {
  const pick = authors ? new Set(authors) : null;   // FRG-33: tylko wybrane osoby - mniej zgloszen do pobrania
  const t0 = Date.now();
  const over = () => Date.now() - t0 > TIME_BUDGET_MS;
  // 1) id worklogow zmienionych od "from" (minus zapas), strony po 1000
  const ids = [];
  let since = sinceMs(from);
  for (;;) {
    const page = await jira('GET', route`/rest/api/3/worklog/updated?since=${since}`);
    ids.push(...(page.values || []).map((v) => v.worklogId));
    if (page.lastPage || !page.values?.length) break;
    if (over()) return { error: 'Too many worklogs changed since this date to load in one go - choose a shorter range' };
    since = page.until;
  }
  // 2) worklogi z wartosciami pol, do 1000 w jednym zapytaniu; od razu filtr zakresu dat
  const worklogs = [];
  for (const batch of chunks(ids, LIST_BATCH)) {
    const list = await jira('POST', route`/rest/api/3/worklog/list?expand=properties`, { ids: batch });
    worklogs.push(...(list || []).filter((w) => inRange(w, from, to) && (!pick || pick.has(w.author?.accountId))));
    if (over()) return { error: 'Loading took too long - choose a shorter range' };
  }
  // 3) zgloszenia, epiki i produkt
  const issues = await issuesById([...new Set(worklogs.map((w) => String(w.issueId)))], cfg, over);
  return { worklogs, issues, scanned: ids.length };
}

/** Worklogi okresu z polami (pobieranie "Download worklogs" w Timesheet). */
resolver.define('exportWorklogs', safe(async ({ payload, context }) => {
  const { from, to, project, fieldId, valueId, accountIds } = payload || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) {
    return { error: 'Choose a valid date range' };
  }
  const cfg = await loadConfig(context);
  const c = await collectWorklogs(from, to, cfg, normalizeAccountIds(accountIds));
  if (c.error) return c;
  const { worklogs, issues, scanned } = c;
  const rows = exportRows(worklogs, issues, cfg, { from, to, project: project || '', fieldId, valueId });
  return { rows, fields: exportFields(cfg), scanned };
}));

/** Timesheet (FRG-22): miesiac 'YYYY-MM' + 1..3 miesiace -> zwarte wpisy (sumy w sekundach) + nazwy; grupowanie robi frontend (FRG-28). */
resolver.define('getTimesheet', safe(async ({ payload, context }) => {
  const range = monthRange(payload?.month, payload?.months ?? 1);
  if (range.error) return range;
  const cfg = await loadConfig(context);
  const c = await collectWorklogs(range.from, range.to, cfg, normalizeAccountIds(payload?.accountIds));
  if (c.error) return c;
  const rows = exportRows(c.worklogs, c.issues, cfg, { from: range.from, to: range.to });
  const names = Object.fromEntries(Object.values(c.issues).map((i) => [i.project, i.projectName]));
  return { ...range, ...compactTimesheet(rows, names), scanned: c.scanned };
}));

export const handler = resolver.getDefinitions();

/** Konsument kolejki delete-field-history: wszystkie worklogi instancji (/worklog/updated od poczatku, strony po 1000)
 * -> usuniecie wartosci pola z wlasciwosci. Jako aplikacja (asApp) - administrator nie musi miec prawa edycji cudzych
 * worklogow. Po CLEANUP_BUDGET_MS kontynuacja w nowym zdarzeniu (kursor "since"). */
export async function cleanup(event) {
  const { fieldId, since = 0 } = event?.body || {};
  const key = `${JOB_PREFIX}${fieldId}`;
  const job = await kvs.get(key);
  if (!job || job.status !== 'running') return;
  const t0 = Date.now();
  let cursor = since;
  try {
    for (;;) {
      const page = await jira('GET', route`/rest/api/3/worklog/updated?since=${cursor}`, undefined, true);
      const ids = (page.values || []).map((v) => v.worklogId);
      if (ids.length) {
        const list = await jira('POST', route`/rest/api/3/worklog/list?expand=properties`, { ids }, true);
        for (const w of list || []) {
          const ops = stripOps(w.properties, fieldId);
          if (!ops.length) continue;
          try {
            for (const op of ops) {
              const path = route`/rest/api/3/issue/${w.issueId}/worklog/${w.id}/properties/${op.key}`;
              await jira(op.action === 'put' ? 'PUT' : 'DELETE', path, op.action === 'put' ? op.value : undefined, true);
            }
            job.cleaned += 1;
          } catch (e) {
            job.failed += 1;
            job.lastError = String(e?.message || e).slice(0, 300);
          }
        }
        job.scanned += ids.length;
      }
      if (page.lastPage || !ids.length) break;
      cursor = page.until;
      if (Date.now() - t0 > CLEANUP_BUDGET_MS) {
        await kvs.set(key, job);
        await deleteQueue.push({ body: { fieldId, since: cursor } });
        return;
      }
    }
    job.status = 'done';
  } catch (e) {
    job.status = 'failed';
    job.lastError = String(e?.message || e).slice(0, 300);
  }
  job.finishedAt = new Date().toISOString();
  await kvs.set(key, job);
}
