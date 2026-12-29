// Siatka Timesheet (FRG-22): osoba (suma) + wiersze projektow, kolumny = dni, suma wiersza i dnia.
// Dane z timesheet.jsx przez events (@forge/bridge); renderowanie zwyklym DOM.
import { events, view } from '@forge/bridge';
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

function cells(tr, days, values, today, label) {
  for (const d of days) {
    const info = dayInfo(d);
    const s = values[d] || 0;
    const td = el('td', { class: `num${info.weekend ? ' weekend' : ''}${d === today ? ' today' : ''}`, text: fmt(s) });
    if (s) td.title = `${label} - ${d}: ${fmt(s)} h`;
    tr.append(td);
  }
}

function render(data) {
  const { days, people, dayTotals, total, today } = data;
  const table = el('table');
  const head = el('tr', {}, el('th', { class: 'name', scope: 'col', text: 'Person / project' }));
  for (const d of days) {
    const info = dayInfo(d);
    head.append(el('th', { class: `day${info.weekend ? ' weekend' : ''}${d === today ? ' today' : ''}`, scope: 'col', title: d },
      document.createTextNode(String(info.dom)), el('span', { text: info.dow })));
  }
  head.append(el('th', { class: 'day total', scope: 'col', text: 'Total' }));
  table.append(el('thead', {}, head));
  const body = el('tbody');
  for (const p of people) {
    const id = p.accountId || p.name;
    const open = !collapsed.has(id);
    const btn = el('button', { class: 'toggle', type: 'button', 'aria-expanded': String(open), 'aria-label': `${open ? 'Hide' : 'Show'} projects of ${p.name}`, text: open ? '▾' : '▸' });
    btn.addEventListener('click', () => { if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id); render(data); });
    const tr = el('tr', { class: 'person' }, el('th', { class: 'name', scope: 'row', title: p.name }, btn, document.createTextNode(p.name)));
    cells(tr, days, p.days, today, p.name);
    tr.append(el('td', { class: 'num total', text: fmt(p.total) }));
    body.append(tr);
    for (const pr of p.projects) {
      const label = pr.name ? `${pr.key} ${pr.name}` : pr.key;
      const r = el('tr', { class: `project${open ? '' : ' hidden'}` },
        el('th', { class: 'name', scope: 'row', title: `${p.name} - ${label}` }, el('span', { class: 'key', text: pr.key }), document.createTextNode(pr.name || '')));
      cells(r, days, pr.days, today, `${p.name} - ${pr.key}`);
      r.append(el('td', { class: 'num total', text: fmt(pr.total) }));
      body.append(r);
    }
  }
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
    const sheet = worklogSheet(r.rows || [], r.fields || [], current?.selected);
    save(xlsx([sheet, timesheetSheet(current)]), `worklogs-${period(current)}.xlsx`);
    say(`${sheet.rows.length - 1} worklogs`);
  });
  await events.on('work-attributes-grid:data', (payload) => {
    if (!payload?.days) return;
    current = payload;
    $('dl-grid').disabled = $('dl-rows').disabled = false;
    render(payload);
  });
  await events.emit('work-attributes-grid:ready', {});
}

main();
