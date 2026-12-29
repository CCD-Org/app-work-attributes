// Przyciski kopiowania eksportu (FRG-19). UI Kit nie ma dostepu do schowka (dokument bez fokusu) - klikniecie w tym
// Frame daje fokus i aktywacje uzytkownika w tym dokumencie. Dane z export.jsx przez events (@forge/bridge).
import { events, view } from '@forge/bridge';

const $ = (id) => document.getElementById(id);
let data = null;   // { csv, tsv, rows }

function say(text, kind = '') {
  $('msg').textContent = text;
  $('msg').className = `msg ${kind}`;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // zapas: zaznaczenie ukrytego pola + execCommand (starsze przegladarki / brak zgody clipboard-write)
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    ta.remove();
    return ok;
  }
}

async function onCopy(kind) {
  if (!data) return;
  const ok = await copy(kind === 'tsv' ? data.tsv : data.csv);
  if (ok) say(`Copied ${data.rows} worklogs${kind === 'tsv' ? ' - paste into Excel (Ctrl+V)' : ' as CSV'}`, 'ok');
  else say('Your browser blocked copying - select the text in the CSV tab and press Ctrl+C', 'err');
}

async function main() {
  try { await view.theme.enable(); } catch (e) { /* jasne wartosci zapasowe w CSS */ }
  $('csv').addEventListener('click', () => onCopy('csv'));
  $('tsv').addEventListener('click', () => onCopy('tsv'));
  await events.on('work-attributes-export:data', (payload) => {
    data = payload && payload.csv ? payload : null;
    $('csv').disabled = $('tsv').disabled = !data;
    say('');
  });
  await events.emit('work-attributes-export:ready', {});
}

main();
