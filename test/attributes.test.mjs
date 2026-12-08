import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROPERTY_KEY, attributeOf, chunks, csvCell, exportRows, sinceMs, formatDuration, parseDuration, slugId, startedAt, toCsv, totals,
  validateConfig, worklogRequest,
} from '../src/lib/attributes.js';

const CFG = { required: true, options: [
  { id: 'development', label: 'Development', active: true },
  { id: 'meetings', label: 'Meetings', active: true },
  { id: 'support', label: 'Support', active: false },
] };
const wl = (id, started, seconds, attr, issueId = 10001) => ({
  id, issueId, started, timeSpentSeconds: seconds, author: { displayName: 'Ann' },
  properties: attr ? [{ key: PROPERTY_KEY, value: attr }] : [],
});

test('option ids are stable slugs, unique', () => {
  assert.equal(slugId('Code review / QA'), 'code-review-qa');
  assert.equal(slugId('Spotkania zespołu'), 'spotkania-zespolu');
  assert.equal(slugId('Meetings', ['meetings']), 'meetings-2');
});

test('config: new options get ids, removed options are kept inactive, duplicates rejected', () => {
  const r = validateConfig({ required: true, options: [{ id: 'development', label: 'Dev work' }, { label: 'Testing' }] }, CFG);
  assert.deepEqual(r.config.options.map((o) => [o.id, o.label, o.active]), [
    ['development', 'Dev work', true], ['testing', 'Testing', true], ['meetings', 'Meetings', false], ['support', 'Support', false]]);
  assert.match(validateConfig({ options: [{ label: 'A' }, { label: 'a' }] }).error, /Duplicate/);
  assert.match(validateConfig({ required: true, options: [{ label: 'A', active: false }] }).error, /active option/);
  assert.equal(validateConfig({ required: false, options: [] }).config.required, false);
});

test('duration parsing follows Jira notation and working day settings', () => {
  assert.equal(parseDuration('1h 30m'), 5400);
  assert.equal(parseDuration('1.5h'), 5400);
  assert.equal(parseDuration('1d'), 8 * 3600);
  assert.equal(parseDuration('1w', 7, 5), 35 * 3600);
  assert.equal(parseDuration('90'), null);
  assert.equal(parseDuration('30s'), null);
  assert.equal(formatDuration(5400), '1h 30m');
});

test('started timestamp uses the browser offset', () => {
  assert.equal(startedAt('2026-12-08', '09:05', -60), '2026-12-08T09:05:00.000+0100');
  assert.equal(startedAt('2026-12-08', '9:05', 300), '2026-12-08T09:05:00.000-0500');
  assert.equal(startedAt('2026-12-08', '25:00', 0), null);
});

test('worklog request: attribute stored as worklog property; required and inactive options enforced', () => {
  const ok = worklogRequest({ timeSpent: '2h', date: '2026-12-08', time: '10:00', tzOffset: -60, attributeId: 'meetings', comment: 'Sprint review' }, CFG);
  assert.equal(ok.body.timeSpentSeconds, 7200);
  assert.deepEqual(ok.body.properties, [{ key: PROPERTY_KEY, value: { id: 'meetings', label: 'Meetings' } }]);
  assert.equal(ok.body.comment.content[0].content[0].text, 'Sprint review');
  const base = { timeSpent: '1h', date: '2026-12-08', time: '10:00' };
  assert.match(worklogRequest(base, CFG).error, /Choose a work attribute/);
  assert.match(worklogRequest({ ...base, attributeId: 'support' }, CFG).error, /no longer available/);
  assert.equal(worklogRequest(base, { ...CFG, required: false }).body.properties, undefined);
});

test('attribute label: current name by id, stored label when option is gone, (none) without property', () => {
  const renamed = { ...CFG, options: [{ id: 'development', label: 'Dev work', active: true }] };
  assert.deepEqual(attributeOf(wl(1, '', 0, { id: 'development', label: 'Development' }), renamed), { id: 'development', label: 'Dev work' });
  assert.deepEqual(attributeOf(wl(1, '', 0, { id: 'old', label: 'Old' }), renamed), { id: 'old', label: 'Old' });
  assert.deepEqual(attributeOf(wl(1, '', 0), renamed), { id: '', label: '(none)' });
});

test('export: date range, project and attribute filters (incl. none), sorted; totals and safe CSV', () => {
  const issues = {
    10001: { key: 'CCD-1', summary: 'Login, "fast"', project: 'CCD' },
    10002: { key: 'CCD2-3', summary: 'Orders', project: 'CCD2' },
  };
  const logs = [
    wl(2, '2026-12-05T09:00:00.000+0100', 1800, { id: 'meetings' }),
    wl(1, '2026-12-01T09:00:00.000+0100', 3600, { id: 'development' }),
    wl(3, '2026-12-06T09:00:00.000+0100', 900),
    wl(4, '2026-11-30T09:00:00.000+0100', 600, { id: 'development' }),
    wl(5, '2026-12-02T09:00:00.000+0100', 1200, { id: 'development' }, 10002),
    wl(6, '2026-12-03T09:00:00.000+0100', 300, null, 99999),   // zgloszenie spoza filtra projektu / bez dostepu
  ];
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const rows = exportRows(logs, issues, CFG, range);
  assert.deepEqual(rows.map((r) => `${r.issue} ${r.attribute}`),
    ['CCD-1 Development', 'CCD2-3 Development', 'CCD-1 Meetings', 'CCD-1 (none)']);
  assert.deepEqual(exportRows(logs, issues, CFG, { ...range, project: 'CCD2' }).map((r) => r.issue), ['CCD2-3']);
  assert.equal(exportRows(logs, issues, CFG, { ...range, attributeId: 'none' }).length, 1);
  assert.deepEqual(totals(rows)[0], { attribute: 'Development', seconds: 4800 });
  const csv = toCsv(rows);
  assert.ok(csv.startsWith('Issue,Summary,Project,Author,Started,Time spent (h),Seconds,Attribute,Comment\r\n'));
  assert.ok(csv.includes('"Login, ""fast"""'));
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
});

test('bulk export helpers: search starts 31 days before the range; batches of 1000', () => {
  assert.equal(new Date(sinceMs('2026-12-01')).toISOString(), '2026-10-31T00:00:00.000Z');
  const ids = Array.from({ length: 2500 }, (_, i) => i);
  assert.deepEqual(chunks(ids, 1000).map((c) => c.length), [1000, 1000, 500]);
  assert.deepEqual(chunks([], 1000), []);
});
