// Siatka Timesheet (FRG-22, FRG-28): drzewo wierszy wg wybranego grupowania, kolumny = dni, suma wiersza i dnia.
// Dane z timesheet.jsx przez events (@forge/bridge); renderowanie zwyklym DOM.
// FRG-43: dzien w wierszu zgloszenia -> Log work (okno w timesheet-view); klucz zgloszenia / epika otwiera je w nowej karcie.
import { events, router, view } from '@forge/bridge';
import { timesheetSheet, worklogSheet } from './sheets';
import { xlsx } from './xlsx';

const wrap = document.getElementById('wrap');
const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const fmt = (s) => (s ? String(Math.round((s / 3600) * 100) / 100) : '');
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
};
const dayInfo = (d) => {
  const dt = new Date(`${d}T00:00:00Z`);
  const dow = dt.getUTCDay();
  return { dom: dt.getUTCDate(), dow: DOW[dow], weekend: dow === 0 || dow === 6 };
};
const collapsed = new Set();
const $ = (id) => document.getElementById(id);
let current = null;
const say = (text, err = false) => { $('msg').textContent = text; $('msg').className = `msg${err ? ' err' : ''}`; };

/** Zapis pliku w przegladarce (Blob + <a download>). */
function save(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const period = (d) => (d.from.slice(0, 7) === d.to.slice(0, 7) ? d.from.slice(0, 7) : `${d.from.slice(0, 7)}_${d.to.slice(0, 7)}`);

/** Komorki dni; logKey = klucz zgloszenia, gdy w wierszu mozna logowac (komorka = przycisk Log work). */
function cells(tr, days, values, today, label, logKey = '') {
  for (const d of days) {
    const info = dayInfo(d);
    const s = values[d] || 0;
    const td = el('td', { class: `num${info.weekend ? ' weekend' : ''}${d === today ? ' today' : ''}`, text: logKey ? '' : fmt(s) });
    if (s) td.title = `${label} - ${d}: ${fmt(s)} h`;
    if (logKey) {
      const what = `Log or delete work on ${logKey}, ${d}`;
      const btn = el('button', { class: 'log', type: 'button', 'aria-label': s ? `${fmt(s)} h. ${what}` : what, text: fmt(s) });
      btn.title = s ? `${fmt(s)} h - click to see, delete or log more` : `Log work on ${logKey}, ${d}`;
      btn.addEventListener('click', () => events.emit('work-attributes-grid:log', { issueKey: logKey, date: d }));
      td.classList.add('loggable');
      td.append(btn);
    }
    tr.append(td);
  }
}

const ISSUE_LEVELS = new Set(['issue', 'epic']);
/** Klucz zgloszenia jako link - router.open otwiera strone Jira w nowej karcie. */
function keyLink(key) {
  const a = el('a', { class: 'key', href: `/browse/${encodeURIComponent(key)}`, target: '_blank', rel: 'noopener', text: key, title: `Open ${key} in a new tab` });
  a.addEventListener('click', (e) => { e.preventDefault(); router.open(`/browse/${encodeURIComponent(key)}`); });
  return a;
}

const label = (n) => (n.key ? (n.name ? `${n.key} ${n.name}` : n.key) : n.name);

/** Wiersz wezla drzewa i (rekurencyjnie) jego dzieci; depth = wciecie; wezly z dziecmi maja przelacznik zwijania. */
function addRows(body, nodes, data, depth, path, hidden, account = null) {
  const { days, today, me } = data;
  for (const n of nodes) {
    const kids = n.children && n.children.length > 0;
    const open = !collapsed.has(n.id);
    const text = label(n);
    const title = [...path, text].join(' - ');
    const th = el('th', { class: 'name', scope: 'row', title, style: `padding-left: ${8 + depth * 20}px` });
    if (kids) {
      const btn = el('button', { class: 'toggle', type: 'button', 'aria-expanded': String(open), 'aria-label': `${open ? 'Hide' : 'Show'} rows under ${text}`, text: open ? '▾' : '▸' });
      btn.addEventListener('click', () => { if (collapsed.has(n.id)) collapsed.delete(n.id); else collapsed.add(n.id); render(data); });
      th.append(btn);
    } else th.append(el('span', { class: 'toggle' }));
    const who = n.level === 'person' ? n.account : account;
    if (n.key && ISSUE_LEVELS.has(n.level)) th.append(keyLink(n.key), document.createTextNode(n.name || ''));
    else if (n.key) th.append(el('span', { class: 'key', text: n.key }), document.createTextNode(n.name || ''));
    else th.append(document.createTextNode(n.name));
    const tr = el('tr', { class: `level-${Math.min(depth, 3)} ${kids ? 'group' : 'leaf'}${hidden ? ' hidden' : ''}` }, th);
    // logowanie jako biezacy uzytkownik: tylko wiersz zgloszenia we wlasnej galezi (albo bez poziomu Person nad nim)
    const loggable = n.level === 'issue' && n.key && me && (who === null || who === me);
    cells(tr, days, n.days, today, title, loggable ? n.key : '');
    tr.append(el('td', { class: 'num total', text: fmt(n.total) }));
    body.append(tr);
    if (kids) addRows(body, n.children, data, depth + 1, [...path, text], hidden || !open, who);
  }
}

function render(data) {
  const { days, nodes, dayTotals, total, today, levelLabels } = data;
  const table = el('table');
  const head = el('tr', {}, el('th', { class: 'name', scope: 'col', text: (levelLabels || []).join(' / ') }));
  for (const d of days) {
    const info = dayInfo(d);
    head.append(el('th', { class: `day${info.weekend ? ' weekend' : ''}${d === today ? ' today' : ''}`, scope: 'col', title: d },
      document.createTextNode(String(info.dom)), el('span', { text: info.dow })));
  }
  head.append(el('th', { class: 'day total', scope: 'col', text: 'Total' }));
  table.append(el('thead', {}, head));
  const body = el('tbody');
  addRows(body, nodes || [], data, 0, [], false);
  const foot = el('tr', { class: 'foot' }, el('th', { class: 'name', scope: 'row', text: 'Total' }));
  cells(foot, days, dayTotals, today, 'Total');
  foot.append(el('td', { class: 'num total', text: fmt(total) }));
  body.append(foot);
  table.append(body);
  wrap.replaceChildren(table);
}

async function main() {
  try { await view.theme.enable(); } catch (e) { /* jasne wartosci zapasowe w CSS */ }
  $('dl-grid').addEventListener('click', () => {
    if (!current) return;
    save(xlsx([timesheetSheet(current)]), `timesheet-${period(current)}.xlsx`);
    say('');
  });
  $('dl-rows').addEventListener('click', () => {
    if (!current) return;
    $('dl-rows').disabled = true;
    say('Collecting worklogs...');
    events.emit('work-attributes-grid:export', { from: current.from, to: current.to });
  });
  await events.on('work-attributes-grid:rows', (r) => {
    $('dl-rows').disabled = !current;
    if (!r || r.error) { say(r?.error || 'Could not collect worklogs', true); return; }
    const sheet = worklogSheet(r.rows || [], r.fields || [], current?.selected, r.epicColumns || []);
    save(xlsx([sheet, timesheetSheet(current)]), `worklogs-${period(current)}.xlsx`);
    say(`${sheet.rows.length - 1} worklogs`);
  });
  await events.on('work-attributes-grid:data', (payload) => {
    if (!payload?.days) return;
    if (current && current.levels?.join() !== payload.levels?.join()) collapsed.clear();
    current = payload;
    $('dl-grid').disabled = $('dl-rows').disabled = false;
    render(payload);
  });
  await events.emit('work-attributes-grid:ready', {});
}

main();
