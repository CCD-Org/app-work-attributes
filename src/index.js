import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  DEFAULT_CONFIG, ISSUE_BATCH, LIST_BATCH, PROPERTY_KEY, activeOptions, attributeOf, chunks, exportRows, formatDuration,
  inRange, sinceMs, toCsv, totals, validateConfig, worklogRequest,
} from './lib/attributes';

const CONFIG_KEY = 'config';
const TIME_BUDGET_MS = 20000;   // wywolanie resolvera ma ~25 s - zostawiamy zapas na odpowiedz

const resolver = new Resolver();

async function loadConfig() {
  return (await kvs.get(CONFIG_KEY)) || DEFAULT_CONFIG;
}

async function jira(method, path, body) {
  const res = await api.asUser().requestJira(path, {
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

const safe = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (e) {
    return { error: String(e?.message || e) };
  }
};

// --- konfiguracja (strona administracyjna)
resolver.define('getConfig', safe(async () => ({ config: await loadConfig(), admin: await isAdmin() })));

resolver.define('saveConfig', safe(async ({ payload }) => {
  if (!(await isAdmin())) return { error: 'Only Jira administrators can change work attributes' };
  const r = validateConfig(payload?.config, await loadConfig());
  if (r.error) return r;
  await kvs.set(CONFIG_KEY, r.config);
  return { config: r.config };
}));

// --- Log work (akcja zgloszenia)
resolver.define('getLogForm', safe(async () => {
  const cfg = await loadConfig();
  return { options: activeOptions(cfg), required: cfg.required };
}));

resolver.define('logWork', safe(async ({ payload, context }) => {
  const key = context.extension?.issue?.key;
  if (!key) return { error: 'No issue in context' };
  const r = worklogRequest(payload || {}, await loadConfig(), await timeTracking());
  if (r.error) return r;
  const w = await jira('POST', route`/rest/api/3/issue/${key}/worklog`, r.body);
  return { id: w.id, logged: formatDuration(r.body.timeSpentSeconds) };
}));

// --- panel zgloszenia: worklogi z atrybutem, uzupelnienie brakujacego
resolver.define('getIssueWorklogs', safe(async ({ context }) => {
  const key = context.extension?.issue?.key;
  const cfg = await loadConfig();
  const r = await jira('GET', route`/rest/api/3/issue/${key}/worklog?expand=properties&maxResults=5000`);
  const worklogs = (r.worklogs || []).map((w) => ({
    id: w.id, author: w.author?.displayName || '', started: w.started, time: formatDuration(w.timeSpentSeconds || 0),
    attribute: attributeOf(w, cfg),
  })).sort((a, b) => String(b.started).localeCompare(String(a.started)));
  return { worklogs, options: activeOptions(cfg) };
}));

resolver.define('setAttribute', safe(async ({ payload, context }) => {
  const key = context.extension?.issue?.key;
  const opt = activeOptions(await loadConfig()).find((o) => o.id === payload?.attributeId);
  if (!opt) return { error: 'Choose an active work attribute' };
  // uprawnienia: Jira pozwala zmienic wlasciwosc tylko temu, kto moze edytowac worklog
  await jira('PUT', route`/rest/api/3/issue/${key}/worklog/${payload.worklogId}/properties/${PROPERTY_KEY}`,
    { id: opt.id, label: opt.label });
  return { ok: true };
}));

// --- eksport (strona globalna): zbiorczo, bez limitu liczby zgloszen
resolver.define('exportWorklogs', safe(async ({ payload }) => {
  const t0 = Date.now();
  const { from, to, project, attributeId } = payload || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) {
    return { error: 'Choose a valid date range' };
  }
  const cfg = await loadConfig();
  const over = () => Date.now() - t0 > TIME_BUDGET_MS;
  // 1) id worklogow zmienionych od "from" (minus zapas), strony po 1000
  const ids = [];
  let since = sinceMs(from);
  for (;;) {
    const page = await jira('GET', route`/rest/api/3/worklog/updated?since=${since}`);
    ids.push(...(page.values || []).map((v) => v.worklogId));
    if (page.lastPage || !page.values?.length || over()) break;
    since = page.until;
  }
  if (over()) return { error: 'Too many worklogs changed since this date to export in one go - choose a shorter range' };
  // 2) worklogi z atrybutem, do 1000 w jednym zapytaniu; od razu filtr zakresu dat
  const worklogs = [];
  for (const batch of chunks(ids, LIST_BATCH)) {
    const list = await jira('POST', route`/rest/api/3/worklog/list?expand=properties`, { ids: batch });
    worklogs.push(...(list || []).filter((w) => inRange(w, from, to)));
    if (over()) return { error: 'Export took too long - choose a shorter range' };
  }
  // 3) zgloszenia (klucz, tytul, projekt) dla worklogow z zakresu, 100 w jednym zapytaniu JQL
  const issues = {};
  const issueIds = [...new Set(worklogs.map((w) => String(w.issueId)))];
  const filter = project ? ` AND project = "${String(project).replace(/"/g, '')}"` : '';
  for (const batch of chunks(issueIds, ISSUE_BATCH)) {
    const r = await jira('POST', route`/rest/api/3/search/jql`, {
      jql: `id in (${batch.join(',')})${filter}`, fields: ['summary', 'project'], maxResults: ISSUE_BATCH,
    });
    for (const is of r.issues || []) issues[is.id] = { key: is.key, summary: is.fields.summary, project: is.fields.project?.key };
    if (over()) return { error: 'Export took too long - choose a shorter range or a project' };
  }
  const rows = exportRows(worklogs, issues, cfg, { from, to, attributeId, project: project || '' });
  return { rows, csv: toCsv(rows), totals: totals(rows), scanned: ids.length, options: cfg.options };
}));

export const handler = resolver.getDefinitions();
