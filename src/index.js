import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import {
  PROPERTY_KEY, allRules, applySeed, logWorkAvailable, fieldStates, formatDuration, adfText, migrate, pickValues, removeField, stripOps, validateConfig, valuesOf, worklogRequest,
  FIELD_TYPE_KEY, epicDefaults, epicOf, epicValues, linkJiraField, linkedFields, listOfJiraField,
} from './lib/attributes';
import { SEED_ID, seedFields } from './lib/dictionary';

const CONFIG_KEY = 'config';
const JOB_PREFIX = 'delete-job:';   // stan zadania czyszczenia historii usunietego pola
const CLEANUP_BUDGET_MS = 600000;   // konsument kolejki ma timeoutSeconds 900 - po tym czasie kontynuacja w nowym zdarzeniu
const deleteQueue = new Queue({ key: 'delete-field-history' });

const resolver = new Resolver();

/** Reguly seeda: strona (context.siteUrl, produkcja na kilku stronach) albo context.environmentType (POC vs docelowa). */
// FRG-38: konfiguracja w pamieci instancji funkcji przez CONFIG_TTL_MS (zapis w tej instancji odswieza od razu;
// inne instancje widza zmiane najpozniej po CONFIG_TTL_MS).
const CONFIG_TTL_MS = 60000;
let cached = null;   // { key, at, config }
const cacheKey = (context) => `${context?.environmentType || ''}|${context?.siteUrl || ''}`;
const remember = (context, config) => { cached = { key: cacheKey(context), at: Date.now(), config }; return config; };
const forgetConfig = () => { cached = null; };

async function loadConfig(context) {
  if (cached && cached.key === cacheKey(context) && Date.now() - cached.at < CONFIG_TTL_MS) return cached.config;
  return remember(context, await readConfig(context));
}

async function readConfig(context) {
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

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/** Zgloszenie: z kontekstu (akcja / panel zgloszenia) albo - na stronie Timesheet (FRG-43) - klucz z payloadu,
 * sprawdzony odczytem jako uzytkownik (brak dostepu = blad Jira). */
async function issueOf(context, issueKey) {
  const ctx = context.extension?.issue;
  if (ctx?.id) return ctx;
  if (typeof issueKey !== 'string' || !ISSUE_KEY.test(issueKey)) throw new Error('No issue in context');
  const r = await jira('GET', route`/rest/api/3/issue/${issueKey}?fields=summary`);
  return { id: r.id, key: r.key };
}

async function issueFields(cfg, context, issueKey) {
  const issue = await issueOf(context, issueKey);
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
  const cfg = await readConfig(context);   // zapis: zawsze swieza konfiguracja, nie z pamieci
  const field = cfg.fields.find((f) => f.id === payload?.fieldId);
  if (!field) return { error: 'This field no longer exists - reload the page' };
  if (String(payload?.confirm || '').trim() !== field.label) return { error: `Type the field name "${field.label}" exactly to confirm` };
  const config = removeField(cfg, field.id);
  await kvs.set(`${JOB_PREFIX}${field.id}`, {
    fieldId: field.id, label: field.label, status: 'running', scanned: 0, cleaned: 0, failed: 0,
    startedAt: new Date().toISOString(), by: context.accountId || '',
  });
  await kvs.set(CONFIG_KEY, config);
  remember(context, config);
  await deleteQueue.push({ body: { fieldId: field.id, since: 0 } });
  return { config, jobs: await deleteJobs(config) };
}));

// --- pola Jira list (FRG-44): typ pola aplikacji "Work attribute list", opcje = opcje listy
const APP_UUID = '220bd67c-0611-4c50-8be2-2cc1d954f5bf';   // app.id z manifest.yml
const EXTENSION = new RegExp(`^ari:cloud:ecosystem::extension/${APP_UUID}/([0-9a-f-]+)/static/`);

/** Id typu pola: ari:cloud:ecosystem::extension/{app}/{srodowisko}/static/work-attribute-list (srodowisko z localId modulu). */
function fieldTypeId(context, localId) {
  const env = EXTENSION.exec(context.localId || '')?.[1] || EXTENSION.exec(String(localId || ''))?.[1] || context.environmentId;
  if (!/^[0-9a-f-]+$/.test(env || '')) throw new Error('Cannot tell the app environment - reload the page');
  return `ari:cloud:ecosystem::extension/${APP_UUID}/${env}/static/${FIELD_TYPE_KEY}`;
}

/** Pola Jira przypiete do list, ktore jeszcze istnieja w Jira: { <id pola Jira>: nazwa }. */
async function existingLinked(cfg) {
  const ids = linkedFields(cfg).map((l) => l.jiraField);
  if (!ids.length) return {};
  // GET /field nie zwraca pol typu aplikacji (Forge) - wyszukiwanie po id je zwraca
  const query = new URLSearchParams([...ids.map((id) => ['id', id]), ['maxResults', '50']]);
  const r = await jira('GET', route`/rest/api/3/field/search?${query}`);
  return Object.fromEntries((r?.values || []).filter((f) => ids.includes(f.id)).map((f) => [f.id, f.name]));
}

