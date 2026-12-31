import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, DynamicTable, Heading, Inline, Label, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, SectionMessage, Select, Spinner, Stack, Text, TextArea, Textfield, useProductContext, xcss,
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

// Trwale usuniecie pola (FRG-14): ostrzezenie + potwierdzenie wpisaniem nazwy; alternatywa = Deactivate field.
const DeleteFieldModal = ({ field, usedOptions, onClose, onDelete, busy }) => {
  const [typed, setTyped] = useState('');
  return (
    <Modal onClose={onClose}>
      <ModalHeader><ModalTitle appearance="danger">{`Delete field "${field.label}" and its history?`}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <SectionMessage appearance="error" title="This cannot be undone">
            <Stack space="space.100">
              <Text>{`Deleting removes the field, its ${field.options.length} options (${usedOptions} active) and its JQL rules, and erases its values from every worklog on this Jira site - for everyone, including past months.`}</Text>
              <Text>Worklog exports will no longer have this column, also for dates before today. The worklogs themselves (time, date, comment) and the other fields stay.</Text>
              <Text>To stop using the field but keep its history, close this and use Deactivate field instead.</Text>
            </Stack>
          </SectionMessage>
          <Stack space="space.050">
            <Label labelFor="confirm-delete">{`Type the field name (${field.label}) to confirm`}</Label>
            <Textfield id="confirm-delete" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Stack>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        <Button appearance="danger" isDisabled={typed.trim() !== field.label || busy} onClick={() => onDelete(typed.trim())}>Delete field and history</Button>
      </ModalFooter>
    </Modal>
  );
};

const JOB_STATUS = { running: ['inprogress', 'Removing values'], done: ['success', 'Done'], failed: ['removed', 'Failed'] };

const DeleteJobs = ({ jobs, onRefresh }) => (
  <Stack space="space.100">
    <Inline space="space.100" alignBlock="center">
      <Heading as="h4">Deleted fields</Heading>
      <Button spacing="compact" onClick={onRefresh}>Refresh</Button>
    </Inline>
    <DynamicTable
      head={{ cells: ['Field', 'Status', 'Worklogs scanned', 'Values removed', 'Failed', 'Deleted on'].map((c, i) => ({ key: String(i), content: c })) }}
      rows={jobs.map((j) => ({
        key: j.fieldId,
        cells: [
          j.label,
          <Lozenge appearance={(JOB_STATUS[j.status] || JOB_STATUS.failed)[0]}>{(JOB_STATUS[j.status] || JOB_STATUS.failed)[1]}</Lozenge>,
          j.scanned, j.cleaned, j.failed ? `${j.failed}${j.lastError ? ` - ${j.lastError}` : ''}` : 0,
          String(j.startedAt || '').slice(0, 16).replace('T', ' '),
        ].map((content, i) => ({ key: String(i), content: typeof content === 'number' ? String(content) : content })),
      }))}
    />
  </Stack>
);

// Gdzie dostepny jest Log work (with category) (FRG-16): reguly JQL bez stanu; brak regul = wszystkie zgloszenia
const LogWorkRules = ({ rules, admin, onChange }) => {
  const set = (i, patch) => onChange(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Box padding="space.200" xcss={CARD}>
      <Stack space="space.150">
        <Heading as="h4">Where Log work (with category) is available</Heading>
        <Text>No rules = available on all issues. With rules, it is available only on issues matching any rule; elsewhere the window shows a message and saving is refused.</Text>
        <Text>If this app is the time tracking provider, Jira's own Log work is hidden, so outside these rules nobody can log work from the issue.</Text>
        {rules.map((r, i) => (
          <Box key={r.id || `new-${i}`} padding="space.100" xcss={RULE}>
            <Stack space="space.075">
              <Label labelFor={`lw-jql-${i}`}>{`Rule ${i + 1} - JQL`}</Label>
              <TextArea id={`lw-jql-${i}`} isReadOnly={!admin} value={r.jql} minimumRows={2} resize="vertical" isMonospaced
                placeholder="e.g. project in (CCD, CCD2)" onChange={(e) => set(i, { jql: e.target.value })} />
              {admin && <Inline><Button appearance="subtle" onClick={() => onChange(rules.filter((_, j) => j !== i))}>Remove rule</Button></Inline>}
            </Stack>
          </Box>
        ))}
        {!rules.length && <Lozenge appearance="success">Available on all issues</Lozenge>}
        {admin && <Inline><Button onClick={() => onChange([...rules, { jql: '' }])}>Add rule</Button></Inline>}
      </Stack>
    </Box>
  );
};

