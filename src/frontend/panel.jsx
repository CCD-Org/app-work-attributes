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

  const set = async (worklogId, fieldId) => {
    const r = await invoke('setValue', { worklogId, fieldId, valueId: picked[`${worklogId}:${fieldId}`]?.value });
    if (r.error) setError(r.error);
    else { setError(null); load(); }
  };

  if (error && !data) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Loading worklogs" />;
  const optionsOf = (fid) => (data.fields.find((f) => f.id === fid)?.options || []).map((o) => ({ label: o.label, value: o.id }));
  const head = { cells: [{ key: 's', content: 'Started' }, { key: 'a', content: 'Author' }, { key: 't', content: 'Time' },
    ...data.columns.map((c) => ({ key: c.id, content: c.label })), { key: 'c', content: 'Comment' }] };
  const rows = data.worklogs.map((w) => ({
    key: w.id,
    cells: [
      { key: 's', content: String(w.started).slice(0, 16).replace('T', ' ') },
      { key: 'a', content: w.author },
      { key: 't', content: w.time },
      ...data.columns.map((c) => {
        const v = w.values[c.id];
        const k = `${w.id}:${c.id}`;
        if (v) return { key: c.id, content: <Lozenge appearance="inprogress">{v.label}</Lozenge> };
        if (!c.editable) return { key: c.id, content: '-' };
        return {
          key: c.id,
          content: (
            <Inline space="space.050" alignBlock="center">
              <Select options={optionsOf(c.id)} value={picked[k] || null} placeholder="Set..." spacing="compact"
                onChange={(o) => setPicked({ ...picked, [k]: o })} />
              <Button isDisabled={!picked[k]} onClick={() => set(w.id, c.id)}>Save</Button>
            </Inline>
          ),
        };
      }),
      { key: 'c', content: w.comment || '' },
    ],
  }));
  return (
    <Stack space="space.100">
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {!data.columns.length && <Text>No work attribute fields apply to this issue.</Text>}
      <DynamicTable head={head} rows={rows} emptyView="No work logged on this issue" />
      <Text>{data.logWork === false ? 'Logging work is not available on this issue.' : 'Log new work: More actions (...) - Log work (with category).'}</Text>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
