import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactTimesheet, groupTimesheet, normalizeGrouping, monthRange, MAX_MONTHS } from '../src/lib/timesheet.js';

test('month range: whole months, 1 to 3, leap year and year end', () => {
  const r = monthRange('2028-02', 1);
  assert.equal(r.from, '2028-02-01');
  assert.equal(r.to, '2028-02-29');
  assert.equal(r.days.length, 29);
  const q = monthRange('2026-11', 3);
  assert.equal(q.to, '2027-01-31');
  assert.equal(q.days.length, 30 + 31 + 31);
  assert.ok(monthRange('2026-11', MAX_MONTHS + 1).error);
  assert.ok(monthRange('2026-11', 0).error);
  assert.ok(monthRange('2026-13', 1).error);
  assert.ok(monthRange('', 1).error);
});

const row = (accountId, author, project, epic, issue, date, h) => ({
  accountId, author, project, epic, epicSummary: epic ? `Epic ${epic}` : '', issue, summary: `Sum ${issue}`, date, seconds: h * 3600,
});
const ROWS = [
  row('b', 'Zoe', 'VS', 'VS-1', 'VS-2', '2026-12-01', 2),
  row('a', 'Ann', 'VS', 'VS-1', 'VS-1', '2026-12-01', 1),        // worklog na samym epiku
  row('a', 'Ann', 'CRSN', '', 'CRSN-10', '2026-12-01', 3),       // bez epika
  row('a', 'Ann', 'VS', 'VS-1', 'VS-2', '2026-12-02', 4),
  row('a', 'Ann', 'VS', 'VS-1', 'VS-2', '2026-12-02', 0.5),      // ten sam klucz - sumowany
  row('a', 'Ann', 'VS', 'VS-1', 'VS-2', '2026-12-02', 0),        // zero - pominiety
  row('a', 'Ann', 'CRSN', '', 'CRSN-2', '2026-12-02', 1),
];
const hrs = (n) => [n.key || n.name, n.total / 3600];

test('compact: entries summed per person/project/epic/issue/day, names collected', () => {
  const c = compactTimesheet(ROWS, { VS: 'Vercly Support' });
  assert.equal(c.entries.length, 5);
  assert.equal(c.entries.find((e) => e.a === 'a' && e.i === 'VS-2').s, 4.5 * 3600);
  assert.deepEqual(c.names.person, { a: 'Ann', b: 'Zoe' });
  assert.deepEqual(c.names.project, { VS: 'Vercly Support', CRSN: '' });
  assert.deepEqual(c.names.epic, { 'VS-1': 'Epic VS-1' });
  assert.equal(c.names.issue['CRSN-10'], 'Sum CRSN-10');
});

test('grouping: default person -> project -> issue, people by name, keys sorted, totals', () => {
  const g = groupTimesheet(compactTimesheet(ROWS, { VS: 'Vercly Support' }), undefined);
  assert.deepEqual(g.levels, ['person', 'project', 'issue']);
  assert.equal(g.nodes[0].account, 'a');
  assert.deepEqual(g.nodes[0].children[0].children.map((n) => [n.level, n.key]), [['issue', 'CRSN-2'], ['issue', 'CRSN-10']]);
  assert.deepEqual(g.nodes.map((n) => n.name), ['Ann', 'Zoe']);
  const ann = g.nodes[0];
  assert.equal(ann.total, 9.5 * 3600);
  assert.deepEqual(ann.days, { '2026-12-01': 4 * 3600, '2026-12-02': 5.5 * 3600 });
  assert.deepEqual(ann.children.map((n) => [n.key, n.name, n.total / 3600]), [['CRSN', '', 4], ['VS', 'Vercly Support', 5.5]]);
  assert.ok(ann.children[0].children.every((n) => n.level === 'issue' && n.children.length === 0));
  assert.deepEqual(g.dayTotals, { '2026-12-01': 6 * 3600, '2026-12-02': 5.5 * 3600 });
  assert.equal(g.total, 11.5 * 3600);
  assert.equal(g.people, 2);
});

test('grouping: any combo and order - epic includes logs on the epic itself, no epic last', () => {
  const c = compactTimesheet(ROWS);
  const g = groupTimesheet(c, ['epic', 'person', 'issue']);
  assert.deepEqual(g.nodes.map(hrs), [['VS-1', 7.5], ['No epic', 4]]);
  assert.equal(g.nodes[0].name, 'Epic VS-1');
  assert.deepEqual(g.nodes[0].children.map(hrs), [['Ann', 5.5], ['Zoe', 2]]);
  assert.deepEqual(g.nodes[0].children[0].children.map(hrs), [['VS-1', 1], ['VS-2', 4.5]]);
  assert.deepEqual(g.nodes[1].children[0].children.map(hrs), [['CRSN-2', 1], ['CRSN-10', 3]]);   // numerycznie
  const issues = groupTimesheet(c, ['issue']);
  assert.deepEqual(issues.nodes.map(hrs), [['CRSN-2', 1], ['CRSN-10', 3], ['VS-1', 1], ['VS-2', 6.5]]);
  assert.equal(issues.nodes[0].name, 'Sum CRSN-2');
  const ids = new Set();
  const walk = (ns) => ns.forEach((n) => { assert.ok(!ids.has(n.id)); ids.add(n.id); walk(n.children); });
  walk(g.nodes);
});

test('grouping: people filter, normalization', () => {
  const g = groupTimesheet(compactTimesheet(ROWS), ['project'], ['b']);
  assert.deepEqual(g.nodes.map(hrs), [['VS', 2]]);
  assert.equal(g.total, 2 * 3600);
  assert.equal(g.people, 1);
  assert.deepEqual(normalizeGrouping([]), ['person', 'project', 'issue']);
  assert.deepEqual(normalizeGrouping(['issue', 'bogus', 'issue', 'person']), ['issue', 'person']);
});

test('people filter: account ids normalized, empty -> everyone (null)', async () => {
  const { normalizeAccountIds, MAX_PEOPLE } = await import('../src/lib/timesheet.js');
  assert.deepEqual(normalizeAccountIds(['5ef39df2', 'qm:abc-1', '5ef39df2', '', 7, 'bad id']), ['5ef39df2', 'qm:abc-1']);
  assert.equal(normalizeAccountIds([]), null);
  assert.equal(normalizeAccountIds(undefined), null);
  assert.equal(normalizeAccountIds(Array.from({ length: 80 }, (_, i) => `a${i}`)).length, MAX_PEOPLE);
});
