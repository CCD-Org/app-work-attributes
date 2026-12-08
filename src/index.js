import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  DEFAULT_CONFIG, PROPERTY_KEY, activeOptions, attributeOf, exportRows, formatDuration, toCsv, totals, validateConfig,
  worklogRequest,
} from './lib/attributes';

const CONFIG_KEY = 'config';
const MAX_EXPORT_ISSUES = 200;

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

// --- eksport (strona globalna)
resolver.define('exportWorklogs', safe(async ({ payload }) => {
  const { from, to, project, attributeId } = payload || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) {
    return { error: 'Choose a valid date range' };
  }
  const cfg = await loadConfig();
  const clauses = [`worklogDate >= "${from}"`, `worklogDate <= "${to}"`];
  if (project) clauses.push(`project = "${String(project).replace(/"/g, '')}"`);
  const jql = `${clauses.join(' AND ')} ORDER BY key ASC`;
  const issues = [];
  let next;
  do {
    const page = next
      ? await jira('GET', route`/rest/api/3/search/jql?jql=${jql}&fields=summary,project&maxResults=100&nextPageToken=${next}`)
      : await jira('GET', route`/rest/api/3/search/jql?jql=${jql}&fields=summary,project&maxResults=100`);
    issues.push(...(page.issues || []));
    next = page.nextPageToken;
  } while (next && issues.length < MAX_EXPORT_ISSUES);
  const rows = [];
  for (let i = 0; i < issues.length; i += 10) {
    const batch = await Promise.all(issues.slice(i, i + 10).map(async (is) => {
      const r = await jira('GET', route`/rest/api/3/issue/${is.key}/worklog?expand=properties&maxResults=5000`);
      return exportRows({ key: is.key, summary: is.fields.summary, project: is.fields.project?.key },
        r.worklogs || [], cfg, { from, to, attributeId });
    }));
    rows.push(...batch.flat());
  }
  rows.sort((a, b) => String(a.started).localeCompare(String(b.started)) || a.issue.localeCompare(b.issue));
  return {
    rows, csv: toCsv(rows), totals: totals(rows), truncated: issues.length >= MAX_EXPORT_ISSUES,
    options: cfg.options,
  };
}));

export const handler = resolver.getDefinitions();
