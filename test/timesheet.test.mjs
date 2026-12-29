import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimesheet, monthRange, MAX_MONTHS } from '../src/lib/timesheet.js';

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

test('timesheet: person totals with project rows, day totals, sorted', () => {
  const row = (accountId, author, project, date, h) => ({ accountId, author, project, date, seconds: h * 3600 });
  const t = buildTimesheet([
    row('b', 'Zoe', 'VS', '2026-12-01', 2),
    row('a', 'Ann', 'VS', '2026-12-01', 1),
    row('a', 'Ann', 'CRSN', '2026-12-01', 3),
    row('a', 'Ann', 'VS', '2026-12-02', 4),
    row('a', 'Ann', 'VS', '2026-12-02', 0),
  ], { VS: 'Vercly Support' });
  assert.deepEqual(t.people.map((p) => p.name), ['Ann', 'Zoe']);
  const ann = t.people[0];
  assert.equal(ann.total, 8 * 3600);
  assert.deepEqual(ann.days, { '2026-12-01': 4 * 3600, '2026-12-02': 4 * 3600 });
  assert.deepEqual(ann.projects.map((p) => [p.key, p.name, p.total / 3600]), [['CRSN', '', 3], ['VS', 'Vercly Support', 5]]);
  assert.deepEqual(t.dayTotals, { '2026-12-01': 6 * 3600, '2026-12-02': 4 * 3600 });
  assert.equal(t.total, 10 * 3600);
});