// FRG-44: pole Jira listy - tworzone tutaj; ekrany i "wymagane" w Jira; wartosc na epiku = domyslna w Log work
const JiraField = ({ field, admin, existing, onCreate, busy }) => {
  const linked = field.jiraField;
  // existing === null: brak uprawnien do sprawdzenia (nie-administrator) - pole uznane za istniejace
  const alive = linked && (existing === null || existing[linked.id] !== undefined);
  return (
    <Stack space="space.100">
      <Heading as="h5">Jira field</Heading>
      {alive && (
        <Stack space="space.050">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="success">Created</Lozenge>
            <Text>{`${existing?.[linked.id] || linked.name} (${linked.id})`}</Text>
          </Inline>
          <Text>Its options are this list's options. Add it to screens (e.g. the Epic screens) and make it required in Jira's field configuration, like any field. When an issue's epic has it filled in, Log work (with category) starts with that value.</Text>
        </Stack>
      )}
      {linked && existing && !alive && (
        <SectionMessage appearance="warning"><Text>{`The Jira field ${linked.name} (${linked.id}) no longer exists in Jira. Create a new one if you still need it.`}</Text></SectionMessage>
      )}
      {!alive && (
        <Stack space="space.050">
          {!linked && <Text>Optional: a Jira field (e.g. on epics) with this list's options. When an issue's epic has it filled in, Log work starts with that value.</Text>}
          {admin && <Inline><Button isDisabled={busy || !existing} onClick={onCreate}>Create Jira field</Button></Inline>}
        </Stack>
      )}
    </Stack>
  );
};

const FieldCard = ({ field, admin, onChange, onDelete, existing, onCreateJira, busy }) => (
  <Box padding="space.200" xcss={CARD}>
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        {admin
          ? <Textfield isCompact value={field.label} onChange={(e) => onChange({ ...field, label: e.target.value })} />
          : <Heading as="h4">{field.label}</Heading>}
        <Lozenge appearance={field.active !== false ? 'success' : 'default'}>{field.active !== false ? 'Active field' : 'Inactive field'}</Lozenge>
        {admin && <Button spacing="compact" onClick={() => onChange({ ...field, active: field.active === false })}>{field.active !== false ? 'Deactivate field' : 'Activate field'}</Button>}
        {admin && onDelete && <Button spacing="compact" appearance="subtle" onClick={onDelete}>Delete field...</Button>}
      </Inline>
      <Options field={field} admin={admin} onChange={onChange} />
      <Rules field={field} admin={admin} onChange={onChange} idPrefix={field.id} />
      {onCreateJira && <JiraField field={field} admin={admin} existing={existing} onCreate={onCreateJira} busy={busy} />}
    </Stack>
  </Box>
);

