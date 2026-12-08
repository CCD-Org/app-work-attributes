import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, DynamicTable, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield, Toggle, Label,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [cfg, setCfg] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [label, setLabel] = useState('');
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    invoke('getConfig').then((r) => (r.error ? setMsg({ type: 'error', text: r.error }) : (setCfg(r.config), setAdmin(r.admin))));
  }, []);

  const save = async (next) => {
    const r = await invoke('saveConfig', { config: next });
    if (r.error) setMsg({ type: 'error', text: r.error });
    else { setCfg(r.config); setMsg({ type: 'success', text: 'Saved' }); }
  };
  const update = (id, patch) => save({ ...cfg, options: cfg.options.map((o) => (o.id === id ? { ...o, ...patch } : o)) });

  if (!cfg) return msg ? <SectionMessage appearance="error"><Text>{msg.text}</Text></SectionMessage> : <Spinner label="Loading" />;
  const head = { cells: ['Option', 'Id', 'Status', ''].map((c, i) => ({ key: String(i), content: c })) };
  const rows = cfg.options.map((o) => ({
    key: o.id,
    cells: [
      { key: '0', content: admin ? <Textfield defaultValue={o.label} isCompact
        onBlur={(e) => e.target.value.trim() !== o.label && update(o.id, { label: e.target.value })} /> : o.label },
      { key: '1', content: o.id },
      { key: '2', content: <Lozenge appearance={o.active ? 'success' : 'default'}>{o.active ? 'Active' : 'Inactive'}</Lozenge> },
      { key: '3', content: admin && <Button onClick={() => update(o.id, { active: !o.active })}>{o.active ? 'Deactivate' : 'Activate'}</Button> },
    ],
  }));

  return (
    <Stack space="space.200">
      <Heading as="h2">Work attributes</Heading>
      <Text>Options people choose from when logging work (Log work (with category)). They apply to the whole Jira site. Options are deactivated rather than deleted, so existing worklogs and exports keep their label; renaming changes the label in exports too.</Text>
      {!admin && <SectionMessage appearance="warning"><Text>Read only - only Jira administrators can change options.</Text></SectionMessage>}
      {msg && <SectionMessage appearance={msg.type}><Text>{msg.text}</Text></SectionMessage>}
      <Toggle id="required" isChecked={cfg.required} isDisabled={!admin} onChange={() => save({ ...cfg, required: !cfg.required })} />
      <Label labelFor="required">Attribute required when logging work</Label>
      <DynamicTable head={head} rows={rows} emptyView="No options yet" />
      {admin && (
        <Inline space="space.100" alignBlock="center">
          <Textfield placeholder="New option, e.g. Development" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button appearance="primary" isDisabled={!label.trim()}
            onClick={() => { save({ ...cfg, options: [...cfg.options, { label }] }); setLabel(''); }}>Add</Button>
        </Inline>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
