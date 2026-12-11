import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, DynamicTable, Heading, Inline, Label, Lozenge, SectionMessage, Select, Spinner, Stack, Text,
  TextArea, Textfield, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const CARD = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'border.radius' });

const STATE_OPTIONS = [
  { label: 'Hidden', value: 'hidden' }, { label: 'Optional', value: 'optional' }, { label: 'Required', value: 'required' },
];

const Field = ({ field, admin, onChange }) => {
  const [label, setLabel] = useState('');
  const setOption = (i, patch) => onChange({ ...field, options: field.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const head = { cells: ['Option', 'Status', ''].map((c, i) => ({ key: String(i), content: c })) };
  const rows = field.options.map((o, i) => ({
    key: o.id || `new-${i}`,
    cells: [
      { key: '0', content: admin ? <Textfield isCompact value={o.label} onChange={(e) => setOption(i, { label: e.target.value })} /> : o.label },
      { key: '1', content: <Lozenge appearance={o.active !== false ? 'success' : 'default'}>{o.active !== false ? 'Active' : 'Inactive'}</Lozenge> },
      { key: '2', content: admin && <Button spacing="compact" onClick={() => setOption(i, { active: o.active === false })}>{o.active !== false ? 'Deactivate' : 'Activate'}</Button> },
    ],
  }));
  return (
    <Box padding="space.150" xcss={CARD}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          {admin ? <Textfield isCompact value={field.label} onChange={(e) => onChange({ ...field, label: e.target.value })} /> : <Heading as="h4">{field.label}</Heading>}
          <Lozenge appearance={field.active !== false ? 'success' : 'default'}>{field.active !== false ? 'Active field' : 'Inactive field'}</Lozenge>
          {admin && <Button spacing="compact" onClick={() => onChange({ ...field, active: field.active === false })}>{field.active !== false ? 'Deactivate field' : 'Activate field'}</Button>}
        </Inline>
        <DynamicTable head={head} rows={rows} emptyView="No options yet" />
        {admin && (
          <Inline space="space.100" alignBlock="center">
            <Textfield isCompact placeholder="New option" value={label} onChange={(e) => setLabel(e.target.value)} />
            <Button isDisabled={!label.trim()} onClick={() => { onChange({ ...field, options: [...field.options, { label: label.trim(), active: true }] }); setLabel(''); }}>Add option</Button>
          </Inline>
        )}
      </Stack>
    </Box>
  );
};

const App = () => {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [jiraFields, setJiraFields] = useState([]);
  const [newField, setNewField] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    invoke('getConfig').then((r) => {
      if (r.error) return setMsg({ type: 'error', text: r.error });
      setSaved(r.config); setDraft(r.config); setAdmin(r.admin);
      if (r.admin) invoke('getJiraFields').then((f) => setJiraFields(f.fields || []));
      return null;
    });
  }, []);

  const save = async () => {
    setBusy(true);
    const r = await invoke('saveConfig', { config: draft }).catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    if (r.error) setMsg({ type: 'error', text: r.error });
    else { setSaved(r.config); setDraft(r.config); setMsg({ type: 'success', text: 'Saved' }); }
  };

  if (!draft) return msg ? <SectionMessage appearance="error"><Text>{msg.text}</Text></SectionMessage> : <Spinner label="Loading" />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const fields = draft.fields;
  const setField = (i, f) => setDraft({ ...draft, fields: fields.map((x, j) => (j === i ? f : x)) });
  const setRule = (i, patch) => setDraft({ ...draft, rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const productOptions = jiraFields.map((f) => ({ label: `${f.name} (${f.id})`, value: f.id }));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading as="h2">Work attributes</Heading>
        <Text>Fields people fill in when logging work (Log work (with category)), for the whole Jira site. Rules decide where each field appears and whether it is required. Options and fields are deactivated, never deleted, so existing worklogs and exports keep their labels.</Text>
        {!admin && <SectionMessage appearance="warning"><Text>Read only - only Jira administrators can change the configuration.</Text></SectionMessage>}
        {msg && <SectionMessage appearance={msg.type}><Text>{msg.text}</Text></SectionMessage>}
      </Stack>

      <Stack space="space.150">
        <Heading as="h3">Fields</Heading>
        {fields.map((f, i) => <Field key={f.id || `new-${i}`} field={f} admin={admin} onChange={(x) => setField(i, x)} />)}
        {admin && (
          <Inline space="space.100" alignBlock="center">
            <Textfield placeholder="New field, e.g. Firma" value={newField} onChange={(e) => setNewField(e.target.value)} />
            <Button isDisabled={!newField.trim()} onClick={() => { setDraft({ ...draft, fields: [...fields, { label: newField.trim(), active: true, options: [] }] }); setNewField(''); }}>Add field</Button>
          </Inline>
        )}
      </Stack>

      <Stack space="space.150">
        <Heading as="h3">Rules (JQL)</Heading>
        <Text>A field is shown on an issue when at least one matching rule sets it to Optional or Required; Required wins. Empty JQL = all issues. Example: project = VS AND issuetype = Task AND summary ~ "OPIEKA".</Text>
        {draft.rules.map((r, i) => (
          <Box key={r.id || `new-${i}`} padding="space.150" xcss={CARD}>
            <Stack space="space.100">
              <Label labelFor={`jql-${i}`}>{`Rule ${i + 1} - JQL`}</Label>
              <TextArea id={`jql-${i}`} isReadOnly={!admin} value={r.jql} placeholder="empty = all issues" onChange={(e) => setRule(i, { jql: e.target.value })} />
              <Inline space="space.200" shouldWrap>
                {fields.filter((f) => f.active !== false && f.id).map((f) => (
                  <Stack space="space.050" key={f.id}>
                    <Label labelFor={`st-${i}-${f.id}`}>{f.label}</Label>
                    <Select inputId={`st-${i}-${f.id}`} isDisabled={!admin} options={STATE_OPTIONS}
                      value={STATE_OPTIONS.find((o) => o.value === (r.states[f.id] || 'hidden'))}
                      onChange={(o) => setRule(i, { states: { ...r.states, [f.id]: o.value } })} />
                  </Stack>
                ))}
              </Inline>
              {admin && <Button spacing="compact" appearance="subtle" onClick={() => setDraft({ ...draft, rules: draft.rules.filter((_, j) => j !== i) })}>Remove rule</Button>}
            </Stack>
          </Box>
        ))}
        {admin && fields.some((f) => f.id) && <Button onClick={() => setDraft({ ...draft, rules: [...draft.rules, { jql: '', states: {} }] })}>Add rule</Button>}
        {admin && !fields.some((f) => f.id) && <Text>Save the fields first, then add rules for them.</Text>}
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">Product (export)</Heading>
        <Text>Field on the epic exported as Product (e.g. Vercly Core / Go / ONE).</Text>
        <Select inputId="product" isDisabled={!admin} isClearable options={productOptions} placeholder="None"
          value={productOptions.find((o) => o.value === draft.productField) || (draft.productField ? { label: draft.productField, value: draft.productField } : null)}
          onChange={(o) => setDraft({ ...draft, productField: o?.value || '' })} />
      </Stack>

      {admin && (
        <ButtonGroup label="Save">
          <Button appearance="primary" isDisabled={!dirty || busy} onClick={save}>Save configuration</Button>
          <Button isDisabled={!dirty || busy} onClick={() => { setDraft(saved); setMsg(null); }}>Discard changes</Button>
        </ButtonGroup>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
