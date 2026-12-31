// FRG-38: worklogs + issues for the Timesheet and its .xlsx download. Runs in the browser (requestJira from @forge/bridge,
// as the viewer - same permissions as before with asUser), so it costs no Forge compute and has no 25 s limit.
// The Jira client is injected: jira(method, path, body) -> JSON (frontend: bridge, tests: fake).
import { ISSUE_BATCH, LIST_BATCH, adfText, chunks, dayOf, epicOf, epicValues, exportFields, exportRows, formatDuration, inRange, linkedFields, sinceMs, valuesOf } from './attributes.js';
import { compactTimesheet, monthRange, normalizeAccountIds } from './timesheet.js';

export const TIME_BUDGET_MS = 120000;
export const PARALLEL_ISSUES = 6;
export const WORKLOG_PAGE = 5000;
const DAY_MS = 86400000;
const ISSUE_FIELDS = ['summary', 'project', 'parent', 'issuetype'];

/** fetch-like request(path, init) -> Response  =>  jira(method, path, body) -> JSON (null for 204), error with Jira's message. */
export function jiraClient(request) {
  return async (method, path, body) => {
    const res = await request(path, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const e = await res.json();
        msg = [...(e.errorMessages || []), ...Object.values(e.errors || {})].join('; ') || msg;
      } catch { /* no body */ }
      throw new Error(`Jira: ${msg}`);
    }
    return res.status === 204 ? null : res.json();
  };
}

/** Runs fn over items with at most `limit` at once; results in input order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const budget = (now = Date.now) => {
  const t0 = now();
  return () => now() - t0 > TIME_BUDGET_MS;
};

async function searchAll(jira, jql, fields, over) {
  const out = {};
  let nextPageToken;
  do {
    const r = await jira('POST', '/rest/api/3/search/jql', { jql, fields, maxResults: ISSUE_BATCH, ...(nextPageToken ? { nextPageToken } : {}) });
    for (const is of r.issues || []) out[is.id] = is;
    nextPageToken = r.nextPageToken;
    if (over()) throw new Error('Loading took too long - choose a shorter range or fewer people');
  } while (nextPageToken);
  return out;
}

const byIds = (jira, ids, fields, over) => Promise.all(chunks(ids, ISSUE_BATCH)
  .map((batch) => searchAll(jira, `id in (${batch.join(',')})`, fields, over)))
  .then((parts) => Object.assign({}, ...parts));

/** Issues by id -> { id: { key, summary, project, projectName, epic, epicSummary, epicValues: { <list id>: label } } }.
 * known = issues already loaded with ISSUE_FIELDS (JQL route), so they are not fetched again. */
export async function issuesById(jira, ids, cfg, over, known = {}) {
  const missing = ids.filter((id) => !known[id]);
  const issues = { ...Object.fromEntries(ids.filter((id) => known[id]).map((id) => [id, known[id]])),
    ...(missing.length ? await byIds(jira, missing, ISSUE_FIELDS, over) : {}) };
  // epic: parent on level 1; for sub-tasks the parent's parent
  const epics = {};
  const via = {};
  for (const is of Object.values(issues)) {
    const e = epicOf(is);
    if (e.epic) epics[is.id] = e.epic;
    else if (e.via) via[is.id] = e.via;
  }
  if (Object.keys(via).length) {
    const parents = await byIds(jira, [...new Set(Object.values(via))], ['summary', 'parent', 'issuetype'], over);
    for (const [id, pid] of Object.entries(via)) {
      const e = parents[pid] && epicOf(parents[pid]);
      if (e?.epic) epics[id] = e.epic;
    }
  }
  // FRG-44: values of the lists' Jira fields on the epic (e.g. Product, Klient/Branza)
  let values = {};
  const epicIds = [...new Set(Object.values(epics).map((e) => e.id))];
  const jf = linkedFields(cfg).map((l) => l.jiraField);
  if (jf.length && epicIds.length) {
    const found = await byIds(jira, epicIds, jf, over);
    values = Object.fromEntries(Object.entries(found).map(([id, is]) => [id,
      Object.fromEntries(Object.entries(epicValues(cfg, is.fields)).map(([k, v]) => [k, v.label]))]));
  }
  return Object.fromEntries(Object.entries(issues).map(([id, is]) => {
    const e = epics[id];
    const f = is.fields || {};
    return [id, {
      key: is.key, summary: f.summary || '', project: f.project?.key, projectName: f.project?.name || '',
      epic: e?.key || '', epicSummary: e?.summary || '', epicValues: (e && values[e.id]) || {},
    }];
  }));
}

