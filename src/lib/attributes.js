// Logika atrybutow pracy (bez zaleznosci od Forge - testowana przez node --test).
// Konfiguracja calej instancji (Forge storage): pola wyboru (np. Firma, Branza), kazde z wlasna lista opcji,
// w kazdym polu reguly JQL (na ktorych zgloszeniach pole jest opcjonalne / wymagane). Wartosci worklogu: wlasciwosc PROPERTY_KEY.
// FRG-44: pole moze miec wlasne pole Jira typu aplikacji (jiraField, np. Klient/Branza, Product na epiku) z tymi samymi opcjami;
// wartosc z epika = domyslna wartosc w Log work. Dawne ustawienie productField (dowolne pole Jira) zastapione.

export const PROPERTY_KEY = 'work-attributes';   // { <id pola>: { id, label } }
export const LEGACY_KEY = 'work-attribute';      // v1: { id, label } jednego atrybutu
export const LEGACY_FIELD = 'attribute';
export const NONE = '(none)';
export const STATES = ['optional', 'required'];
export const DEFAULT_CONFIG = { version: 3, fields: [] };

/** Etykieta -> id (slug), unikalne wzgledem istniejacych. Id sie nie zmienia przy zmianie nazwy. */
export function slugId(label, taken = []) {
  const base = String(label).replace(/\u0142/g, 'l').replace(/\u0141/g, 'L').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'option';
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}-${n}`;
  return id;
}

/** Starsze konfiguracje -> v3 (reguly JQL w kazdym polu):
 * v1 (jedna lista + "required") -> pole "Work attribute" z regula dla wszystkich zgloszen;
 * v2 (reguly wspolne: JQL + stan kazdego pola) -> kazda regula trafia do pol, dla ktorych miala stan. */
export function migrate(cfg) {
  if (!cfg) return structuredClone(DEFAULT_CONFIG);
  if (cfg.version === 3) {
    const { productField, ...rest } = cfg;   // FRG-44: ustawienie usuniete
    return { ...structuredClone(DEFAULT_CONFIG), ...rest };
  }
  if (cfg.version === 2) {
    return {
      version: 3,
      fields: (cfg.fields || []).map((f) => ({
        ...f,
        rules: (cfg.rules || []).filter((r) => STATES.includes(r.states?.[f.id]))
          .map((r) => ({ id: `${r.id}-${f.id}`, jql: r.jql || '', state: r.states[f.id] })),
      })),
    };
  }
  const options = cfg.options || [];
  return {
    version: 3,
    fields: options.length ? [{
      id: LEGACY_FIELD, label: 'Work attribute', active: true, options,
      rules: [{ id: 'all', jql: '', state: cfg.required === false ? 'optional' : 'required' }],
    }] : [],
  };
}

function validateOptions(field, previous) {
  const options = [];
  const seen = new Set();
  for (const o of field.options || []) {
    const label = String(o.label || '').trim();
    if (!label) return { error: `${field.label}: option name cannot be empty` };
    if (label.length > 60) return { error: `${field.label}: option name too long (max 60): ${label}` };
    if (seen.has(label.toLowerCase())) return { error: `${field.label}: duplicate option ${label}` };
    seen.add(label.toLowerCase());
    const taken = [...options.map((x) => x.id), ...(previous?.options || []).map((x) => x.id)];
    options.push({ id: o.id || slugId(label, taken), label, active: o.active !== false });
  }
  // usuniecie opcji uzywanej w worklogach zgubiloby etykiete w eksporcie - opcje sie wylacza, nie usuwa
  for (const old of previous?.options || []) {
    if (!options.some((o) => o.id === old.id)) options.push({ ...old, active: false });
  }
  return { options };
}

function validateRules(field, options) {
  const rules = [];
  for (const [i, r] of (field.rules || []).entries()) {
    const where = `${field.label}, rule ${i + 1}`;
    const jql = String(r.jql || '').trim();
    if (jql.length > 2000) return { error: `${where}: JQL too long` };
    if (!STATES.includes(r.state)) return { error: `${where}: choose Optional or Required` };
    if (r.state === 'required' && field.active !== false && !options.some((o) => o.active)) {
      return { error: `${where}: the field is required but has no active options` };
    }
    rules.push({ id: r.id || `${slugId(field.label)}-r${Date.now().toString(36)}${i}`, jql, state: r.state });
  }
  return { rules };
}

/** Konfiguracja od administratora -> { config } albo { error }. JQL regul sprawdza resolver (API Jira). */
export function validateConfig(input, previousRaw = DEFAULT_CONFIG) {
  const previous = migrate(previousRaw);
  const deleted = previous.deletedFields || [];
  const fields = [];
  const seen = new Set();
  // pole usuniete (deleteField) nie wraca z nieaktualnego szkicu w przegladarce
  for (const f of (input?.fields || []).filter((x) => !x.id || !deleted.includes(x.id))) {
    const label = String(f.label || '').trim();
    if (!label) return { error: 'Field name cannot be empty' };
    if (label.length > 40) return { error: `Field name too long (max 40): ${label}` };
    if (seen.has(label.toLowerCase())) return { error: `Duplicate field: ${label}` };
    seen.add(label.toLowerCase());
    const id = f.id || slugId(label, [...fields.map((x) => x.id), ...previous.fields.map((x) => x.id), ...deleted]);
    const o = validateOptions({ ...f, label }, previous.fields.find((x) => x.id === id));
    if (o.error) return o;
    const r = validateRules({ ...f, label }, o.options);
    if (r.error) return r;
    // pole Jira (FRG-44) ustawia tylko serwer (linkJiraField) - nie przychodzi z przegladarki
    const jiraField = previous.fields.find((x) => x.id === id)?.jiraField;
    fields.push({ id, label, active: f.active !== false, options: o.options, rules: r.rules, ...(jiraField ? { jiraField } : {}) });
  }
  for (const old of previous.fields) {   // pole tez sie wylacza, nie usuwa (historia eksportu)
    if (!fields.some((f) => f.id === old.id)) fields.push({ ...old, active: false });
  }
  // gdzie dostepny jest Log work (with category) (FRG-16): reguly JQL bez stanu; brak regul = wszystkie zgloszenia
  const logWorkRules = [];
  for (const [i, r] of (input?.logWorkRules || []).entries()) {
    const jql = String(r.jql || '').trim();
    if (jql.length > 2000) return { error: `Log work availability, rule ${i + 1}: JQL too long` };
    logWorkRules.push({ id: r.id || `lw-r${Date.now().toString(36)}${i}`, jql });
  }
  // seeds: znacznik jednorazowych migracji danych (applySeed) - przechodzi przez zapis, zeby seed nie wrocil
  const seeds = previous.seeds?.length ? { seeds: previous.seeds } : {};
  const gone = deleted.length ? { deletedFields: deleted } : {};
  const lw = logWorkRules.length ? { logWorkRules } : {};
  return { config: { version: 3, fields, ...seeds, ...gone, ...lw } };
}

/** Jednorazowe wgranie pol (np. slownikow) do konfiguracji: pola seeda zastepuja biezace o tym samym id, pozostale pola
 * sie wylaczaja (jak przy zapisie z UI - historia eksportu zostaje). Drugi raz nic nie zmienia (znacznik w cfg.seeds).
 * -> { config, changed } albo { error }. */
export function applySeed(raw, seedId, seedFields) {
  const cfg = migrate(raw);
  if ((cfg.seeds || []).includes(seedId)) return { config: cfg, changed: false };
  const r = validateConfig({ fields: seedFields, logWorkRules: cfg.logWorkRules }, raw);
  if (r.error) return r;
  return { config: { ...r.config, seeds: [...(cfg.seeds || []), seedId] }, changed: true };
}

/** Reguly aktywnych pol (do dopasowania JQL): [{ id, jql, fieldId, state }]. */
export function allRules(cfg) {
  return cfg.fields.filter((f) => f.active !== false)
    .flatMap((f) => (f.rules || []).map((r) => ({ ...r, fieldId: f.id, fieldLabel: f.label })));
}

/** Log work (with category) na zgloszeniu: brak regul = wszedzie, inaczej gdy pasuje ktorakolwiek regula. */
export function logWorkAvailable(cfg, matchedRuleIds) {
  const rules = cfg.logWorkRules || [];
  return !rules.length || rules.some((r) => matchedRuleIds.includes(r.id));
}

/** Reguly pasujace do zgloszenia -> pola do pokazania: [{ id, label, state, options (aktywne) }].
 * Pole wymagane, jesli ktorakolwiek jego pasujaca regula tak mowi; brak pasujacej reguly = pole ukryte. */
export function fieldStates(cfg, matchedRuleIds) {
  const out = [];
  for (const f of cfg.fields.filter((x) => x.active !== false)) {
    const hit = (f.rules || []).filter((r) => matchedRuleIds.includes(r.id));
    if (!hit.length) continue;
    out.push({ id: f.id, label: f.label, state: hit.some((r) => r.state === 'required') ? 'required' : 'optional',
      options: f.options.filter((o) => o.active) });
  }
  return out;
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

/** Wartosci z okna ({ <pole>: <id opcji> }) wobec pol zgloszenia -> { values: { pole: {id,label} } } albo { error }. */
export function pickValues(input, fields) {
  const values = {};
  for (const f of fields) {
    const chosen = input?.[f.id];
    const opt = f.options.find((o) => o.id === chosen);
    if (chosen && !opt) return { error: `${f.label}: the selected option is no longer available` };
    if (!opt && f.state === 'required') return { error: `Choose ${f.label}` };
    if (opt) values[f.id] = { id: opt.id, label: opt.label };
  }
  return { values };
}

/** Walidacja wpisu z okna Log work -> { error } albo { body } dla POST /issue/{key}/worklog. */
export function worklogRequest(input, fields, tt = {}) {
  const seconds = parseDuration(input.timeSpent, tt.hoursPerDay, tt.daysPerWeek);
  if (!seconds) return { error: 'Time spent: use a format like 1h 30m, 45m or 1d' };
  const started = startedAt(input.date, input.time, input.tzOffset);
  if (!started) return { error: 'Date and time are required (time as HH:MM)' };
  const v = pickValues(input.values, fields);
  if (v.error) return v;
  const body = { timeSpentSeconds: seconds, started };
  const comment = String(input.comment || '').trim();
  if (comment) {
    body.comment = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: comment }] }] };
  }
  if (Object.keys(v.values).length) body.properties = [{ key: PROPERTY_KEY, value: v.values }];
  return { body };
}

/** Wartosci worklogu (expand=properties) -> { <pole>: { id, label } }; etykieta aktualna po id, gdy opcji brak - zapisana.
 * Uwzglednia worklogi z v1 (wlasciwosc LEGACY_KEY -> pole LEGACY_FIELD). */
export function valuesOf(worklog, cfg) {
  const props = worklog.properties || [];
  const raw = { ...(props.find((x) => x.key === PROPERTY_KEY)?.value || {}) };
  const legacy = props.find((x) => x.key === LEGACY_KEY)?.value;
  if (legacy?.id && !raw[LEGACY_FIELD]) raw[LEGACY_FIELD] = legacy;
  const out = {};
  for (const [fid, v] of Object.entries(raw)) {
    if (!v?.id) continue;
    const opt = cfg.fields.find((f) => f.id === fid)?.options.find((o) => o.id === v.id);
    out[fid] = { id: v.id, label: opt ? opt.label : v.label || v.id };
  }
  return out;
}

/** ADF komentarza -> zwykly tekst. */
export function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfText);
  return node.type === 'paragraph' ? inner.join('') : inner.join(node.type === 'doc' ? '\n' : '');
}

/** Wartosc pola Jira (select, tekst, lista, uzytkownik...) -> tekst do eksportu. */
export function fieldText(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(fieldText).filter(Boolean).join(', ');
  if (typeof v === 'object') return v.value ?? v.name ?? v.displayName ?? v.key ?? '';
  return String(v);
}

/** Epik zgloszenia z pol issuetype/parent: { epic } albo { via: id rodzica } gdy trzeba siegnac poziom wyzej (podzadanie). */
export function epicOf(issue) {
  const f = issue.fields || {};
  if (f.issuetype?.hierarchyLevel === 1) return { epic: { id: issue.id, key: issue.key, summary: f.summary } };
  const p = f.parent;
  if (!p) return { epic: null };
  if (p.fields?.issuetype?.hierarchyLevel === 1) return { epic: { id: p.id, key: p.key, summary: p.fields.summary } };
  if (f.issuetype?.subtask) return { via: p.id };
  return { epic: null };
}


// --- pola Jira list (FRG-44)
export const FIELD_TYPE_KEY = 'work-attribute-list';   // modul jira:customFieldType w manifest.yml
const CF_ID = /^customfield_\d+$/;

/** Konfiguracja z polem Jira przypietym do listy (po utworzeniu pola przez resolver). */
export function linkJiraField(cfg, fieldId, jiraField) {
  if (!CF_ID.test(jiraField?.id || '')) throw new Error('Invalid Jira field id');
  return { ...cfg, fields: cfg.fields.map((f) => (f.id === fieldId ? { ...f, jiraField: { id: jiraField.id, name: String(jiraField.name || f.label) } } : f)) };
}

/** Listy z polem Jira: [{ id, label, jiraField }] (takze wylaczone - historia eksportu). */
export const linkedFields = (cfg) => cfg.fields.filter((f) => CF_ID.test(f.jiraField?.id || ''))
  .map((f) => ({ id: f.id, label: f.label, jiraField: f.jiraField.id, active: f.active !== false }));

/** Lista po id pola Jira. */
export const listOfJiraField = (cfg, jiraFieldId) => cfg.fields.find((f) => f.jiraField?.id === jiraFieldId) || null;

/** Wartosc pola Jira listy ({ id, label }) -> aktualna etykieta (po id, zmiana nazwy opcji), inaczej zapisana. */
export function listValueLabel(cfg, listId, value) {
  if (!value?.id) return '';
  const opt = cfg.fields.find((f) => f.id === listId)?.options.find((o) => o.id === value.id);
  return opt ? opt.label : String(value.label || value.id);
}

/** Pola epika (fields z GET issue) -> wartosci list z polem Jira: { <id listy>: { id, label } }. */
export function epicValues(cfg, epicFields) {
  const out = {};
  for (const l of linkedFields(cfg)) {
    const v = epicFields?.[l.jiraField];
    if (v?.id) out[l.id] = { id: v.id, label: listValueLabel(cfg, l.id, v) };
  }
  return out;
}

/** Domyslne wartosci Log work (FRG-44): wartosc z epika, gdy pole jest w formularzu i opcja jest aktywna. -> { <pole>: <id opcji> } */
export function epicDefaults(formFields, values) {
  const out = {};
  for (const f of formFields) {
    const v = values?.[f.id];
    if (v?.id && f.options.some((o) => o.id === v.id)) out[f.id] = v.id;
  }
  return out;
}

/** Pola w eksporcie: wszystkie skonfigurowane (takze wylaczone - historia). */
export function exportFields(cfg) {
  return cfg.fields.map((f) => ({ id: f.id, label: f.active ? f.label : `${f.label} (inactive)` }));
}

// --- eksport zbiorczy: /worklog/updated (id zmienionych worklogow) -> /worklog/list (do 1000 naraz) -> zgloszenia
export const LIST_BATCH = 1000;      // limit POST /rest/api/3/worklog/list
export const ISSUE_BATCH = 100;      // id in (...) w jednym zapytaniu JQL
export const SINCE_MARGIN_DAYS = 31; // worklog z data "started" wczesniejsza niz zapis (logowanie wstecz) - zapas

/** Poczatek wyszukiwania /worklog/updated (ms): "from" minus zapas - worklog moze byc zapisany z data wczesniejsza
 * albo pozniejsza niz moment zapisu, wiec zapas obejmuje oba przypadki. */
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

/** Worklogi + zgloszenia { id: { key, summary, project, epic, epicSummary, epicValues } } -> wiersze eksportu po filtrach.
 * filtr wartosci: fieldId + valueId ('none' = brak wartosci w tym polu). */
export function exportRows(worklogs, issues, cfg, { from, to, project, fieldId, valueId } = {}) {
  return worklogs.filter((w) => inRange(w, from, to))
    .map((w) => ({ w, v: valuesOf(w, cfg), issue: issues[String(w.issueId)] }))
    .filter(({ issue }) => issue && (!project || issue.project === project))
    .filter(({ v }) => !fieldId || !valueId || (valueId === 'none' ? !v[fieldId] : v[fieldId]?.id === valueId))
    .map(({ w, v, issue }) => ({
      date: dayOf(w), started: w.started, accountId: w.author?.accountId || '', author: w.author?.displayName || '',
      issue: issue.key, summary: issue.summary, project: issue.project,
      epic: issue.epic || '', epicSummary: issue.epicSummary || '', epicValues: issue.epicValues || {},
      values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.label])),
      seconds: w.timeSpentSeconds || 0, comment: adfText(w.comment),
    }))
    .sort((x, y) => String(x.started).localeCompare(String(y.started)) || x.issue.localeCompare(y.issue));
}


// --- usuwanie pola razem z historia (FRG-14)

/** Konfiguracja bez pola; id trafia do deletedFields (nie wraca z UI, nie jest uzyte ponownie dla nowego pola,
 * bo zadanie w tle czysci worklogi po tym id). */
export function removeField(cfg, fieldId) {
  return {
    ...cfg,
    fields: cfg.fields.filter((f) => f.id !== fieldId),
    deletedFields: [...new Set([...(cfg.deletedFields || []), fieldId])],
  };
}

/** Wlasciwosci worklogu -> operacje usuwajace wartosc pola: [{ key, action: 'put', value } | { key, action: 'delete' }].
 * Ostatnie pole we wlasciwosci -> usuniecie calej wlasciwosci; pole v1 (LEGACY_FIELD) -> takze wlasciwosc LEGACY_KEY. */
export function stripOps(properties, fieldId) {
  const props = properties || [];
  const ops = [];
  const cur = props.find((p) => p.key === PROPERTY_KEY)?.value;
  if (cur && Object.prototype.hasOwnProperty.call(cur, fieldId)) {
    const rest = { ...cur };
    delete rest[fieldId];
    ops.push(Object.keys(rest).length ? { key: PROPERTY_KEY, action: 'put', value: rest } : { key: PROPERTY_KEY, action: 'delete' });
  }
  if (fieldId === LEGACY_FIELD && props.some((p) => p.key === LEGACY_KEY)) ops.push({ key: LEGACY_KEY, action: 'delete' });
  return ops;
}
