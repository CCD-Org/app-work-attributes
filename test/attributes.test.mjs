import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_KEY, PROPERTY_KEY, allRules, chunks, csvCell, csvColumns, epicOf, exportRows, fieldStates, fieldText, formatDuration, migrate,
  parseDuration, pickValues, sinceMs, slugId, startedAt, toCsv, totals, validateConfig, valuesOf, worklogRequest,
} from '../src/lib/attributes.js';

const CFG = {
  version: 3,
  fields: [
    { id: 'firma', label: 'Firma', active: true,
      options: [
        { id: 'enea', label: 'Enea', active: true }, { id: 'pko-bp', label: 'PKO BP', active: true },
        { id: 'do-przypisania', label: 'Do przypisania', active: true }, { id: 'old-co', label: 'Old Co', active: false }],
      rules: [
        { id: 'f-opieka', jql: 'project = VS AND summary ~ OPIEKA', state: 'required' },
        { id: 'f-tech', jql: 'project = TECH', state: 'optional' }] },
    { id: 'branza', label: 'Branża', active: true,
      options: [{ id: 'banki', label: 'banki', active: true }, { id: 'leasing', label: 'leasing', active: true }],
      rules: [{ id: 'b-sianie', jql: 'project = VS AND summary ~ SIANIE', state: 'required' }] },
  ],
  productField: 'customfield_10050',
};
const wl = (id, started, seconds, values, issueId = 10001, extra = {}) => ({
  id, issueId, started, timeSpentSeconds: seconds, author: { accountId: `acc-${id}`, displayName: 'Ann' },
  properties: values ? [{ key: PROPERTY_KEY, value: values }] : [], ...extra,
});

test('ids are stable slugs, unique, Polish letters folded', () => {
  assert.equal(slugId('Code review / QA'), 'code-review-qa');
  assert.equal(slugId('Spotkania zespołu'), 'spotkania-zespolu');
  assert.equal(slugId('Branża'), 'branza');
  assert.equal(slugId('Meetings', ['meetings']), 'meetings-2');
});

test('v1 config migrates to one field with an all-issues rule', () => {
  const m = migrate({ required: true, options: [{ id: 'dev', label: 'Development', active: true }] });
  assert.equal(m.version, 3);
  assert.deepEqual(m.fields.map((f) => [f.id, f.label, f.rules]), [['attribute', 'Work attribute', [{ id: 'all', jql: '', state: 'required' }]]]);
  assert.deepEqual(migrate(null), { version: 3, fields: [], productField: '' });
});

test('v2 shared rules move into each field they set', () => {
  const v2 = {
    version: 2, productField: 'customfield_1',
    fields: [{ id: 'firma', label: 'Firma', active: true, options: [] }, { id: 'branza', label: 'Branża', active: true, options: [] }],
    rules: [{ id: 'r1', jql: 'project = VS', states: { firma: 'required', branza: 'optional' } },
      { id: 'r2', jql: '', states: { branza: 'required' } }],
  };
  const m = migrate(v2);
  assert.equal(m.productField, 'customfield_1');
  assert.deepEqual(m.fields[0].rules, [{ id: 'r1-firma', jql: 'project = VS', state: 'required' }]);
  assert.deepEqual(m.fields[1].rules, [{ id: 'r1-branza', jql: 'project = VS', state: 'optional' }, { id: 'r2-branza', jql: '', state: 'required' }]);
});

test('config: fields with own options and rules; removed fields/options kept inactive', () => {
  const r = validateConfig({
    fields: [{ id: 'firma', label: 'Firma', options: [{ id: 'enea', label: 'Enea' }, { label: 'Grupa Orlen' }],
      rules: [{ jql: 'project = VS', state: 'required' }, { id: 'f-tech', jql: ' project = TECH ', state: 'optional' }] }],
  }, CFG);
  assert.equal(r.error, undefined);
  const firma = r.config.fields.find((f) => f.id === 'firma');
  assert.deepEqual(firma.options.filter((o) => o.active).map((o) => o.id), ['enea', 'grupa-orlen']);
  assert.ok(firma.options.some((o) => o.id === 'pko-bp' && o.active === false));
  assert.deepEqual(firma.rules.map((x) => [x.jql, x.state]), [['project = VS', 'required'], ['project = TECH', 'optional']]);
  assert.equal(firma.rules[1].id, 'f-tech');
  assert.ok(firma.rules[0].id.startsWith('firma-r'));
  assert.equal(r.config.fields.find((f) => f.id === 'branza').active, false);
  assert.equal(r.config.productField, '');
});

