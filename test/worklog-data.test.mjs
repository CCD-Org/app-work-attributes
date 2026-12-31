import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectWorklogs, dayWorklogs, deleteWorklog, jiraClient, loadExport, loadTimesheet, worklogJql } from '../src/lib/worklog-data.js';

const CFG = { version: 3, fields: [{ id: 'produkt', label: 'Product', active: true, options: [{ id: 'a', label: 'Prod A', active: true }], rules: [], jiraField: { id: 'customfield_9', name: 'Product' } }] };
const issue = (id, key, extra = {}) => ({ id, key, fields: { summary: `S ${key}`, project: { key: 'P', name: 'Proj' }, issuetype: { subtask: false, hierarchyLevel: 0 }, ...extra } });
const EPIC = { id: '900', key: 'P-900', fields: { summary: 'Epic', issuetype: { hierarchyLevel: 1 } } };
const wl = (id, issueId, account, started, s = 3600) => ({ id, issueId, author: { accountId: account, displayName: account.toUpperCase() }, started, timeSpentSeconds: s });

function fake(routes) {
  const calls = [];
  const jira = async (method, path, body) => {
    calls.push(`${method} ${path.split('?')[0]}`);
    for (const [k, v] of Object.entries(routes)) if (`${method} ${path}`.startsWith(k)) return typeof v === 'function' ? v(body, path) : v;
    throw new Error(`no route ${method} ${path}`);
  };
  return { jira, calls };
}

test('worklogJql: authors quoted, period widened by a day each side (time zones)', () => {
  assert.equal(worklogJql(['a1', 'qm:b-2'], '2026-12-01', '2026-12-31'),
    'worklogAuthor in ("a1","qm:b-2") AND worklogDate >= "2026-11-30" AND worklogDate <= "2027-01-01"');
  assert.match(worklogJql(['a'], '2027-03-01', '2027-03-31'), /worklogDate >= "2027-02-28" AND worklogDate <= "2027-04-01"/);
});

