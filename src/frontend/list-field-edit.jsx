import React, { useEffect, useState } from 'react';
import ForgeReconciler, { SectionMessage, Select, Spinner, Text, useProductContext } from '@forge/react';
import { CustomFieldEdit } from '@forge/react/jira';
import { invoke, view } from '@forge/bridge';

// Edycja pola Jira listy (FRG-44): opcje = aktywne opcje listy z ustawien Work attributes; wartosc { id, label }.
const App = () => {
  const context = useProductContext();
  const ext = context?.extension;
  const [list, setList] = useState(null);
  const [value, setValue] = useState(undefined);

  useEffect(() => {
    if (!ext) return;
    invoke('getListOptions', { fieldId: ext.fieldId }).then(setList).catch((e) => setList({ error: String(e?.message || e) }));
  }, [ext?.fieldId]);

  if (!ext || !list) return <Spinner label="Loading" />;
  if (list.error) return <SectionMessage appearance="error"><Text>{list.error}</Text></SectionMessage>;
  const current = ext.fieldValue?.id ? { label: ext.fieldValue.label, value: ext.fieldValue.id } : null;
  const options = list.options.map((o) => ({ label: o.label, value: o.id }));
  // wybrana opcja wylaczona w ustawieniach - zostaje widoczna, zeby zapis nie kasowal jej po cichu
  if (current && !options.some((o) => o.value === current.value)) options.unshift(current);
  const chosen = value === undefined ? current : value;
  return (
    <CustomFieldEdit onSubmit={() => view.submit(chosen ? { id: chosen.value, label: chosen.label } : null)}>
      <Select inputId="list-field" options={options} value={chosen} isClearable autoFocus placeholder="Choose..."
        onChange={(o) => setValue(o || null)} />
    </CustomFieldEdit>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