test('config errors name the field and rule', () => {
  assert.match(validateConfig({ fields: [{ label: 'Firma', options: [{ label: 'Enea' }], rules: [{ jql: '', state: 'hidden' }] }] }).error,
    /Firma, rule 1: choose Optional or Required/);
  assert.match(validateConfig({ fields: [{ label: 'Branża', options: [], rules: [{ jql: '', state: 'required' }] }] }).error,
    /Branża, rule 1: the field is required but has no active options/);
  assert.equal(validateConfig({ fields: [{ label: 'Branża', options: [], rules: [{ jql: '', state: 'optional' }] }] }).error, undefined);
  assert.match(validateConfig({ fields: [{ label: 'Firma' }, { label: 'firma' }] }).error, /Duplicate field/);
  assert.match(validateConfig({ fields: [], productField: 'drop table' }).error, /product field/);
});

test('all rules of active fields carry their field; field states from matched rules', () => {
  assert.deepEqual(allRules(CFG).map((r) => [r.id, r.fieldId]), [['f-opieka', 'firma'], ['f-tech', 'firma'], ['b-sianie', 'branza']]);
  assert.deepEqual(allRules({ ...CFG, fields: [{ ...CFG.fields[0], active: false }] }), []);
  assert.deepEqual(fieldStates(CFG, []), []);
  assert.deepEqual(fieldStates(CFG, ['b-sianie']).map((f) => [f.id, f.state]), [['branza', 'required']]);
  const both = fieldStates(CFG, ['f-opieka', 'f-tech']);
  assert.deepEqual(both.map((f) => [f.id, f.state]), [['firma', 'required']]);
  assert.ok(!both[0].options.some((o) => o.id === 'old-co'));
  assert.deepEqual(fieldStates(CFG, ['f-tech']).map((f) => f.state), ['optional']);
});

test('values: required enforced, optional may be empty, inactive rejected', () => {
  const fields = fieldStates(CFG, ['f-opieka']);
  assert.match(pickValues({}, fields).error, /Choose Firma/);
  assert.match(pickValues({ firma: 'old-co' }, fields).error, /no longer available/);
  assert.deepEqual(pickValues({ firma: 'enea', branza: 'banki' }, fields).values, { firma: { id: 'enea', label: 'Enea' } });
  assert.deepEqual(pickValues({}, fieldStates(CFG, ['f-tech'])).values, {});
});

test('worklog request stores all chosen values in one worklog property', () => {
  const cfg = { ...CFG, fields: [{ ...CFG.fields[0], rules: [{ id: 'x', jql: '', state: 'required' }] },
    { ...CFG.fields[1], rules: [{ id: 'y', jql: '', state: 'optional' }] }] };
  const fields = fieldStates(cfg, ['x', 'y']);
  const ok = worklogRequest({ timeSpent: '1h', date: '2026-12-08', time: '10:00', tzOffset: -60,
    values: { firma: 'pko-bp', branza: 'banki' }, comment: 'Demo' }, fields);
  assert.deepEqual(ok.body.properties, [{ key: PROPERTY_KEY, value: {
    firma: { id: 'pko-bp', label: 'PKO BP' }, branza: { id: 'banki', label: 'banki' } } }]);
  assert.equal(ok.body.timeSpentSeconds, 3600);
  const none = worklogRequest({ timeSpent: '30m', date: '2026-12-08', time: '10:00', values: {} }, []);
  assert.equal(none.body.properties, undefined);
  assert.match(worklogRequest({ timeSpent: '1h', date: '2026-12-08', time: '10:00', values: {} }, fields).error, /Choose Firma/);
});

test('duration and start time', () => {
  assert.equal(parseDuration('1h 30m'), 5400);
  assert.equal(parseDuration('1.5h'), 5400);
  assert.equal(parseDuration('1d'), 8 * 3600);
  assert.equal(parseDuration('1w', 7, 5), 35 * 3600);
  assert.equal(parseDuration('90'), null);
  assert.equal(formatDuration(5400), '1h 30m');
  assert.equal(startedAt('2026-12-08', '09:05', -60), '2026-12-08T09:05:00.000+0100');
  assert.equal(startedAt('2026-12-08', '25:00', 0), null);
});