const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** JQL for issues with the selected people's worklogs (account ids already validated by normalizeAccountIds).
 * worklogAuthor = who logged the time (not the assignee). worklogDate is in the viewer's time zone, the Timesheet day is
 * the worklog's own date - so a day of margin each side; worklogs are then filtered exactly by author and date.
 * Jira checks both conditions separately per issue, so the result can include extra issues (filtered out), never fewer. */
export const worklogJql = (authors, from, to) =>
  `worklogAuthor in (${authors.map((a) => `"${a}"`).join(',')}) AND worklogDate >= "${shiftDay(from, -1)}" AND worklogDate <= "${shiftDay(to, 1)}"`;

// Selected people: JQL finds only their issues with worklogs in the period, then only those issues' worklogs.
async function byPeople(jira, from, to, cfg, authors, over) {
  const pick = new Set(authors);
  const found = await searchAll(jira, worklogJql(authors, from, to), ISSUE_FIELDS, over);
  // "started" is in the author's time zone - a day of margin each side, exact filter by date below
  const after = Date.parse(`${from}T00:00:00Z`) - DAY_MS;
  const before = Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS;
  let scanned = 0;
  const lists = await mapLimit(Object.keys(found), PARALLEL_ISSUES, async (id) => {
    const out = [];
    for (let startAt = 0; ;) {
      const r = await jira('GET', `/rest/api/3/issue/${id}/worklog?startedAfter=${after}&startedBefore=${before}&startAt=${startAt}&maxResults=${WORKLOG_PAGE}&expand=properties`);
      const page = r?.worklogs || [];
      scanned += page.length;
      out.push(...page.filter((w) => pick.has(w.author?.accountId) && inRange(w, from, to)).map((w) => ({ ...w, issueId: w.issueId || id })));
      startAt += page.length;
      if (!page.length || startAt >= (r.total ?? 0)) break;
      if (over()) throw new Error('Loading took too long - choose a shorter range or fewer people');
    }
    return out;
  });
  const worklogs = lists.flat();
  const ids = [...new Set(worklogs.map((w) => String(w.issueId)))];
  return { worklogs, issues: await issuesById(jira, ids, cfg, over, found), scanned };
}

// Everyone: worklogs changed since the start of the period (minus a margin), then their values in batches of 1000.
async function byUpdated(jira, from, to, cfg, over) {
  const ids = [];
  let since = sinceMs(from);
  for (;;) {
    const page = await jira('GET', `/rest/api/3/worklog/updated?since=${since}`);
    ids.push(...(page.values || []).map((v) => v.worklogId));
    if (page.lastPage || !page.values?.length) break;
    if (over()) throw new Error('Too many worklogs changed since this date to load in one go - choose a shorter range or select people');
    since = page.until;
  }
  const worklogs = [];
  for (const batch of chunks(ids, LIST_BATCH)) {
    const list = await jira('POST', '/rest/api/3/worklog/list?expand=properties', { ids: batch });
    worklogs.push(...(list || []).filter((w) => inRange(w, from, to)));
    if (over()) throw new Error('Loading took too long - choose a shorter range or select people');
  }
  const issues = await issuesById(jira, [...new Set(worklogs.map((w) => String(w.issueId)))], cfg, over);
  return { worklogs, issues, scanned: ids.length };
}

