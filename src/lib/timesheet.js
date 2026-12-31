// Timesheet (FRG-22, FRG-28): siatka - wiersze grupowane wg wybranych poziomow (osoba, projekt, epik, zgloszenie), kolumny = dni.
// Czyste funkcje - testowane bez Forge; groupTimesheet uzywa tez frontend (zmiana grupowania bez ponownego pobierania).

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

/** Poziomy grupowania wierszy (FRG-28). Kolejnosc wyboru = kolejnosc zagniezdzenia. */
export const LEVELS = [
  { id: 'person', label: 'Person' },
  { id: 'project', label: 'Project' },
  { id: 'epic', label: 'Epic' },
  { id: 'issue', label: 'Issue' },
];
export const DEFAULT_GROUPING = ['person', 'project', 'issue'];   // FRG-43
const NONE = { person: 'Unknown', project: 'No project', epic: 'No epic', issue: 'No issue' };
const FIELD = { person: 'a', project: 'p', epic: 'e', issue: 'i' };

/** Poprawna lista poziomow: znane, bez powtorzen; pusta -> domyslna. */
export function normalizeGrouping(levels) {
  const known = new Set(LEVELS.map((l) => l.id));
  const out = [...new Set((levels || []).filter((l) => known.has(l)))];
  return out.length ? out : [...DEFAULT_GROUPING];
}

/** Wiersze eksportu -> { entries: [{ a, p, e, i, d, s }], names: { person, project, epic, issue } }.
 * Wpis = suma sekund na osobe / projekt / epik / zgloszenie / dzien. Epik = epik zgloszenia: worklog na samym epiku,
 * na zgloszeniu pod nim albo na podzadaniu (epicOf). */
export function compactTimesheet(rows, projectNames = {}) {
  const sums = new Map();
  const names = { person: {}, project: {}, epic: {}, issue: {}, epicValues: {} };   // epicValues: klucz epika -> { lista: etykieta } (FRG-44)
  for (const r of rows) {
    if (!r.seconds) continue;
    const e = { a: r.accountId || r.author || '', p: r.project || '', e: r.epic || '', i: r.issue || '', d: r.date };
    const k = [e.a, e.p, e.e, e.i, e.d].join('\u0000');
    const cur = sums.get(k);
    if (cur) cur.s += r.seconds; else sums.set(k, { ...e, s: r.seconds });
    if (e.a) names.person[e.a] = r.author || names.person[e.a] || '';
    if (e.p) names.project[e.p] = projectNames[e.p] || names.project[e.p] || '';
    if (e.e) names.epic[e.e] = r.epicSummary || names.epic[e.e] || '';
    if (e.i) names.issue[e.i] = r.summary || names.issue[e.i] || '';
    if (e.e && r.epicValues && Object.keys(r.epicValues).length) names.epicValues[e.e] = r.epicValues;
  }
  return { entries: [...sums.values()], names };
}

const order = (a, b) => {
  if (a.level === 'person') return a.name.localeCompare(b.name);
  if (!a.key !== !b.key) return a.key ? -1 : 1;   // "No epic" itp. na koncu
  return a.key.localeCompare(b.key, undefined, { numeric: true });
};

/** Wpisy -> { levels, nodes: [{ id, level, key, name, total, days, children }], dayTotals, total, people }.
 * accountIds (opcjonalnie) zaweza do wybranych osob; people = liczba osob w wyniku.
 * Osoby po nazwie, projekty / epiki / zgloszenia po kluczu (CRSN-2 przed CRSN-10), brak wartosci na koncu. */
export function groupTimesheet({ entries, names } = {}, levels, accountIds = null) {
  const lv = normalizeGrouping(levels);
  const pick = accountIds && accountIds.length ? new Set(accountIds) : null;
  const root = { children: new Map() };
  const dayTotals = {};
  const people = new Set();
  let total = 0;
  for (const en of entries || []) {
    if (pick && !pick.has(en.a)) continue;
    people.add(en.a);
    add(dayTotals, en.d, en.s); total += en.s;
    let node = root;
    for (const level of lv) {
      const key = en[FIELD[level]] || '';
      let child = node.children.get(key);
      if (!child) {
        const person = level === 'person';
        const name = person ? names?.person?.[key] || NONE.person : (key ? names?.[level]?.[key] || '' : NONE[level]);
        child = { id: `${node.id || ''}/${level}:${key}`, level, key: person ? '' : key, name, total: 0, days: {}, children: new Map() };
        if (person) child.account = key;   // FRG-43: logowanie z siatki tylko we wlasnych wierszach
        // FRG-44: wartosci pol Jira list z epika - na wierszach zgloszenia i epika (do arkusza Timesheet)
        if ((level === 'issue' || level === 'epic') && names?.epicValues?.[en.e]) child.epicValues = names.epicValues[en.e];
        node.children.set(key, child);
      }
      add(child.days, en.d, en.s); child.total += en.s;
      node = child;
    }
  }
  const finish = (m) => [...m.values()].sort(order).map((n) => ({ ...n, children: finish(n.children) }));
  return { levels: lv, nodes: finish(root.children), dayTotals, total, people: people.size };
}

export const MAX_PEOPLE = 50;

/** FRG-33: filtr osob z widoku -> unikalne accountId (max MAX_PEOPLE) albo null = wszyscy. */
export function normalizeAccountIds(list) {
  if (!Array.isArray(list)) return null;
  const ids = [...new Set(list.filter((x) => typeof x === 'string' && /^[\w:-]{1,128}$/.test(x)))].slice(0, MAX_PEOPLE);
  return ids.length ? ids : null;
}
