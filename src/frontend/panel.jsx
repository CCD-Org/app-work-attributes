import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, DynamicTable, Inline, Lozenge, SectionMessage, Select, Spinner, Stack, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState({});
  const [error, setError] = useState(null);

  const load = () => invoke('getIssueWorklogs').then((r) => (r.error ? setError(r.error) : setData(r)))
    .catch((e) => setError(String(e?.message || e)));
  useEffect(() => { load(); }, []);

  const set = async (id) => {
    const r = await invoke('setAttribute', { worklogId: id, attributeId: picked[id]?.value });
    if (r.error) setError(r.error);
    else { setError(null); load(); }
  };

  if (error && !data) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Loading worklogs" />;
  const options = data.options.map((o) => ({ label: o.label, value: o.id }));
  const head = { cells: ['Started', 'Author', 'Time', 'Attribute'].map((c) => ({ key: c, content: c })) };
  const rows = data.worklogs.map((w) => ({
    key: w.id,
    cells: [
      { key: 'Started', content: String(w.started).slice(0, 16).replace('T', ' ') },
      { key: 'Author', content: w.author },
      { key: 'Time', content: w.time },
      {
        key: 'Attribute',
        content: w.attribute.id ? <Lozenge appearance="inprogress">{w.attribute.label}</Lozenge> : (
          <Inline space="space.050" alignBlock="center">
            <Select options={options} value={picked[w.id] || null} placeholder="Set..." spacing="compact"
              onChange={(v) => setPicked({ ...picked, [w.id]: v })} />
            <Button isDisabled={!picked[w.id]} onClick={() => set(w.id)}>Save</Button>
          </Inline>
        ),
      },
    ],
  }));
  return (
    <Stack space="space.100">
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      <DynamicTable head={head} rows={rows} emptyView="No work logged on this issue" />
      <Text>Log new work with the attribute: More actions (...) - Log work (with category).</Text>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