/** Worklogs from..to (viewer's permissions) with issue data -> { worklogs, issues, scanned }. accountIds: null = everyone. */
export function collectWorklogs(jira, from, to, cfg, accountIds = null, now = Date.now) {
  const over = budget(now);
  const authors = normalizeAccountIds(accountIds);
  return authors ? byPeople(jira, from, to, cfg, authors, over) : byUpdated(jira, from, to, cfg, over);
}

const fail = (e) => ({ error: String(e?.message || e) });

/** Timesheet: month 'YYYY-MM' + 1..3 months -> compact entries + names (grouping is done in the view). */
export async function loadTimesheet(jira, cfg, { month, months = 1, accountIds } = {}) {
  try {
    const range = monthRange(month, months);
    if (range.error) return range;
    const c = await collectWorklogs(jira, range.from, range.to, cfg, accountIds);
    const rows = exportRows(c.worklogs, c.issues, cfg, { from: range.from, to: range.to });
    const names = Object.fromEntries(Object.values(c.issues).map((i) => [i.project, i.projectName]));
    return { ...range, ...compactTimesheet(rows, names), scanned: c.scanned };
  } catch (e) { return fail(e); }
}

/** "Download worklogs": rows of the period with field values for the .xlsx. */
export async function loadExport(jira, cfg, { from, to, accountIds } = {}) {
  try {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) {
      return { error: 'Choose a valid date range' };
    }
    const c = await collectWorklogs(jira, from, to, cfg, accountIds);
    const epicColumns = linkedFields(cfg).map((l) => ({ id: l.id, label: `${l.label} (epic)` }));
    return { rows: exportRows(c.worklogs, c.issues, cfg, { from, to }), fields: exportFields(cfg), epicColumns, scanned: c.scanned };
  } catch (e) { return fail(e); }
}

// --- FRG-45: worklogi jednego zgloszenia z jednego dnia (okno komorki siatki) i ich usuwanie
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Worklogi zgloszenia z dnia (data worklogu, jak w siatce): [{ id, accountId, author, started, time, values, comment }]. */
export async function dayWorklogs(jira, cfg, issueKey, date) {
  try {
    if (!ISSUE_KEY.test(issueKey || '') || !DAY.test(date || '')) return { error: 'Invalid issue or day' };
    // "started" w strefie autora - dzien zapasu z kazdej strony, dokladny filtr po dacie ponizej
    const after = Date.parse(`${date}T00:00:00Z`) - DAY_MS;
    const before = Date.parse(`${date}T00:00:00Z`) + 2 * DAY_MS;
    const out = [];
    for (let startAt = 0; ;) {
      const r = await jira('GET', `/rest/api/3/issue/${issueKey}/worklog?startedAfter=${after}&startedBefore=${before}&startAt=${startAt}&maxResults=${WORKLOG_PAGE}&expand=properties`);
      const page = r?.worklogs || [];
      out.push(...page.filter((w) => dayOf(w) === date));
      startAt += page.length;
      if (!page.length || startAt >= (r.total ?? 0)) break;
    }
    return {
      worklogs: out.map((w) => ({
        id: String(w.id), accountId: w.author?.accountId || '', author: w.author?.displayName || '', started: w.started,
        time: formatDuration(w.timeSpentSeconds || 0), seconds: w.timeSpentSeconds || 0,
        values: Object.values(valuesOf(w, cfg)).map((v) => v.label), comment: adfText(w.comment),
      })).sort((a, b) => String(a.started).localeCompare(String(b.started))),
    };
  } catch (e) { return fail(e); }
}

/** Usuniecie worklogu jako uzytkownik (uprawnienia Jira: Delete own / all worklogs); szacunek pozostaly - auto. */
export async function deleteWorklog(jira, issueKey, worklogId) {
  try {
    if (!ISSUE_KEY.test(issueKey || '') || !/^\d+$/.test(String(worklogId || ''))) return { error: 'Invalid worklog' };
    await jira('DELETE', `/rest/api/3/issue/${issueKey}/worklog/${worklogId}?adjustEstimate=auto`);
    return { ok: true };
  } catch (e) { return fail(e); }
}
