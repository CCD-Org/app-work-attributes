import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, CodeBlock, DatePicker, DynamicTable, Frame, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Tab, TabList,
  Box, TabPanel, Tabs, Text, Textfield,
} from '@forge/react';
import { events, invoke } from '@forge/bridge';
import { Timesheet } from './timesheet-view';
import { FULL_WIDTH } from './layout';

// Przyciski kopiowania (FRG-19) sa w Frame (static/copy) - UI Kit nie ma dostepu do schowka. Dane: przy zmianie wyniku
// i gdy Frame zglosi gotowosc (laduje sie pozniej niz strona).
const useCopyFrame = (data) => {
  useEffect(() => {
    if (!data) return undefined;
    const send = () => events.emit('work-attributes-export:data', { csv: data.csv, tsv: data.tsv, rows: data.rows.length });
    const sub = events.on('work-attributes-export:ready', send);
    send();
    return () => { sub.then((s) => s.unsubscribe()); };
  }, [data]);
};

const iso = (d) => d.toISOString().slice(0, 10);
const firstOfMonth = () => { const d = new Date(); return iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1))); };
const hours = (s) => (s / 3600).toFixed(2);

const Export = () => {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(iso(new Date()));
  const [project, setProject] = useState('');
  const [field, setField] = useState(null);
  const [value, setValue] = useState(null);
  const [cfg, setCfg] = useState({ fields: [] });
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { invoke('getConfig').then((r) => r.config && setCfg(r.config)); }, []);
  useCopyFrame(data);

  const run = async () => {
    setBusy(true);
    setError(null);
    const r = await invoke('exportWorklogs', {
      from, to, project: project.trim().toUpperCase(), fieldId: field?.value || '', valueId: value?.value || '',
    }).catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    if (r.error) setError(r.error);
    else setData(r);
  };

  const fieldOptions = cfg.fields.map((f) => ({ label: f.active !== false ? f.label : `${f.label} (inactive)`, value: f.id }));
  const chosen = cfg.fields.find((f) => f.id === field?.value);
  const valueOptions = chosen ? [{ label: '(none)', value: 'none' },
    ...chosen.options.map((o) => ({ label: o.active !== false ? o.label : `${o.label} (inactive)`, value: o.id }))] : [];
  const cols = data ? ['Date', 'Person', 'Issue', 'Epic', 'Product', ...data.fields.map((f) => f.label), 'Hours'] : [];
  const head = { cells: cols.map((c) => ({ key: c, content: c })) };
  const rows = (data?.rows || []).map((r, i) => ({
    key: String(i),
    cells: [r.date, r.author, r.issue, r.epic, r.product, ...data.fields.map((f) => r.values[f.id] || ''), hours(r.seconds)]
      .map((c, j) => ({ key: cols[j], content: c })),
  }));

  return (
    <Stack space="space.200">
      <Text>Worklogs with their work attribute fields, issue (basket), epic and product. Filter, then copy: Copy for Excel pastes straight into cells, Copy CSV gives the CSV text (Excel: Data - From Text/CSV).</Text>
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Stack space="space.050"><Label labelFor="from">From</Label><DatePicker id="from" value={from} onChange={setFrom} /></Stack>
        <Stack space="space.050"><Label labelFor="to">To</Label><DatePicker id="to" value={to} onChange={setTo} /></Stack>
        <Stack space="space.050"><Label labelFor="project">Project key (optional)</Label>
          <Textfield id="project" placeholder="e.g. VS" value={project} onChange={(e) => setProject(e.target.value)} /></Stack>
        <Stack space="space.050"><Label labelFor="field">Field (optional)</Label>
          <Select inputId="field" options={fieldOptions} value={field} isClearable placeholder="Any"
            onChange={(o) => { setField(o); setValue(null); }} /></Stack>
        {chosen && (
          <Stack space="space.050"><Label labelFor="value">Value</Label>
            <Select inputId="value" options={valueOptions} value={value} isClearable placeholder="All" onChange={setValue} /></Stack>
        )}
        <Button appearance="primary" onClick={run} isDisabled={busy}>Export</Button>
      </Inline>
      {busy && <Spinner label="Collecting worklogs" />}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {data && (
        <Stack space="space.150">
          <Text>{`${data.rows.length} worklogs, ${hours(data.rows.reduce((s, r) => s + r.seconds, 0))} h`
            + (data.totalsBy ? ` - by ${data.totalsBy}: ${data.totals.map((t) => `${t.label} ${hours(t.seconds)} h`).join(', ')}` : '')}</Text>
          <Text>{`Scanned ${data.scanned} worklogs changed since the start of the range (incl. a 31-day margin for back-dated entries).`}</Text>
          {data.rows.length > 0 && <Box xcss={FULL_WIDTH}><Frame resource="copy" /></Box>}
          <Tabs id="out">
            <TabList><Tab>CSV</Tab><Tab>Table</Tab></TabList>
            <TabPanel><CodeBlock text={data.csv} language="text" /></TabPanel>
            <TabPanel><DynamicTable head={head} rows={rows} rowsPerPage={50} emptyView="No worklogs in this range" /></TabPanel>
          </Tabs>
        </Stack>
      )}
    </Stack>
  );
};

// Strona Worklogs: Timesheet (FRG-22, domyslna) i eksport CSV
const App = () => (
  <Stack space="space.200">
    <Heading as="h2">Worklogs</Heading>
    <Tabs id="worklogs">
      <TabList><Tab>Timesheet</Tab><Tab>Export</Tab></TabList>
      <TabPanel><Box xcss={FULL_WIDTH}><Timesheet /></Box></TabPanel>
      <TabPanel><Box xcss={FULL_WIDTH}><Export /></Box></TabPanel>
    </Tabs>
  </Stack>
);

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