test('selected people: JQL + issue worklogs only; others and out-of-range dropped; no /worklog/updated scan', async () => {
  const jqls = [];
  const { jira, calls } = fake({
    'POST /rest/api/3/search/jql': (body) => {
      jqls.push(body.jql);
      if (body.jql.startsWith('worklogAuthor')) return { issues: [issue('1', 'P-1', { parent: { id: '900', key: 'P-900', fields: { summary: 'Epic', issuetype: { hierarchyLevel: 1 } } } }), issue('2', 'P-2')] };
      if (body.jql === 'id in (900)') return { issues: [{ id: '900', fields: { customfield_9: { id: 'a', label: 'old name' } } }] };
      throw new Error(body.jql);
    },
    'GET /rest/api/3/issue/1/worklog': { total: 3, worklogs: [wl('10', '1', 'me', '2026-12-03T10:00:00.000+0100'), wl('11', '1', 'other', '2026-12-03T10:00:00.000+0100'), wl('12', '1', 'me', '2026-11-30T23:00:00.000+0100')] },
    'GET /rest/api/3/issue/2/worklog': { total: 1, worklogs: [wl('20', '2', 'me', '2026-12-31T08:00:00.000+0100', 1800)] },
  });
  const c = await collectWorklogs(jira, '2026-12-01', '2026-12-31', CFG, ['me']);
  assert.deepEqual(c.worklogs.map((w) => w.id).sort(), ['10', '20']);
  assert.equal(c.scanned, 4);
  assert.equal(c.issues['1'].epic, 'P-900');
  assert.deepEqual(c.issues['1'].epicValues, { produkt: 'Prod A' });
  assert.equal(c.issues['2'].epic, '');
  assert.ok(!calls.some((x) => x.includes('/worklog/updated')), calls.join('\n'));
  // issues from the JQL are reused - no "id in (1,2)" lookup
  assert.ok(!jqls.some((j) => /^id in \((1|2)/.test(j)), jqls.join('\n'));
});

test('everyone: /worklog/updated + /worklog/list, sub-task epic via its parent', async () => {
  const { jira, calls } = fake({
    'GET /rest/api/3/worklog/updated': { values: [{ worklogId: 1 }, { worklogId: 2 }], lastPage: true },
    'POST /rest/api/3/worklog/list': [wl('1', '5', 'a', '2026-12-02T09:00:00.000+0000'), wl('2', '5', 'b', '2026-10-02T09:00:00.000+0000')],
    'POST /rest/api/3/search/jql': (body) => {
      if (body.jql === 'id in (5)') return { issues: [issue('5', 'P-5', { issuetype: { subtask: true }, parent: { id: '4', key: 'P-4' } })] };
      if (body.jql === 'id in (4)') return { issues: [{ id: '4', key: 'P-4', fields: { summary: 'Story', issuetype: { hierarchyLevel: 0 }, parent: { id: '900', key: 'P-900', fields: { summary: 'Epic', issuetype: { hierarchyLevel: 1 } } } } }] };
      if (body.jql === 'id in (900)') return { issues: [{ id: '900', fields: {} }] };
      throw new Error(body.jql);
    },
  });
  const c = await collectWorklogs(jira, '2026-12-01', '2026-12-31', CFG, null);
  assert.deepEqual(c.worklogs.map((w) => w.id), ['1']);
  assert.equal(c.scanned, 2);
  assert.equal(c.issues['5'].epic, 'P-900');
  assert.ok(calls.includes('GET /rest/api/3/worklog/updated'));
});

test('loadTimesheet / loadExport shapes and errors', async () => {
  const { jira } = fake({
    'POST /rest/api/3/search/jql': { issues: [issue('2', 'P-2')] },
    'GET /rest/api/3/issue/2/worklog': { total: 1, worklogs: [wl('20', '2', 'me', '2026-12-04T08:00:00.000+0100', 7200)] },
  });
  const t = await loadTimesheet(jira, CFG, { month: '2026-12', months: 1, accountIds: ['me'] });
  assert.equal(t.error, undefined, t.error);
  assert.equal(t.from, '2026-12-01');
  assert.equal(t.entries.length, 1);
  assert.equal(t.entries[0].s, 7200);
  assert.equal(t.names.project.P, 'Proj');
  const x = await loadExport(jira, CFG, { from: '2026-12-01', to: '2026-12-31', accountIds: ['me'] });
  assert.equal(x.rows.length, 1);
  assert.equal(x.rows[0].issue, 'P-2');
  assert.deepEqual(x.epicColumns, [{ id: 'produkt', label: 'Product (epic)' }]);   // FRG-44: kolumna do pliku worklogow
  assert.match((await loadExport(jira, CFG, { from: '2026-12-31', to: '2026-12-01' })).error, /valid date range/);
  assert.match((await loadTimesheet(jira, CFG, { month: 'bad' })).error, /./);
});

test('jiraClient: Jira error message surfaced', async () => {
  const jira = jiraClient(async () => ({ ok: false, status: 400, json: async () => ({ errorMessages: ['Bad JQL'] }) }));
  await assert.rejects(jira('POST', '/x', {}), /Jira: Bad JQL/);
  const ok = jiraClient(async () => ({ ok: true, status: 204 }));
  assert.equal(await ok('PUT', '/y', {}), null);
});

test('day worklogs (FRG-45): only the worklog day, sorted, values and comment; delete as user', async () => {
  const cfg = { version: 3, fields: [{ id: 'k', label: 'Klient', active: true, options: [{ id: 'enea', label: 'Enea', active: true }], rules: [] }] };
  const paths = [];
  const { jira, calls } = fake({
    'GET /rest/api/3/issue/P-2/worklog': (_, path) => { paths.push(path); return { total: 3, worklogs: [
      { ...wl('31', '2', 'me', '2026-12-04T13:00:00.000+0100', 1800), properties: [{ key: 'work-attributes', value: { k: { id: 'enea', label: 'x' } } }],
        comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'review' }] }] } },
      wl('30', '2', 'other', '2026-12-04T08:00:00.000+0100', 3600),
      wl('32', '2', 'me', '2026-12-05T00:30:00.000+0100', 600),
    ] }; },
    'DELETE /rest/api/3/issue/P-2/worklog/31': null,
  });
  const r = await dayWorklogs(jira, cfg, 'P-2', '2026-12-04');
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(r.worklogs.map((w) => [w.id, w.accountId, w.time]), [['30', 'other', '1h'], ['31', 'me', '30m']]);
  assert.deepEqual(r.worklogs[1].values, ['Enea']);
  assert.equal(r.worklogs[1].comment, 'review');
  assert.match(paths[0], /startedAfter=\d+&startedBefore=\d+/);
  assert.deepEqual(await deleteWorklog(jira, 'P-2', '31'), { ok: true });
  assert.ok(calls.includes('DELETE /rest/api/3/issue/P-2/worklog/31'));
  assert.match((await deleteWorklog(jira, 'P-2', '31; x')).error, /Invalid/);
  assert.match((await dayWorklogs(jira, cfg, 'bad key', '2026-12-04')).error, /Invalid/);
});