const App = () => {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [existing, setExisting] = useState(null);   // pola Jira list, ktore istnieja: { id: nazwa }
  const context = useProductContext();
  const [newField, setNewField] = useState(EMPTY_FIELD);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [deleting, setDeleting] = useState(null);   // pole w oknie potwierdzenia

  useEffect(() => {
    invoke('getConfig').then((r) => {
      if (r.error) return setMsg({ type: 'error', text: r.error });
      setSaved(r.config); setDraft(r.config); setAdmin(r.admin); setJobs(r.jobs || []);
      invoke('getJiraFields').then((f) => (f.error ? setMsg({ type: 'error', text: f.error }) : setExisting(f.existing === undefined ? {} : f.existing)));
      return null;
    });
  }, []);

  const save = async (config, done) => {
    setBusy(true);
    const r = await invoke('saveConfig', { config }).catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    if (r.error) return setMsg({ type: 'error', text: r.error });
    setSaved(r.config); setDraft(r.config);
    setMsg(r.warnings?.length ? { type: 'warning', text: `Saved. ${r.warnings.join(' ')}` } : { type: 'success', text: 'Saved' });
    if (done) done();
    return null;
  };

  const refreshJobs = () => invoke('getDeleteJobs').then((r) => (r.error ? setMsg({ type: 'error', text: r.error }) : setJobs(r.jobs || [])));

  const deleteField = async (field, confirm) => {
    setBusy(true);
    const r = await invoke('deleteField', { fieldId: field.id, confirm }).catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    setDeleting(null);
    if (r.error) return setMsg({ type: 'error', text: r.error });
    setSaved(r.config); setDraft(r.config); setJobs(r.jobs || []);
    setMsg({ type: 'success', text: `Field ${field.label} deleted. Its values are being removed from worklogs in the background - see Deleted fields.` });
    return null;
  };

  const createJira = async (field) => {
    setBusy(true);
    const r = await invoke('createJiraField', { fieldId: field.id, localId: context?.localId })
      .catch((e) => ({ error: String(e?.message || e) }));
    setBusy(false);
    if (r.error) return setMsg({ type: 'error', text: r.error });
    setSaved(r.config); setDraft(r.config); setExisting(r.existing || {});
    setMsg({ type: 'success', text: `Jira field ${field.label} created. Add it to screens in Jira (e.g. Epic), and make it required in the field configuration if needed.` });
    return null;
  };

  if (!draft) return msg ? <SectionMessage appearance="error"><Text>{msg.text}</Text></SectionMessage> : <Spinner label="Loading" />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const setField = (i, f) => setDraft({ ...draft, fields: draft.fields.map((x, j) => (j === i ? f : x)) });

  return (
    <Stack space="space.400">
      <Stack space="space.100">
        <Heading as="h2">Work attributes</Heading>
        <Text>Fields people fill in when logging work (Log work (with category)), for the whole Jira site. Each field has its own options and JQL rules deciding where it appears and whether it is required. Fields and options are deactivated, never deleted, so existing worklogs and exports keep their labels.</Text>
        <SectionMessage appearance="information" title="Only Log work (with category)">
          <Text>To hide Jira's own Log work button and Work log tab, choose "Work attributes (Log work with category)" as the time tracking provider in Settings - System - Time tracking. It applies to the whole site; switch back to the Jira provider there to undo.</Text>
        </SectionMessage>
        {!admin && <SectionMessage appearance="warning"><Text>Read only - only Jira administrators can change the configuration.</Text></SectionMessage>}
        {msg && <SectionMessage appearance={msg.type}><Text>{msg.text}</Text></SectionMessage>}
      </Stack>

      <Stack space="space.200">
        <LogWorkRules rules={draft.logWorkRules || []} admin={admin} onChange={(logWorkRules) => setDraft({ ...draft, logWorkRules })} />
        <Heading as="h3">Current fields</Heading>
        {!draft.fields.length && <Text>No fields yet - create the first one below.</Text>}
        {draft.fields.map((f, i) => (
          <FieldCard key={f.id} field={f} admin={admin} onChange={(x) => setField(i, x)} existing={existing} busy={busy}
            onCreateJira={saved.fields.some((x) => x.id === f.id) ? () => (dirty
              ? setMsg({ type: 'warning', text: 'Save or discard your changes before creating a Jira field.' })
              : createJira(f)) : null}
            onDelete={saved.fields.some((x) => x.id === f.id) ? () => (dirty
              ? setMsg({ type: 'warning', text: 'Save or discard your changes before deleting a field.' })
              : setDeleting(f)) : null} />
        ))}
        <ModalTransition>
          {deleting && (
            <DeleteFieldModal field={deleting} usedOptions={deleting.options.filter((o) => o.active !== false).length} busy={busy}
              onClose={() => setDeleting(null)} onDelete={(confirm) => deleteField(deleting, confirm)} />
          )}
        </ModalTransition>
        {jobs.length > 0 && <DeleteJobs jobs={jobs} onRefresh={refreshJobs} />}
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
