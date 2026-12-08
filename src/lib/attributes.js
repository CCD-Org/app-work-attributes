// Logika atrybutow pracy (bez zaleznosci od Forge - testowana przez node --test).
// Opcje: konfiguracja calej instancji (Forge storage), atrybut worklogu: wlasciwosc worklogu PROPERTY_KEY.

export const PROPERTY_KEY = 'work-attribute';
export const NONE = '(none)';
export const DEFAULT_CONFIG = { required: true, options: [] };

/** Etykieta -> id (slug), unikalne wzgledem istniejacych. Id sie nie zmienia przy zmianie nazwy. */
export function slugId(label, taken = []) {
  const base = String(label).replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFKD')
    .replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'option';
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}-${n}`;
  return id;
}

/** Konfiguracja od administratora -> poprawna konfiguracja albo blad (string). */
export function validateConfig(cfg, previous = DEFAULT_CONFIG) {
  const options = [];
  const seen = new Set();
  for (const o of cfg?.options || []) {
    const label = String(o.label || '').trim();
    if (!label) return { error: 'Option name cannot be empty' };
    if (label.length > 60) return { error: `Option name too long (max 60): ${label}` };
    const key = label.toLowerCase();
    if (seen.has(key)) return { error: `Duplicate option: ${label}` };
    seen.add(key);
    const id = o.id || slugId(label, [...options.map((x) => x.id), ...previous.options.map((x) => x.id)]);
    options.push({ id, label, active: o.active !== false });
  }
  // usuniecie opcji uzywanej w worklogach zgubiloby etykiete w eksporcie - opcje sie wylacza, nie usuwa
  for (const old of previous.options) {
    if (!options.some((o) => o.id === old.id)) options.push({ ...old, active: false });
  }
  if (cfg?.required !== false && !options.some((o) => o.active)) {
    return { error: 'At least one active option is needed when the attribute is required' };
  }
  return { config: { required: cfg?.required !== false, options } };
}

export function activeOptions(cfg) {
  return (cfg?.options || []).filter((o) => o.active);
}

/** "1h 30m", "2d", "45m", "1.5h", "1w" -> sekundy (dzien/tydzien wg ustawien time tracking) albo null. */
export function parseDuration(text, hoursPerDay = 8, daysPerWeek = 5) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return null;
  const unit = { w: hoursPerDay * daysPerWeek * 3600, d: hoursPerDay * 3600, h: 3600, m: 60 };
  let total = 0;
  let rest = s;
  const re = /^\s*(\d+(?:[.,]\d+)?)\s*([wdhm])/;
  while (rest.trim()) {
    const m = re.exec(rest);
    if (!m) return null;
    total += parseFloat(m[1].replace(',', '.')) * unit[m[2]];
    rest = rest.slice(m[0].length);
  }
  total = Math.round(total);
  return total >= 60 ? total : null;
}

export function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ') || '0m';
}

/** Data (RRRR-MM-DD), godzina (GG:MM) i getTimezoneOffset() przegladarki -> "started" dla Jira. */
export function startedAt(date, time, tzOffsetMinutes) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{1,2}:\d{2}$/.test(time || '')) return null;
  const [hh, mm] = time.split(':').map(Number);
  if (hh > 23 || mm > 59) return null;
  const off = -Number(tzOffsetMinutes || 0);   // getTimezoneOffset: UTC+1 -> -60
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date}T${pad(hh)}:${pad(mm)}:00.000${sign}${pad(Math.floor(a / 60))}${pad(a % 60)}`;
}

/** Walidacja wpisu z okna Log work -> { error } albo { body } dla POST /issue/{key}/worklog. */
export function worklogRequest(input, cfg, tt = {}) {
  const seconds = parseDuration(input.timeSpent, tt.hoursPerDay, tt.daysPerWeek);
  if (!seconds) return { error: 'Time spent: use a format like 1h 30m, 45m or 1d' };
  const started = startedAt(input.date, input.time, input.tzOffset);
  if (!started) return { error: 'Date and time are required (time as HH:MM)' };
  const opt = activeOptions(cfg).find((o) => o.id === input.attributeId);
  if (input.attributeId && !opt) return { error: 'The selected attribute is no longer available' };
  if (!opt && cfg.required) return { error: 'Choose a work attribute' };
  const body = { timeSpentSeconds: seconds, started };
  const comment = String(input.comment || '').trim();
  if (comment) {
    body.comment = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: comment }] }] };
  }
  if (opt) body.properties = [{ key: PROPERTY_KEY, value: { id: opt.id, label: opt.label } }];
  return { body };
}