test('worklog values: current label by id, stored label when option gone, v1 property read as legacy field', () => {
  const renamed = { ...CFG, fields: [{ ...CFG.fields[0], options: [{ id: 'enea', label: 'Enea S.A.', active: true }] }] };
  assert.deepEqual(valuesOf(wl(1, '', 0, { firma: { id: 'enea', label: 'Enea' } }), renamed), { firma: { id: 'enea', label: 'Enea S.A.' } });
  assert.deepEqual(valuesOf(wl(1, '', 0, { firma: { id: 'gone', label: 'Gone' } }), renamed), { firma: { id: 'gone', label: 'Gone' } });
  const v1 = { properties: [{ key: LEGACY_KEY, value: { id: 'dev', label: 'Development' } }] };
  assert.deepEqual(valuesOf(v1, migrate({ options: [{ id: 'dev', label: 'Dev', active: true }] })), { attribute: { id: 'dev', label: 'Dev' } });
});

test('epic: parent epic, issue is an epic, sub-task needs its parent, none', () => {
  const epicType = { hierarchyLevel: 1 };
  assert.deepEqual(epicOf({ id: '1', key: 'T-1', fields: { issuetype: { hierarchyLevel: 0 },
    parent: { id: '9', key: 'T-9', fields: { summary: 'Login', issuetype: epicType } } } }).epic, { id: '9', key: 'T-9', summary: 'Login' });
  assert.deepEqual(epicOf({ id: '9', key: 'T-9', fields: { summary: 'Login', issuetype: epicType } }).epic, { id: '9', key: 'T-9', summary: 'Login' });
  assert.deepEqual(epicOf({ id: '2', key: 'T-2', fields: { issuetype: { hierarchyLevel: -1, subtask: true },
    parent: { id: '1', key: 'T-1', fields: { issuetype: { hierarchyLevel: 0 } } } } }), { via: '1' });
  assert.deepEqual(epicOf({ id: '3', key: 'VS-3', fields: { issuetype: { hierarchyLevel: 0 } } }), { epic: null });
});

test('product field text from select, multi-select, text and empty', () => {
  assert.equal(fieldText({ value: 'Vercly Core' }), 'Vercly Core');
  assert.equal(fieldText([{ value: 'Vercly Go' }, { value: 'Vercly ONE' }]), 'Vercly Go, Vercly ONE');
  assert.equal(fieldText('Wspólne'), 'Wspólne');
  assert.equal(fieldText(null), '');
});

test('export rows and CSV: controlling columns, one column per field, filters, totals', () => {
  const issues = {
    10001: { key: 'VS-4', summary: 'OPIEKA - obecni klienci', project: 'VS', epic: '', epicSummary: '', product: '' },
    10002: { key: 'TECH-7', summary: 'Integracja SSO', project: 'TECH', epic: 'TECH-1', epicSummary: 'Logowanie', product: 'Vercly Core' },
  };
  const logs = [
    wl(2, '2026-12-05T09:00:00.000+0100', 1800, { firma: { id: 'pko-bp', label: 'PKO BP' } }),
    wl(1, '2026-12-01T09:00:00.000+0100', 3600, { firma: { id: 'enea', label: 'Enea' } }),
    wl(3, '2026-12-02T09:00:00.000+0100', 7200, null, 10002),
    wl(4, '2026-11-30T09:00:00.000+0100', 600, { firma: { id: 'enea', label: 'Enea' } }),
    wl(5, '2026-12-03T09:00:00.000+0100', 300, null, 99999),
  ];
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const rows = exportRows(logs, issues, CFG, range);
  assert.deepEqual(rows.map((r) => `${r.date} ${r.issue} ${r.values.firma || '-'}`),
    ['2026-12-01 VS-4 Enea', '2026-12-02 TECH-7 -', '2026-12-05 VS-4 PKO BP']);
  assert.equal(rows[1].product, 'Vercly Core');
  assert.equal(rows[1].epic, 'TECH-1');
  assert.equal(rows[0].accountId, 'acc-1');
  assert.deepEqual(exportRows(logs, issues, CFG, { ...range, project: 'TECH' }).map((r) => r.issue), ['TECH-7']);
  assert.deepEqual(exportRows(logs, issues, CFG, { ...range, fieldId: 'firma', valueId: 'none' }).map((r) => r.issue), ['TECH-7']);
  assert.deepEqual(exportRows(logs, issues, CFG, { ...range, fieldId: 'firma', valueId: 'enea' }).length, 1);
  assert.deepEqual(totals(rows, 'firma'), [{ label: '(none)', seconds: 7200 }, { label: 'Enea', seconds: 3600 }, { label: 'PKO BP', seconds: 1800 }]);
  assert.deepEqual(csvColumns(CFG), ['Date', 'Account ID', 'Person', 'Issue', 'Issue summary', 'Project', 'Epic', 'Epic summary',
    'Product', 'Firma', 'Branża', 'Hours', 'Seconds', 'Started', 'Comment']);
  const csv = toCsv(rows, CFG).split('\r\n');
  assert.equal(csv[2], '2026-12-02,acc-3,Ann,TECH-7,Integracja SSO,TECH,TECH-1,Logowanie,Vercly Core,,,2.00,7200,2026-12-02T09:00:00.000+0100,');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('a, "b"'), '"a, ""b"""');
});

