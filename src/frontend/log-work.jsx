import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, ButtonGroup, DatePicker, Label, RequiredAsterisk, SectionMessage, Select, Spinner, Stack, Text, TextArea, Textfield,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const nowTime = () => new Date().toTimeString().slice(0, 5);

const App = () => {
  const [form, setForm] = useState(null);
  const [timeSpent, setTimeSpent] = useState('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState(nowTime());
  const [values, setValues] = useState({});
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { invoke('getLogForm').then(setForm).catch((e) => setError(String(e?.message || e))); }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await invoke('logWork', {
      timeSpent, date, time, tzOffset: new Date().getTimezoneOffset(), comment,
      values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v?.value || ''])),
    }).catch((e) => ({ error: String(e?.message || e) }));
    setSaving(false);
    if (r.error) setError(r.error);
    else view.close();
  };

  if (!form) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner label="Loading" />;
  if (form.error) return <SectionMessage appearance="error"><Text>{form.error}</Text></SectionMessage>;
  if (form.unavailable) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="information" title="Not available on this issue">
          <Text>Your Jira administrator has limited where work can be logged with categories, and this issue is not included.</Text>
        </SectionMessage>
        <ButtonGroup label="Actions"><Button onClick={() => view.close()}>Close</Button></ButtonGroup>
      </Stack>
    );
  }

  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Label labelFor="time-spent">Time spent<RequiredAsterisk /></Label>
        <Textfield id="time-spent" placeholder="e.g. 1h 30m" value={timeSpent} onChange={(e) => setTimeSpent(e.target.value)} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="started-date">Date started<RequiredAsterisk /></Label>
        <DatePicker id="started-date" value={date} onChange={(v) => setDate(v)} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="started-time">Time started (HH:MM)<RequiredAsterisk /></Label>
        <Textfield id="started-time" value={time} onChange={(e) => setTime(e.target.value)} />
      </Stack>
      {form.fields.map((f) => (
        <Stack space="space.050" key={f.id}>
          <Label labelFor={`field-${f.id}`}>{f.label}{f.state === 'required' && <RequiredAsterisk />}</Label>
          <Select inputId={`field-${f.id}`} options={f.options.map((o) => ({ label: o.label, value: o.id }))}
            value={values[f.id] || null} onChange={(v) => setValues({ ...values, [f.id]: v })}
            isClearable={f.state !== 'required'} placeholder="Choose..." />
        </Stack>
      ))}
      <Stack space="space.050">
        <Label labelFor="comment">Work description</Label>
        <TextArea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} />
      </Stack>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      <ButtonGroup label="Actions">
        <Button appearance="primary" onClick={save} isDisabled={saving}>Save</Button>
        <Button appearance="subtle" onClick={() => view.close()}>Cancel</Button>
      </ButtonGroup>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
