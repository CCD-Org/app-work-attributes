import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Frame, Heading, Inline, Label, Lozenge, Modal, ModalBody, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Select, Spinner, Stack, Text,
  UserPicker, useProductContext, xcss,
} from '@forge/react';
import { events, invoke, requestJira } from '@forge/bridge';
import { FULL_WIDTH } from './layout';
import { DEFAULT_GROUPING, LEVELS, groupTimesheet } from '../lib/timesheet';
import { linkedFields } from '../lib/attributes';
import { dayWorklogs, deleteWorklog, jiraClient, loadExport, loadTimesheet } from '../lib/worklog-data';
import { LogWorkForm } from './log-work-form';

// Timesheet (FRG-22): wybor miesiaca (domyslnie biezacy), 1-3 miesiace, filtr osob; siatka rysowana w Frame (static/grid).
// FRG-33: filtr osob domyslnie = biezacy uzytkownik (szybsze pierwsze ladowanie); pusty = wszyscy.
// FRG-38: worklogi laduje przegladarka (requestJira jako uzytkownik) - bez compute Forge i limitu 25 s; z serwera tylko konfiguracja.
// FRG-28: grupowanie wierszy - dowolna kombinacja poziomow, kolejnosc wyboru = zagniezdzenie; liczone tutaj, bez ponownego invoke.
// FRG-43: klikniecie dnia w wierszu zgloszenia (Frame) -> Log work (with category) w oknie; po zapisie ponowne ladowanie.
// FRG-45: w tym samym oknie worklogi zgloszenia z tego dnia - wlasne mozna usunac (z potwierdzeniem).
const MONTHS = 12;   // ile miesiecy wstecz do wyboru
const pad = (n) => String(n).padStart(2, '0');
const monthOptions = () => {
  const now = new Date();
  return Array.from({ length: MONTHS }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    return { value, label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) };
  });
};
const SPAN = [1, 2, 3].map((n) => ({ value: n, label: n === 1 ? '1 month' : `${n} months` }));
const hours = (s) => (s / 3600).toFixed(2);
const LEVEL_OPTIONS = LEVELS.map((l) => ({ value: l.id, label: l.label }));
const DEFAULT_LEVELS = DEFAULT_GROUPING.map((id) => LEVEL_OPTIONS.find((o) => o.value === id));
const PEOPLE = xcss({ minWidth: '260px' });
const jira = jiraClient(requestJira);
const INDEX_LAG_MS = 1500;   // nowy worklog trafia do wyszukiwania JQL z opoznieniem
const levelLabel = (id) => LEVEL_OPTIONS.find((o) => o.value === id)?.label || id;

const WORKLOG = xcss({ backgroundColor: 'elevation.surface.sunken', borderRadius: 'border.radius', padding: 'space.100' });
const hhmm = (started) => String(started || '').slice(11, 16);

