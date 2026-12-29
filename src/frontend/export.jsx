import React from 'react';
import ForgeReconciler, { Box, Heading, Stack } from '@forge/react';
import { Timesheet } from './timesheet-view';
import { FULL_WIDTH } from './layout';

// Strona Apps > Timesheet (FRG-22): siatka + pobieranie .xlsx. Dawna zakladka Export (CSV) usunieta w FRG-23.
const App = () => (
  <Stack space="space.200">
    <Heading as="h2">Timesheet</Heading>
    <Box xcss={FULL_WIDTH}><Timesheet /></Box>
  </Stack>
);

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
