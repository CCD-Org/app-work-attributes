// Arkusze do pobrania z siatki Timesheet (FRG-22). Czyste funkcje - testowane w node.
const h = (s) => Math.round((s / 3600) * 100) / 100;

/** Siatka jak na ekranie: osoba (suma), pod nia projekty; kolumny dni; wiersz Total. */
export function timesheetSheet({ days, people, dayTotals, total }) {
  const rows = [['Person', 'Project', 'Project name', ...days, 'Total']];
  const bold = [];
  const cells = (map) => days.map((d) => (map[d] ? h(map[d]) : ''));
  for (const p of people) {
    bold.push(rows.length);
    rows.push([p.name, '', '', ...cells(p.days), h(p.total)]);
    for (const pr of p.projects) rows.push([p.name, pr.key, pr.name || '', ...cells(pr.days), h(pr.total)]);
  }
  bold.push(rows.length);
  rows.push(['Total', '', '', ...cells(dayTotals), h(total)]);
  return { name: 'Timesheet', rows, bold };
}

/** Worklogi (jak eksport CSV) wybranych osob: liczby jako liczby. */
export function worklogSheet(rows, fields, accountIds = null) {
  const pick = accountIds && accountIds.length ? new Set(accountIds) : null;
  const out = [['Date', 'Person', 'Issue', 'Issue summary', 'Project', 'Epic', 'Epic summary', 'Product',
    ...fields.map((f) => f.label), 'Hours', 'Started', 'Comment']];
  for (const r of rows) {
    if (pick && !pick.has(r.accountId || r.author)) continue;
    out.push([r.date, r.author, r.issue, r.summary, r.project, r.epic, r.epicSummary, r.product,
      ...fields.map((f) => r.values[f.id] || ''), h(r.seconds), r.started, r.comment]);
  }
  return { name: 'Worklogs', rows: out };
}