resolver.define('getJiraFields', safe(async ({ context }) => {
  // wyszukiwanie pol wymaga administratora - pozostali widza ustawienia bez sprawdzania istnienia pol
  if (!(await isAdmin())) return { existing: null };
  return { existing: await existingLinked(await loadConfig(context)) };
}));

// tworzenie pola Jira dla listy (wymaga manage:jira-configuration i administratora); ekrany i "wymagane" - w Jira
resolver.define('createJiraField', safe(async ({ payload, context }) => {
  if (!(await isAdmin())) return { error: 'Only Jira administrators can create fields' };
  const cfg = await readConfig(context);
  const list = cfg.fields.find((f) => f.id === payload?.fieldId);
  if (!list) return { error: 'This list no longer exists - reload the page' };
  if (list.jiraField && (await existingLinked(cfg))[list.jiraField.id]) return { error: `${list.label} already has a Jira field` };
  const created = await jira('POST', route`/rest/api/3/field`, {
    name: list.label, type: fieldTypeId(context, payload?.localId),
    description: `Options from the "${list.label}" list in Work attributes settings. On an epic, it prefills Log work (with category).`,
  });
  // pole bez kontekstu nie jest dostepne w zadnym projekcie - kontekst globalny (zawezenie: Jira - Custom fields - Contexts)
  const ctx = await jira('GET', route`/rest/api/3/field/${created.id}/context`);
  if (!ctx?.values?.length) {
    await jira('POST', route`/rest/api/3/field/${created.id}/context`, { name: 'Default context', projectIds: [], issueTypeIds: [] });
  }
  const config = linkJiraField(await readConfig(context), list.id, { id: created.id, name: created.name });
  await kvs.set(CONFIG_KEY, config);
  remember(context, config);
  return { config, existing: await existingLinked(config) };
}));

// edycja pola na zgloszeniu: opcje listy przypietej do pola (aktywne)
resolver.define('getListOptions', safe(async ({ payload, context }) => {
  const fieldId = context.extension?.fieldId || payload?.fieldId;
  const list = listOfJiraField(await loadConfig(context), fieldId);
  if (!list) return { error: 'This field is not linked to a list in Work attributes settings' };
  return { label: list.label, options: list.options.filter((o) => o.active !== false).map((o) => ({ id: o.id, label: o.label })) };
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
  // zmiana nazwy listy -> nazwa jej pola Jira (bez przerywania zapisu, gdy sie nie uda)
  const before = migrate(await kvs.get(CONFIG_KEY));
  const warnings = [];
  for (const f of r.config.fields.filter((x) => x.jiraField)) {
    const old = before.fields.find((x) => x.id === f.id);
    if (!old || old.label === f.label) continue;
    try {
      await jira('PUT', route`/rest/api/3/field/${f.jiraField.id}`, { name: f.label });
      f.jiraField = { ...f.jiraField, name: f.label };
    } catch (e) { warnings.push(`Jira field of ${f.label} not renamed: ${e.message}`); }
  }
  await kvs.set(CONFIG_KEY, r.config);
  forgetConfig();
  return { config: r.config, warnings };
}));

// --- Log work (akcja zgloszenia)
/** Wartosci list z polem Jira na epiku zgloszenia (samo zgloszenie, epik-rodzic, epik rodzica podzadania); brak dostepu = {}. */
async function epicListValues(cfg, issue) {
  const jf = linkedFields(cfg).map((l) => l.jiraField);
  if (!jf.length) return {};
  try {
    const want = ['issuetype', 'parent', 'summary', ...jf].join(',');
    let is = await jira('GET', route`/rest/api/3/issue/${issue.key || issue.id}?fields=${want}`);
    let e = epicOf(is);
    if (e.via) e = epicOf(await jira('GET', route`/rest/api/3/issue/${e.via}?fields=issuetype,parent,summary`));
    if (!e.epic) return {};
    if (e.epic.id !== is.id) is = await jira('GET', route`/rest/api/3/issue/${e.epic.id}?fields=${jf.join(',')}`);
    return epicValues(cfg, is.fields);
  } catch {
    return {};
  }
}

resolver.define('getLogForm', safe(async ({ payload, context }) => {
  const cfg = await loadConfig(context);
  const { issue, fields, logWork } = await issueFields(cfg, context, payload?.issueKey);
  if (!logWork) return { unavailable: true };
  // FRG-44: wartosc z epika = domyslna w formularzu (uzytkownik moze zmienic)
  return { fields, defaults: epicDefaults(fields, await epicListValues(cfg, issue)) };
}));

resolver.define('logWork', safe(async ({ payload, context }) => {
  const { issue, fields, logWork } = await issueFields(await loadConfig(context), context, payload?.issueKey);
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
/** Timesheet (FRG-22/38): dane laduje przegladarka (src/lib/worklog-data.js, requestJira jako uzytkownik) - tu tylko
 * konfiguracja pol (wartosci atrybutow, pole produktu). */
resolver.define('getReportConfig', safe(async ({ context }) => ({ config: await loadConfig(context) })));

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
