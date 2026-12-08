import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, CodeBlock, DatePicker, DynamicTable, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Tab, TabList,
  TabPanel, Tabs, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const iso = (d) => d.toISOString().slice(0, 10);
const firstOfMonth = () => { const d = new Date(); return iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1))); };
const hours = (s) => (s / 3600).toFixed(2);

const App = () => {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(iso(new Date()));
  const [project, setProject] = useState('');
  const [attribute, setAttribute] = useState(null);
  const [options, setOptions] = useState([]);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { invoke('getConfig').then((r) => setOptions(r.config?.options || [])); }, []);

  const run = async () => {
    setBusy(true);
    setError(null);
    const r = await invoke('exportWorklogs', { from, to, project: project.trim().toUpperCase(), attributeId: attribute?.value || '' })
      .catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    if (r.error) setError(r.error);
    else setData(r);
  };

  const attrOptions = [{ label: '(none)', value: 'none' }, ...options.map((o) => ({ label: o.active ? o.label : `${o.label} (inactive)`, value: o.id }))];
  const head = { cells: ['Issue', 'Started', 'Author', 'Hours', 'Attribute', 'Comment'].map((c) => ({ key: c, content: c })) };
  const rows = (data?.rows || []).map((r, i) => ({
    key: String(i),
    cells: [
      { key: 'Issue', content: r.issue }, { key: 'Started', content: String(r.started).slice(0, 16).replace('T', ' ') },
      { key: 'Author', content: r.author }, { key: 'Hours', content: hours(r.seconds) },
      { key: 'Attribute', content: r.attribute }, { key: 'Comment', content: r.comment },
    ],
  }));

  return (
    <Stack space="space.200">
      <Heading as="h2">Worklog export</Heading>
      <Text>Worklogs with their work attribute. Filter, then copy the CSV (Excel: Data - From Text/CSV) or review the table.</Text>
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Stack space="space.050"><Label labelFor="from">From</Label><DatePicker id="from" value={from} onChange={setFrom} /></Stack>
        <Stack space="space.050"><Label labelFor="to">To</Label><DatePicker id="to" value={to} onChange={setTo} /></Stack>
        <Stack space="space.050"><Label labelFor="project">Project key (optional)</Label>
          <Textfield id="project" placeholder="e.g. CCD" value={project} onChange={(e) => setProject(e.target.value)} /></Stack>
        <Stack space="space.050"><Label labelFor="attr">Attribute (optional)</Label>
          <Select inputId="attr" options={attrOptions} value={attribute} onChange={setAttribute} isClearable placeholder="All" /></Stack>
        <Button appearance="primary" onClick={run} isDisabled={busy}>Export</Button>
      </Inline>
      {busy && <Spinner label="Collecting worklogs" />}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {data && (
        <Stack space="space.150">
          {data.truncated && <SectionMessage appearance="warning"><Text>Limited to the first 200 issues - narrow the filter.</Text></SectionMessage>}
          <Text>{`${data.rows.length} worklogs, ${hours(data.rows.reduce((s, r) => s + r.seconds, 0))} h: `
            + data.totals.map((t) => `${t.attribute} ${hours(t.seconds)} h`).join(', ')}</Text>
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

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