test('bulk export helpers: search starts 31 days before the range; batches of 1000', () => {
  assert.equal(new Date(sinceMs('2026-12-01')).toISOString(), '2026-10-31T00:00:00.000Z');
  assert.deepEqual(chunks(Array.from({ length: 2500 }, (_, i) => i), 1000).map((c) => c.length), [1000, 1000, 500]);
  assert.deepEqual(chunks([], 1000), []);
});

test('seed: dictionaries replace current fields once, old fields and options are deactivated', async () => {
  const { applySeed } = await import('../src/lib/attributes.js');
  const { seedFields, SEED_ID, KLIENT_BRANZA } = await import('../src/lib/dictionary.js');
  const SEED_FIELDS = seedFields('DEVELOPMENT');
  const old = { ...CFG, fields: [...CFG.fields, { id: 'produkt', label: 'Produkt', active: true,
    options: [{ id: 'stary', label: 'Stary', active: true }], rules: [] }] };
  const r = applySeed(old, SEED_ID, SEED_FIELDS);
  assert.equal(r.error, undefined);
  assert.equal(r.changed, true);
  assert.deepEqual(r.config.seeds, [SEED_ID]);
  assert.equal(r.config.productField, 'customfield_10050');
  const by = Object.fromEntries(r.config.fields.map((f) => [f.id, f]));
  assert.equal(by.firma.active, false);
  assert.equal(by.branza.active, false);
  assert.equal(by['klient-branza'].label, 'Klient/Branża');
  assert.equal(by['klient-branza'].options.length, KLIENT_BRANZA.length);
  assert.deepEqual(by['klient-branza'].options[0], { id: '7r', label: '7R', active: true });
  assert.deepEqual(by['klient-branza'].options.map((o) => o.label), KLIENT_BRANZA);
  assert.equal(by.produkt.active, false);   // pole spoza seeda - wylaczone, opcje zostaja
  assert.deepEqual(by.produkt.options, [{ id: 'stary', label: 'Stary', active: true }]);
  assert.deepEqual(by['klient-branza'].rules, [{ id: 'klient-branza-r1', jql: 'project in (CCD, CCD2, DEMO)', state: 'required' }]);
  // drugi raz i po zapisie z UI (validateConfig zachowuje znacznik) - bez zmian
  assert.equal(applySeed(r.config, SEED_ID, SEED_FIELDS).changed, false);
  const saved = validateConfig({ ...r.config, fields: r.config.fields.map((f) => ({ ...f, active: f.id !== 'klient-branza' })) }, r.config);
  assert.deepEqual(saved.config.seeds, [SEED_ID]);
  const again = applySeed(saved.config, SEED_ID, SEED_FIELDS);
  assert.equal(again.changed, false);
  assert.equal(again.config.fields.find((f) => f.id === 'klient-branza').active, false);
  // nowe srodowisko bez konfiguracji
  const fresh = applySeed(null, SEED_ID, SEED_FIELDS);
  assert.deepEqual(fresh.config.fields.map((f) => [f.id, f.active]), [['klient-branza', true]]);
});

test('seed rules: production targets the destination site projects, other environments the POC ones', async () => {
  const { seedFields } = await import('../src/lib/dictionary.js');
  const jql = (env) => seedFields(env).map((f) => f.rules[0].jql);
  assert.deepEqual(jql('PRODUCTION'), ['project in (V2, SDV, CRSN)']);
  assert.deepEqual(jql('STAGING'), ['project in (CCD, CCD2, DEMO)']);
  assert.deepEqual(jql(undefined), jql('DEVELOPMENT'));
});

