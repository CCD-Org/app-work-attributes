import React, { useEffect, useState } from 'react';
import {
  Button, ButtonGroup, DatePicker, Label, RequiredAsterisk, SectionMessage, Select, Spinner, Stack, Text, TextArea, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Formularz Log work (with category): akcja zgloszenia (log-work.jsx) i Timesheet (FRG-43, issueKey z siatki).
export const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const nowTime = () => new Date().toTimeString().slice(0, 5);

export const LogWorkForm = ({ issueKey, initialDate, initialTime, onDone, onCancel }) => {
  const [form, setForm] = useState(null);
  const [timeSpent, setTimeSpent] = useState('');
  const [date, setDate] = useState(initialDate || today());
  const [time, setTime] = useState(initialTime || nowTime());
  const [values, setValues] = useState({});
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    invoke('getLogForm', issueKey ? { issueKey } : {}).then((f) => {
      // FRG-44: wartosci z epika (pole Jira listy) jako domyslne - do zmiany przez uzytkownika
      const start = {};
      for (const fl of f?.fields || []) {
        const o = fl.options.find((x) => x.id === f.defaults?.[fl.id]);
        if (o) start[fl.id] = { label: o.label, value: o.id };
      }
      setValues(start);
      setForm(f);
    }).catch((e) => setError(String(e?.message || e)));
  }, [issueKey]);

  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await invoke('logWork', {
      issueKey, timeSpent, date, time, tzOffset: new Date().getTimezoneOffset(), comment,
      values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v?.value || ''])),
    }).catch((e) => ({ error: String(e?.message || e) }));
    setSaving(false);
    if (r.error) setError(r.error);
    else onDone(r);
  };

  if (!form) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner label="Loading" />;
  if (form.error) return <SectionMessage appearance="error"><Text>{form.error}</Text></SectionMessage>;
  if (form.unavailable) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="information" title="Not available on this issue">
          <Text>Your Jira administrator has limited where work can be logged with categories, and this issue is not included.</Text>
        </SectionMessage>
        <ButtonGroup label="Actions"><Button onClick={onCancel}>Close</Button></ButtonGroup>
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
        <Button appearance="subtle" onClick={onCancel}>Cancel</Button>
      </ButtonGroup>
    </Stack>
  );
};
