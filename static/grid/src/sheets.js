// Arkusze do pobrania z siatki Timesheet (FRG-22, FRG-28). Czyste funkcje - testowane w node.
const h = (s) => Math.round((s / 3600) * 100) / 100;
const label = (n) => (n.key ? (n.name ? `${n.key} ${n.name}` : n.key) : n.name);

/** Siatka jak na ekranie: kolumna na kazdy poziom grupowania (wypelnione tez poziomy nadrzedne - filtr w Excelu),
 * wiersze grup pogrubione; kolumny dni; wiersz Total. epicColumns (FRG-44): wartosci pol Jira list z epika - wypelnione
 * w wierszu zgloszenia / epika i w wierszach pod nim. */
export function timesheetSheet({ days, nodes, dayTotals, total, levelLabels, epicColumns = [] }) {
  const levels = levelLabels && levelLabels.length ? levelLabels : ['Row'];
  const cols = epicColumns || [];
  const rows = [[...levels, ...cols.map((c) => c.label), ...days, 'Total']];
  const bold = [];
  const cells = (map) => days.map((d) => (map[d] ? h(map[d]) : ''));
  const walk = (list, path, inherited) => {
    for (const n of list) {
      const p = [...path, label(n)];
      const ev = n.epicValues || inherited;
      if (n.children && n.children.length) bold.push(rows.length);
      rows.push([...p, ...levels.slice(p.length).map(() => ''), ...cols.map((c) => ev?.[c.id] || ''), ...cells(n.days), h(n.total)]);
      if (n.children && n.children.length) walk(n.children, p, ev);
    }
  };
  walk(nodes || [], [], null);
  bold.push(rows.length);
  rows.push(['Total', ...levels.slice(1).map(() => ''), ...cols.map(() => ''), ...cells(dayTotals), h(total)]);
  return { name: 'Timesheet', rows, bold };
}

/** Worklogi (jak eksport CSV) wybranych osob: liczby jako liczby. epicColumns (FRG-44): wartosci list z pola Jira na epiku. */
export function worklogSheet(rows, fields, accountIds = null, epicColumns = []) {
  const pick = accountIds && accountIds.length ? new Set(accountIds) : null;
  const out = [['Date', 'Person', 'Issue', 'Issue summary', 'Project', 'Epic', 'Epic summary',
    ...epicColumns.map((c) => c.label), ...fields.map((f) => f.label), 'Hours', 'Started', 'Comment']];
  for (const r of rows) {
    if (pick && !pick.has(r.accountId || r.author)) continue;
    out.push([r.date, r.author, r.issue, r.summary, r.project, r.epic, r.epicSummary,
      ...epicColumns.map((c) => r.epicValues?.[c.id] || ''), ...fields.map((f) => r.values[f.id] || ''), h(r.seconds), r.started, r.comment]);
  }
  return { name: 'Worklogs', rows: out };
}