/** Atrybut worklogu (expand=properties): aktualna etykieta po id, a gdy opcji juz nie ma - zapisana etykieta. */
export function attributeOf(worklog, cfg) {
  const p = (worklog.properties || []).find((x) => x.key === PROPERTY_KEY)?.value;
  if (!p?.id) return { id: '', label: NONE };
  const o = (cfg?.options || []).find((x) => x.id === p.id);
  return { id: p.id, label: o ? o.label : p.label || p.id };
}

/** ADF komentarza -> zwykly tekst. */
export function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfText);
  return node.type === 'paragraph' ? inner.join('') : inner.join(node.type === 'doc' ? '\n' : '');
}

export const CSV_COLUMNS = ['Issue', 'Summary', 'Project', 'Author', 'Started', 'Time spent (h)', 'Seconds', 'Attribute', 'Comment'];

export function csvCell(v) {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;   // ochrona przed formulami w Excelu
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const r of rows) {
    lines.push([r.issue, r.summary, r.project, r.author, r.started, (r.seconds / 3600).toFixed(2), r.seconds,
      r.attribute, r.comment].map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

// --- eksport zbiorczy: /worklog/updated (id zmienionych worklogow) -> /worklog/list (do 1000 naraz) -> zgloszenia
export const LIST_BATCH = 1000;      // limit POST /rest/api/3/worklog/list
export const ISSUE_BATCH = 100;      // id in (...) w jednym zapytaniu JQL
export const SINCE_MARGIN_DAYS = 31; // worklog z data "started" wczesniejsza niz zapis (logowanie wstecz) - zapas

/** Poczatek wyszukiwania /worklog/updated (ms): "from" minus zapas - worklog nie moze byc zmieniony przed utworzeniem,
 * ale moze byc utworzony z data rozpoczecia w przyszlosci, wiec zapas obejmuje tez to. */
export function sinceMs(from, marginDays = SINCE_MARGIN_DAYS) {
  return Date.parse(`${from}T00:00:00Z`) - marginDays * 86400000;
}

export function chunks(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Dzien worklogu z "started" (data w strefie autora wpisu, jak w Jira). */
export const dayOf = (w) => String(w.started || '').slice(0, 10);

export function inRange(w, from, to) {
  const d = dayOf(w);
  return (!from || d >= from) && (!to || d <= to);
}

/** Worklogi (z expand=properties) + zgloszenia {id: {key, summary, project}} -> wiersze eksportu po filtrach. */
export function exportRows(worklogs, issues, cfg, { from, to, attributeId, project } = {}) {
  return worklogs.filter((w) => inRange(w, from, to))
    .map((w) => ({ w, a: attributeOf(w, cfg), issue: issues[String(w.issueId)] }))
    .filter(({ issue }) => issue && (!project || issue.project === project))
    .filter(({ a }) => !attributeId || (attributeId === 'none' ? !a.id : a.id === attributeId))
    .map(({ w, a, issue }) => ({
      issue: issue.key, summary: issue.summary, project: issue.project, author: w.author?.displayName || '',
      started: w.started, seconds: w.timeSpentSeconds || 0, attribute: a.label, comment: adfText(w.comment),
    }))
    .sort((x, y) => String(x.started).localeCompare(String(y.started)) || x.issue.localeCompare(y.issue));
}

/** Suma czasu per atrybut (podsumowanie eksportu). */
export function totals(rows) {
  const out = {};
  for (const r of rows) out[r.attribute] = (out[r.attribute] || 0) + r.seconds;
  return Object.entries(out).sort((a, b) => b[1] - a[1]).map(([attribute, seconds]) => ({ attribute, seconds }));
}
