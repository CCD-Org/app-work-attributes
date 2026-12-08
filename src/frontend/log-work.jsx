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
  const [attribute, setAttribute] = useState(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { invoke('getLogForm').then(setForm).catch((e) => setError(String(e?.message || e))); }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await invoke('logWork', {
      timeSpent, date, time, tzOffset: new Date().getTimezoneOffset(), attributeId: attribute?.value || '', comment,
    }).catch((e) => ({ error: String(e?.message || e) }));
    setSaving(false);
    if (r.error) setError(r.error);
    else view.close();
  };

  if (!form) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner label="Loading" />;
  if (form.error) return <SectionMessage appearance="error"><Text>{form.error}</Text></SectionMessage>;
  const options = form.options.map((o) => ({ label: o.label, value: o.id }));

  return (
    <Stack space="space.150">
      {form.required && !options.length && (
        <SectionMessage appearance="warning"><Text>No work attributes are configured yet - ask a Jira administrator (Apps - Work attributes).</Text></SectionMessage>
      )}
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
      <Stack space="space.050">
        <Label labelFor="attribute">Work attribute{form.required && <RequiredAsterisk />}</Label>
        <Select inputId="attribute" options={options} value={attribute} onChange={(v) => setAttribute(v)}
          isClearable={!form.required} placeholder="Choose..." />
      </Stack>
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
