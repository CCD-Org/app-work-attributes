import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, DynamicTable, Heading, Inline, Label, Lozenge, SectionMessage, Select, Spinner, Stack, Text,
  TextArea, Textfield, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const CARD = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'border.radius' });
const NEW_CARD = xcss({ backgroundColor: 'elevation.surface.sunken', borderRadius: 'border.radius' });
const RULE = xcss({ backgroundColor: 'elevation.surface.sunken', borderRadius: 'border.radius', width: '100%' });
const STATE_OPTIONS = [{ label: 'Optional', value: 'optional' }, { label: 'Required', value: 'required' }];
const EMPTY_FIELD = { label: '', active: true, options: [], rules: [] };

const Options = ({ field, admin, onChange }) => {
  const [label, setLabel] = useState('');
  const set = (i, patch) => onChange({ ...field, options: field.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const head = { cells: ['Option', 'Status', ''].map((c, i) => ({ key: String(i), content: c })) };
  const rows = field.options.map((o, i) => ({
    key: o.id || `new-${i}`,
    cells: [
      { key: '0', content: admin ? <Textfield isCompact value={o.label} onChange={(e) => set(i, { label: e.target.value })} /> : o.label },
      { key: '1', content: <Lozenge appearance={o.active !== false ? 'success' : 'default'}>{o.active !== false ? 'Active' : 'Inactive'}</Lozenge> },
      {
        key: '2',
        content: admin && (o.id
          ? <Button spacing="compact" onClick={() => set(i, { active: o.active === false })}>{o.active !== false ? 'Deactivate' : 'Activate'}</Button>
          : <Button spacing="compact" appearance="subtle" onClick={() => onChange({ ...field, options: field.options.filter((_, j) => j !== i) })}>Remove</Button>),
      },
    ],
  }));
  return (
    <Stack space="space.100">
      <Heading as="h5">Options</Heading>
      <DynamicTable head={head} rows={rows} emptyView="No options yet" />
      {admin && (
        <Inline space="space.100" alignBlock="center">
          <Textfield isCompact placeholder="New option" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button isDisabled={!label.trim()} onClick={() => { onChange({ ...field, options: [...field.options, { label: label.trim(), active: true }] }); setLabel(''); }}>Add option</Button>
        </Inline>
      )}
    </Stack>
  );
};

const Rules = ({ field, admin, onChange, idPrefix }) => {
  const set = (i, patch) => onChange({ ...field, rules: field.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <Stack space="space.100">
      <Heading as="h5">Where the field appears (JQL rules)</Heading>
      <Text>The field is shown on issues matching any rule; Required wins over Optional. Empty JQL = all issues. No rule = field not shown.</Text>
      {field.rules.map((r, i) => (
        <Box key={r.id || `new-${i}`} padding="space.100" xcss={RULE}>
          {/* JQL na cala szerokosc karty (Stack rozciaga dzieci), stan i usuniecie w wierszu pod spodem */}
          <Stack space="space.075">
            <Label labelFor={`${idPrefix}-jql-${i}`}>{`Rule ${i + 1} - JQL`}</Label>
            <TextArea id={`${idPrefix}-jql-${i}`} isReadOnly={!admin} value={r.jql} minimumRows={3} resize="vertical" isMonospaced
              placeholder='e.g. project = VS AND key in (VS-2, VS-3, VS-4)' onChange={(e) => set(i, { jql: e.target.value })} />
            <Inline space="space.100" alignBlock="center">
              <Label labelFor={`${idPrefix}-st-${i}`}>Field is</Label>
              <Select inputId={`${idPrefix}-st-${i}`} isDisabled={!admin} options={STATE_OPTIONS} spacing="compact"
                value={STATE_OPTIONS.find((o) => o.value === r.state)} onChange={(o) => set(i, { state: o.value })} />
              {admin && <Button appearance="subtle" onClick={() => onChange({ ...field, rules: field.rules.filter((_, j) => j !== i) })}>Remove rule</Button>}
            </Inline>
          </Stack>
        </Box>
      ))}
      {admin && <Button onClick={() => onChange({ ...field, rules: [...field.rules, { jql: '', state: 'required' }] })}>Add rule</Button>}
    </Stack>
  );
};

const FieldCard = ({ field, admin, onChange }) => (
  <Box padding="space.200" xcss={CARD}>
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        {admin
          ? <Textfield isCompact value={field.label} onChange={(e) => onChange({ ...field, label: e.target.value })} />
          : <Heading as="h4">{field.label}</Heading>}
        <Lozenge appearance={field.active !== false ? 'success' : 'default'}>{field.active !== false ? 'Active field' : 'Inactive field'}</Lozenge>
        {admin && <Button spacing="compact" onClick={() => onChange({ ...field, active: field.active === false })}>{field.active !== false ? 'Deactivate field' : 'Activate field'}</Button>}
      </Inline>
      <Options field={field} admin={admin} onChange={onChange} />
      <Rules field={field} admin={admin} onChange={onChange} idPrefix={field.id} />
    </Stack>
  </Box>
);

const App = () => {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [jiraFields, setJiraFields] = useState([]);
  const [newField, setNewField] = useState(EMPTY_FIELD);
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

  const save = async (config, done) => {
    setBusy(true);
    const r = await invoke('saveConfig', { config }).catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    if (r.error) return setMsg({ type: 'error', text: r.error });
    setSaved(r.config); setDraft(r.config); setMsg({ type: 'success', text: 'Saved' });
    if (done) done();
    return null;
  };

  if (!draft) return msg ? <SectionMessage appearance="error"><Text>{msg.text}</Text></SectionMessage> : <Spinner label="Loading" />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const setField = (i, f) => setDraft({ ...draft, fields: draft.fields.map((x, j) => (j === i ? f : x)) });
  const productOptions = jiraFields.map((f) => ({ label: `${f.name} (${f.id})`, value: f.id }));

  return (
    <Stack space="space.400">
      <Stack space="space.100">
        <Heading as="h2">Work attributes</Heading>
        <Text>Fields people fill in when logging work (Log work (with category)), for the whole Jira site. Each field has its own options and JQL rules deciding where it appears and whether it is required. Fields and options are deactivated, never deleted, so existing worklogs and exports keep their labels.</Text>
        {!admin && <SectionMessage appearance="warning"><Text>Read only - only Jira administrators can change the configuration.</Text></SectionMessage>}
        {msg && <SectionMessage appearance={msg.type}><Text>{msg.text}</Text></SectionMessage>}
      </Stack>

      <Stack space="space.200">
        <Heading as="h3">Current fields</Heading>
        {!draft.fields.length && <Text>No fields yet - create the first one below.</Text>}
        {draft.fields.map((f, i) => <FieldCard key={f.id} field={f} admin={admin} onChange={(x) => setField(i, x)} />)}
        <Stack space="space.100">
          <Heading as="h4">Product (export)</Heading>
          <Text>Field on the epic exported as Product (e.g. Vercly Core / Go / ONE).</Text>
          <Select inputId="product" isDisabled={!admin} isClearable options={productOptions} placeholder="None"
            value={productOptions.find((o) => o.value === draft.productField) || (draft.productField ? { label: draft.productField, value: draft.productField } : null)}
            onChange={(o) => setDraft({ ...draft, productField: o?.value || '' })} />
        </Stack>
        {admin && (
          <ButtonGroup label="Save">
            <Button appearance="primary" isDisabled={!dirty || busy} onClick={() => save(draft)}>Save changes</Button>
            <Button isDisabled={!dirty || busy} onClick={() => { setDraft(saved); setMsg(null); }}>Discard changes</Button>
          </ButtonGroup>
        )}
      </Stack>

      {admin && (
        <Box padding="space.200" xcss={NEW_CARD}>
          <Stack space="space.200">
            <Heading as="h3">Add a new field</Heading>
            <Text>Name the field, add its options and rules, then create it. Unsaved changes to the current fields are saved together with it.</Text>
            <Stack space="space.050">
              <Label labelFor="new-field">Field name</Label>
              <Textfield id="new-field" placeholder="e.g. Firma" value={newField.label} onChange={(e) => setNewField({ ...newField, label: e.target.value })} />
            </Stack>
            <Options field={newField} admin onChange={setNewField} />
            <Rules field={newField} admin onChange={setNewField} idPrefix="new" />
            <ButtonGroup label="Create">
              <Button appearance="primary" isDisabled={!newField.label.trim() || busy}
                onClick={() => save({ ...draft, fields: [...draft.fields, newField] }, () => setNewField(EMPTY_FIELD))}>Create field</Button>
              <Button isDisabled={busy} onClick={() => setNewField(EMPTY_FIELD)}>Clear</Button>
            </ButtonGroup>
          </Stack>
        </Box>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
