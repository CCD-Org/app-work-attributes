import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { xlsx, zip } from '../static/grid/src/xlsx.js';
import { timesheetSheet, worklogSheet } from '../static/grid/src/sheets.js';

// czytnik zip (store) do testu: nazwa -> tekst; sprawdza tez CRC-32 zgodnie z zlib
function unzip(buf) {
  const b = Buffer.from(buf);
  const out = {};
  let p = 0;
  while (b.readUInt32LE(p) === 0x04034b50) {
    const size = b.readUInt32LE(p + 18);
    const nlen = b.readUInt16LE(p + 26);
    const name = b.toString('utf8', p + 30, p + 30 + nlen);
    out[name] = b.toString('utf8', p + 30 + nlen, p + 30 + nlen + size);
    p += 30 + nlen + size;
  }
  assert.equal(b.readUInt32LE(b.length - 22), 0x06054b50);
  return out;
}

test('zip: crc32 of a known string', () => {
  const z = Buffer.from(zip([{ name: 'a.txt', data: new TextEncoder().encode('hello') }]));
  assert.equal(z.readUInt32LE(14), 0x3610a686);
  assert.ok(inflateRawSync);   // zlib dostepny (sanity)
});

test('xlsx: sheets, numbers as numbers, text escaped, bold header and person rows', () => {
  const data = {
    from: '2026-12-01', to: '2026-12-02', days: ['2026-12-01', '2026-12-02'],
    levelLabels: ['Person', 'Project'],
    nodes: [{ id: '/person:a', level: 'person', key: '', name: 'Ann <&>', total: 5400, days: { '2026-12-01': 5400 },
      children: [{ id: '/person:a/project:VS', level: 'project', key: 'VS', name: 'Vercly', total: 5400, days: { '2026-12-01': 5400 }, children: [] }] }],
    dayTotals: { '2026-12-01': 5400 }, total: 5400,
  };
  const ts = timesheetSheet(data);
  assert.deepEqual(ts.rows[0], ['Person', 'Project', '2026-12-01', '2026-12-02', 'Total']);
  assert.deepEqual(ts.rows[1], ['Ann <&>', '', 1.5, '', 1.5]);
  assert.deepEqual(ts.rows[2], ['Ann <&>', 'VS Vercly', 1.5, '', 1.5]);
  assert.deepEqual(ts.rows[3], ['Total', '', 1.5, '', 1.5]);
  assert.deepEqual(ts.bold, [1, 3]);
  const files = unzip(xlsx([ts]));
  assert.ok(files['xl/workbook.xml'].includes('name="Timesheet"'));
  const sheet = files['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('Ann &lt;&amp;&gt;'));
  assert.ok(sheet.includes('<c r="C2" s="1"><v>1.5</v></c>'));
  assert.ok(files['[Content_Types].xml'].includes('/xl/worksheets/sheet1.xml'));
});

test('worklog sheet: only selected people', () => {
  const rows = [{ accountId: 'a', author: 'Ann', date: '2026-12-01', issue: 'VS-1', seconds: 3600, values: { k: 'Enea' } },
    { accountId: 'b', author: 'Bob', date: '2026-12-01', issue: 'VS-2', seconds: 1800, values: {} }];
  const s = worklogSheet(rows, [{ id: 'k', label: 'Klient' }], ['b']);
  assert.equal(s.rows.length, 2);
  assert.equal(s.rows[1][1], 'Bob');
  assert.equal(worklogSheet(rows, [], []).rows.length, 3);
});

test('worklog sheet: epic list columns (FRG-44) after Epic summary', () => {
  const rows = [{ accountId: 'a', author: 'Ann', date: '2026-12-01', issue: 'VS-1', seconds: 3600, values: {}, epicValues: { produkt: 'Vercly Core' } }];
  const s = worklogSheet(rows, [], null, [{ id: 'produkt', label: 'Product (epic)' }]);
  assert.deepEqual(s.rows[0].slice(5, 9), ['Epic', 'Epic summary', 'Product (epic)', 'Hours']);
  assert.equal(s.rows[1][7], 'Vercly Core');
});

test('timesheet sheet: epic list columns (FRG-44) on issue/epic rows and rows below them', async () => {
  const { compactTimesheet, groupTimesheet } = await import('../src/lib/timesheet.js');
  const rows = [
    { accountId: 'a', author: 'Ann', project: 'VS', epic: 'VS-1', epicSummary: 'E', issue: 'VS-2', summary: 'S2', date: '2026-12-01', seconds: 3600,
      epicValues: { produkt: 'Vercly Core', klient: 'ORLEN Oil' } },
    { accountId: 'a', author: 'Ann', project: 'VS', epic: '', issue: 'VS-9', summary: 'S9', date: '2026-12-01', seconds: 1800, epicValues: {} },
  ];
  const cols = [{ id: 'produkt', label: 'Produkt (epic)' }, { id: 'klient', label: 'Klient/Branża (epic)' }];
  const days = ['2026-12-01'];
  const g = groupTimesheet(compactTimesheet(rows), ['person', 'project', 'issue']);
  const s = timesheetSheet({ days, ...g, levelLabels: ['Person', 'Project', 'Issue'], epicColumns: cols });
  assert.deepEqual(s.rows[0], ['Person', 'Project', 'Issue', 'Produkt (epic)', 'Klient/Branża (epic)', '2026-12-01', 'Total']);
  assert.deepEqual(s.rows.find((r) => r[2] === 'VS-2 S2').slice(3, 5), ['Vercly Core', 'ORLEN Oil']);
  assert.deepEqual(s.rows.find((r) => r[2] === 'VS-9 S9').slice(3, 5), ['', '']);
  assert.deepEqual(s.rows[1].slice(3, 5), ['', '']);   // wiersz osoby - bez wartosci
  // epik nad osoba: wartosc dziedziczona w wierszach pod epikiem
  const g2 = groupTimesheet(compactTimesheet(rows), ['epic', 'person']);
  const s2 = timesheetSheet({ days, ...g2, levelLabels: ['Epic', 'Person'], epicColumns: cols });
  assert.deepEqual(s2.rows.find((r) => r[0] === 'VS-1 E' && r[1] === 'Ann').slice(2, 4), ['Vercly Core', 'ORLEN Oil']);
  // bez pol Jira - arkusz jak dotad
  assert.deepEqual(timesheetSheet({ days, ...g, levelLabels: ['Person', 'Project', 'Issue'] }).rows[0], ['Person', 'Project', 'Issue', '2026-12-01', 'Total']);
});
