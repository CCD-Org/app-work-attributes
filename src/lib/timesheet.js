// Timesheet (FRG-22): siatka osoba -> projekty (wiersze) x dni (kolumny). Czyste funkcje - testowane bez Forge.

export const MAX_MONTHS = 3;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** 'YYYY-MM' + liczba miesiecy (1..3) -> { from, to, days: ['YYYY-MM-DD', ...] } albo { error }. */
export function monthRange(month, months = 1) {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  const n = Number(months);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return { error: 'Choose a month' };
  if (!Number.isInteger(n) || n < 1 || n > MAX_MONTHS) return { error: `Show 1 to ${MAX_MONTHS} months` };
  const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  const end = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + n, 0));
  const days = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) days.push(iso(d));
  return { from: days[0], to: days[days.length - 1], days };
}

const add = (obj, k, s) => { obj[k] = (obj[k] || 0) + s; };

/** Wiersze eksportu -> { people: [{ accountId, name, total, days, projects: [{ key, name, total, days }] }], dayTotals, total }.
 * days = { 'YYYY-MM-DD': sekundy }; osoby alfabetycznie, projekty wg klucza. */
export function buildTimesheet(rows, projectNames = {}) {
  const people = {};
  const dayTotals = {};
  let total = 0;
  for (const r of rows) {
    if (!r.seconds) continue;
    const pid = r.accountId || r.author || '?';
    const p = people[pid] || (people[pid] = { accountId: r.accountId || '', name: r.author || 'Unknown', total: 0, days: {}, projects: {} });
    const key = r.project || '?';
    const pr = p.projects[key] || (p.projects[key] = { key, name: projectNames[key] || '', total: 0, days: {} });
    add(pr.days, r.date, r.seconds); pr.total += r.seconds;
    add(p.days, r.date, r.seconds); p.total += r.seconds;
    add(dayTotals, r.date, r.seconds); total += r.seconds;
  }
  return {
    people: Object.values(people)
      .map((p) => ({ ...p, projects: Object.values(p.projects).sort((a, b) => a.key.localeCompare(b.key)) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    dayTotals,
    total,
  };
}
