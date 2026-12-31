import React from 'react';
import ForgeReconciler from '@forge/react';
import { view } from '@forge/bridge';
import { LogWorkForm } from './log-work-form';

// Akcja zgloszenia Log work (with category); formularz wspolny z Timesheet (FRG-43).
const App = () => <LogWorkForm onDone={() => view.close()} onCancel={() => view.close()} />;

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