test('delete field: gone from config, never comes back from a stale draft, id not reused', async () => {
  const { removeField } = await import('../src/lib/attributes.js');
  const cfg = removeField(CFG, 'branza');
  assert.deepEqual(cfg.fields.map((f) => f.id), ['firma']);
  assert.deepEqual(cfg.deletedFields, ['branza']);
  // szkic sprzed usuniecia (pole z id) - pomijane, nie wraca jako wylaczone
  const stale = validateConfig(CFG, cfg);
  assert.equal(stale.error, undefined);
  assert.deepEqual(stale.config.fields.map((f) => f.id), ['firma']);
  assert.deepEqual(stale.config.deletedFields, ['branza']);
  // nowe pole o tej samej nazwie dostaje nowe id (czyszczenie w tle dziala po starym id)
  const again = validateConfig({ ...cfg, fields: [...cfg.fields, { label: 'Branża', options: [{ label: 'banki' }], rules: [] }] }, cfg);
  assert.deepEqual(again.config.fields.map((f) => f.id), ['firma', 'branza-2']);
  assert.deepEqual(removeField(cfg, 'branza').deletedFields, ['branza']);
});

test('delete field: worklog property operations', async () => {
  const { stripOps } = await import('../src/lib/attributes.js');
  const two = [{ key: PROPERTY_KEY, value: { firma: { id: 'enea', label: 'Enea' }, branza: { id: 'banki', label: 'banki' } } }];
  assert.deepEqual(stripOps(two, 'branza'), [{ key: PROPERTY_KEY, action: 'put', value: { firma: { id: 'enea', label: 'Enea' } } }]);
  assert.deepEqual(stripOps([{ key: PROPERTY_KEY, value: { branza: { id: 'banki' } } }], 'branza'), [{ key: PROPERTY_KEY, action: 'delete' }]);
  assert.deepEqual(stripOps(two, 'other'), []);
  assert.deepEqual(stripOps(undefined, 'branza'), []);
  assert.deepEqual(stripOps([{ key: LEGACY_KEY, value: { id: 'x' } }], 'attribute'), [{ key: LEGACY_KEY, action: 'delete' }]);
});

test('log work availability rules', async () => {
  const { logWorkAvailable } = await import('../src/lib/attributes.js');
  assert.equal(logWorkAvailable(CFG, []), true);   // brak regul = wszedzie
  const r = validateConfig({ ...CFG, logWorkRules: [{ jql: ' project = CCD ' }, { id: 'lw-2', jql: 'project = RM' }] }, CFG);
  assert.equal(r.error, undefined);
  const rules = r.config.logWorkRules;
  assert.equal(rules[0].jql, 'project = CCD');
  assert.equal(rules[1].id, 'lw-2');
  assert.equal(logWorkAvailable(r.config, ['lw-2']), true);
  assert.equal(logWorkAvailable(r.config, ['f-tech']), false);
  // usuniecie wszystkich regul -> znowu wszedzie, klucz znika z konfiguracji
  assert.equal(validateConfig({ ...r.config, logWorkRules: [] }, r.config).config.logWorkRules, undefined);
  assert.match(validateConfig({ ...CFG, logWorkRules: [{ jql: 'x'.repeat(2001) }] }, CFG).error, /Log work availability, rule 1/);
});

test('export for Excel: tab-separated, one worklog per line, no tabs/newlines inside cells, formula guard', async () => {
  const { toTsv, tsvCell } = await import('../src/lib/attributes.js');
  assert.equal(tsvCell('a\tb\r\nc'), 'a b c');
  assert.equal(tsvCell('=SUM(A1)'), "'=SUM(A1)");
  const rows = [{ date: '2026-12-01', accountId: 'a1', author: 'Ann', issue: 'VS-1', summary: 'x', project: 'VS', epic: '', epicSummary: '',
    product: '', values: { firma: 'Enea' }, seconds: 5400, started: '2026-12-01T09:00', comment: 'line1\nline2' }];
  const lines = toTsv(rows, CFG).trimEnd().split('\r\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split('\t').length, lines[1].split('\t').length);
  assert.ok(lines[1].includes('\tEnea\t'));
  assert.ok(lines[1].endsWith('\tline1 line2'));
  assert.ok(lines[1].includes('\t1.50\t5400\t'));
});

test('seed rules per site: each production site gets its own projects, unknown site falls back to the environment', async () => {
  const { seedFields } = await import('../src/lib/dictionary.js');
  const jql = (env, site) => seedFields(env, site)[0].rules[0].jql;
  assert.equal(jql('PRODUCTION', 'https://vercly-support.atlassian.net'), 'project = VCS');
  assert.equal(jql('PRODUCTION', 'https://hobly.atlassian.net/'), 'project in (V2, SDV, CRSN)');
  assert.equal(jql('PRODUCTION', 'https://other.atlassian.net'), 'project in (V2, SDV, CRSN)');
  assert.equal(jql('DEVELOPMENT', undefined), 'project in (CCD, CCD2, DEMO)');
});