/** Worklogi zgloszenia z dnia; usuwanie wlasnych (jako uzytkownik - uprawnienia Jira). */
const DayWork = ({ issueKey, date, me, cfg, onChanged }) => {
  const [list, setList] = useState(null);
  const [confirm, setConfirm] = useState(null);   // id worklogu do potwierdzenia
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let live = true;
    dayWorklogs(jira, cfg, issueKey, date).then((r) => { if (live) { if (r.error) setErr(r.error); else setList(r.worklogs); } });
    return () => { live = false; };
  }, [issueKey, date]);
  const remove = async (w) => {
    setBusy(true);
    setErr(null);
    const r = await deleteWorklog(jira, issueKey, w.id);
    setBusy(false);
    setConfirm(null);
    if (r.error) { setErr(r.error); return; }
    setList((l) => l.filter((x) => x.id !== w.id));
    onChanged();
  };
  return (
    <Stack space="space.100">
      <Heading as="h4">{`Logged on ${date}`}</Heading>
      {err && <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage>}
      {!list && !err && <Spinner label="Loading worklogs" />}
      {list && !list.length && <Text>Nothing logged on this day.</Text>}
      {(list || []).map((w) => (
        <Box key={w.id} xcss={WORKLOG}>
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text weight="bold">{w.time}</Text>
              <Text>{`from ${hhmm(w.started)}`}</Text>
              {w.accountId !== me && <Lozenge>{w.author || 'Someone else'}</Lozenge>}
              {w.values.map((v) => <Lozenge key={v} appearance="new">{v}</Lozenge>)}
            </Inline>
            {w.comment && <Text>{w.comment}</Text>}
            {w.accountId === me && (confirm === w.id
              ? (
                <Inline space="space.100" alignBlock="center">
                  <Text>Delete this worklog?</Text>
                  <Button appearance="danger" spacing="compact" isDisabled={busy} onClick={() => remove(w)}>Delete</Button>
                  <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>
                </Inline>
              )
              : <Inline><Button spacing="compact" isDisabled={busy} onClick={() => setConfirm(w.id)}>Delete...</Button></Inline>)}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
};

const useGridFrame = (payload, cfg, onLog) => {
  useEffect(() => {
    if (!payload) return undefined;
    const send = () => events.emit('work-attributes-grid:data', payload);
    const sub = events.on('work-attributes-grid:ready', send);
    // "Download worklogs" w Frame: worklogi okresu (jak eksport) -> z powrotem do Frame, ktory filtruje osoby i zapisuje plik
    const ex = events.on('work-attributes-grid:export', async ({ from, to } = {}) => {
      const r = await loadExport(jira, cfg, { from, to, accountIds: payload.selected });
      events.emit('work-attributes-grid:rows', r.error ? { error: r.error } : { rows: r.rows, fields: r.fields, epicColumns: r.epicColumns });
    });
    const lg = events.on('work-attributes-grid:log', ({ issueKey, date } = {}) => issueKey && onLog({ issueKey, date }));
    send();
    return () => { [sub, ex, lg].forEach((p) => p.then((s) => s.unsubscribe())); };
  }, [payload, cfg]);
};

/** Zakladka Timesheet strony Worklogs (jedna jira:globalPage na aplikacje - Forge). */
export const Timesheet = () => {
  const months = useMemo(monthOptions, []);
  const [month, setMonth] = useState(months[0]);
  const [span, setSpan] = useState(SPAN[0]);
  const context = useProductContext();
  const [people, setPeople] = useState(null);   // accountId[]; null do czasu poznania biezacego uzytkownika
  useEffect(() => {
    if (people === null && context) setPeople(context.accountId ? [context.accountId] : []);
  }, [context]);
  const peopleKey = (people || []).join(',');
  const [grouping, setGrouping] = useState(DEFAULT_LEVELS);
  const [cfg, setCfg] = useState(null);   // konfiguracja pol (raz, z serwera)
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [logging, setLogging] = useState(null);   // { issueKey, date } - okno Log work
  const [reload, setReload] = useState(0);
  const reloaded = useRef(0);   // odswiezenie po Log work - bez spinnera, siatka (i zwiniete wiersze) zostaje

  useEffect(() => {
    invoke('getReportConfig')
      .then((r) => (r.error ? setError(r.error) : setCfg(r.config)))
      .catch((e) => setError(String(e?.message || e)));
  }, []);

  useEffect(() => {
    if (people === null || !cfg) return undefined;
    let live = true;
    const quiet = reload !== reloaded.current;
    reloaded.current = reload;
    if (!quiet) setBusy(true);
    setError(null);
    loadTimesheet(jira, cfg, { month: month.value, months: span.value, accountIds: people })
      .then((r) => {
        if (!live) return;
        setBusy(false);
        if (r.error) { setError(r.error); setData(null); } else setData(r);
      });
    return () => { live = false; };
  }, [month, span, peopleKey, cfg, reload]);

  const shown = useMemo(() => {
    if (!data) return null;
    const selected = people || [];
    const g = groupTimesheet(data, grouping.map((o) => o.value), selected);
    return {
      from: data.from, to: data.to, days: data.days, ...g, levelLabels: g.levels.map(levelLabel),
      today: new Date().toISOString().slice(0, 10), selected, me: context?.accountId || '',
      // FRG-44: kolumny pol Jira list z epika w arkuszu Timesheet
      epicColumns: cfg ? linkedFields(cfg).map((l) => ({ id: l.id, label: `${l.label} (epic)` })) : [],
    };
  }, [data, peopleKey, grouping, context?.accountId, cfg]);
  useGridFrame(shown, cfg, setLogging);

  return (
    <Stack space="space.200">
      <Text>Hours logged by day, with rows grouped the way you choose. Shows the worklogs you can see in Jira.</Text>
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Stack space="space.050"><Label labelFor="month">From month</Label>
          <Select inputId="month" options={months} value={month} onChange={(o) => o && setMonth(o)} /></Stack>
        <Stack space="space.050"><Label labelFor="span">Show</Label>
          <Select inputId="span" options={SPAN} value={span} onChange={(o) => o && setSpan(o)} /></Stack>
        {people !== null && (
          <Box xcss={PEOPLE}>
            <UserPicker name="people" label="People" isMulti defaultValue={people} placeholder="Everyone (slower)"
              onChange={(v) => setPeople((Array.isArray(v) ? v : v ? [v] : []).map((u) => u.id).filter(Boolean))} />
          </Box>
        )}
        <Stack space="space.050"><Label labelFor="grouping">Group rows by (in this order)</Label>
          <Select inputId="grouping" isMulti options={LEVEL_OPTIONS} value={grouping}
            onChange={(v) => setGrouping(v && v.length ? v : DEFAULT_LEVELS)} /></Stack>
      </Inline>
      {(busy || (!cfg && !error)) && <Spinner label="Loading worklogs" />}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {shown && !busy && (
        <Stack space="space.100">
          <Text>{`${shown.people} ${shown.people === 1 ? 'person' : 'people'}, ${hours(shown.total)} h from ${data.from} to ${data.to}`}</Text>
          {shown.nodes.length
            ? <Box xcss={FULL_WIDTH}><Frame resource="grid" /></Box>
            : <SectionMessage appearance="information"><Text>No worklogs in this period.</Text></SectionMessage>}
        </Stack>
      )}
      <ModalTransition>
        {logging && (
          <Modal onClose={() => setLogging(null)}>
            <ModalHeader><ModalTitle>{`${logging.issueKey} - ${logging.date}`}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.300">
              <DayWork issueKey={logging.issueKey} date={logging.date} me={context?.accountId || ''} cfg={cfg}
                onChanged={() => setTimeout(() => setReload((n) => n + 1), INDEX_LAG_MS)} />
              <Heading as="h4">Log work</Heading>
              <LogWorkForm issueKey={logging.issueKey} initialDate={logging.date} initialTime="09:00"
                onDone={() => { setLogging(null); setTimeout(() => setReload((n) => n + 1), INDEX_LAG_MS); }} onCancel={() => setLogging(null)} />
              </Stack>
            </ModalBody>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};
