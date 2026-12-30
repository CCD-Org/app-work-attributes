import React, { useEffect, useMemo, useState } from 'react';
import { Box, Frame, Inline, Label, SectionMessage, Select, Spinner, Stack, Text, UserPicker, useProductContext, xcss } from '@forge/react';
import { events, invoke } from '@forge/bridge';
import { FULL_WIDTH } from './layout';
import { DEFAULT_GROUPING, LEVELS, groupTimesheet } from '../lib/timesheet';

// Timesheet (FRG-22): wybor miesiaca (domyslnie biezacy), 1-3 miesiace, filtr osob; siatka rysowana w Frame (static/grid).
// FRG-33: filtr osob domyslnie = biezacy uzytkownik, filtrowany na serwerze (szybsze pierwsze ladowanie); pusty = wszyscy.
// FRG-28: grupowanie wierszy - dowolna kombinacja poziomow, kolejnosc wyboru = zagniezdzenie; liczone tutaj, bez ponownego invoke.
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
const levelLabel = (id) => LEVEL_OPTIONS.find((o) => o.value === id)?.label || id;

const useGridFrame = (payload) => {
  useEffect(() => {
    if (!payload) return undefined;
    const send = () => events.emit('work-attributes-grid:data', payload);
    const sub = events.on('work-attributes-grid:ready', send);
    // "Download worklogs" w Frame: worklogi okresu (jak eksport) -> z powrotem do Frame, ktory filtruje osoby i zapisuje plik
    const ex = events.on('work-attributes-grid:export', async ({ from, to } = {}) => {
      const r = await invoke('exportWorklogs', { from, to, accountIds: payload.selected })
        .catch((e) => ({ error: String(e?.message || e) }));
      events.emit('work-attributes-grid:rows', r.error ? { error: r.error } : { rows: r.rows, fields: r.fields });
    });
    send();
    return () => { sub.then((s) => s.unsubscribe()); ex.then((s) => s.unsubscribe()); };
  }, [payload]);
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
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (people === null) return undefined;
    let live = true;
    setBusy(true);
    setError(null);
    invoke('getTimesheet', { month: month.value, months: span.value, accountIds: people })
      .catch((e) => ({ error: String(e?.message || e) }))
      .then((r) => {
        if (!live) return;
        setBusy(false);
        if (r.error) { setError(r.error); setData(null); } else setData(r);
      });
    return () => { live = false; };
  }, [month, span, peopleKey]);

  const shown = useMemo(() => {
    if (!data) return null;
    const selected = people || [];
    const g = groupTimesheet(data, grouping.map((o) => o.value), selected);
    return {
      from: data.from, to: data.to, days: data.days, ...g, levelLabels: g.levels.map(levelLabel),
      today: new Date().toISOString().slice(0, 10), selected,
    };
  }, [data, peopleKey, grouping]);
  useGridFrame(shown);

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
      {busy && <Spinner label="Loading worklogs" />}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {shown && !busy && (
        <Stack space="space.100">
          <Text>{`${shown.people} ${shown.people === 1 ? 'person' : 'people'}, ${hours(shown.total)} h from ${data.from} to ${data.to}`}</Text>
          {shown.nodes.length
            ? <Box xcss={FULL_WIDTH}><Frame resource="grid" /></Box>
            : <SectionMessage appearance="information"><Text>No worklogs in this period.</Text></SectionMessage>}
        </Stack>
      )}
    </Stack>
  );
};
