import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, localDate, localInstant, nextReportRun, resolveReportPeriod, REPORT_SHIFTS } from '../../supabase/functions/_shared/reportTime.mjs';
import { fetchReportPages, fetchCanonicalReportData, buildReportSnapshot, resolveProductionReportPeriod } from '../../supabase/functions/_shared/productionReports/reportData.mjs';
import { analyzeGoalProgress, summaryFromGoalProgress } from '../../supabase/functions/_shared/productionReports/goalProgress.js';
import { TelegramError, sendTelegramPart, verifyTelegramDestination, renderTelegramReport, telegramTextEntities } from '../../supabase/functions/_shared/telegramTransport.mjs';
import { fetchReportDataForType } from '../../supabase/functions/send-scheduled-reports/reportFetcher.ts';
import { recipientMessagePreview, recipientReportType } from '../../supabase/functions/_shared/productionReports/recipientMessagePreview.mjs';

function recipientPreviewFixture() {
  const cells = [{ name: 'Corte' }, { name: 'Bordo' }, { name: 'Marcenaria' }, { name: 'Sem produção' }, { name: 'Outro setor' }];
  const rows = [
    { cell: 'Corte', metric_unit: 'sheets', unitLabel: 'chapas', realized: 12, target: 24, efficiencyTarget: 50 },
    { cell: 'Bordo', metric_unit: 'meters', unitLabel: 'metros', realized: 3.5, target: 7, efficiencyTarget: 50 },
    { cell: 'Marcenaria', metric_unit: 'pieces', unitLabel: 'peças', realized: 4, target: null, efficiencyTarget: null },
    { cell: 'Sem produção', metric_unit: 'pieces', unitLabel: 'peças', realized: 0, target: 300, efficiencyTarget: 0 },
    { cell: 'Outro setor', metric_unit: 'pieces', unitLabel: 'peças', realized: 999, target: 1000, efficiencyTarget: 99.9 },
  ];
  const snapshot = { sector: { id: 'synthetic-sector', name: 'LSM' }, productiveDate: '2026-11-16', period: { mode: 'previous_day' },
    filters: { cells: ['Corte', 'Bordo', 'Marcenaria', 'Sem produção'], shifts: ['1º Turno'] }, coverage: { complete: true },
    summary: { byCell: rows, matrixByCell: rows.map(row => ({ ...row, shifts: { '1º Turno': { realized: row.realized } } })) } };
  return { cells, snapshot };
}

test('daily recipient preview carries scoped absence names and reasons but the goals report does not', () => {
  const { cells, snapshot } = recipientPreviewFixture();
  const manual = { id: 'manual', revision: 3, absenceDetails: true, report: { rows: [], absences: [
    { cell_name: 'Corte', shift: '1º Turno', name: 'Pessoa autorizada', type: 'afastamento', reason: 'Compromisso familiar registrado' },
    { cell_name: 'Outro setor', shift: '1º Turno', name: 'PRIVATE-PERSON', type: 'falta', reason: 'PRIVATE-REASON' },
  ] } };
  const daily = recipientMessagePreview(snapshot, manual, cells, 'daily_production');
  assert.match(daily.text, /Pessoa autorizada/); assert.match(daily.text, /Compromisso familiar registrado/);
  assert.doesNotMatch(daily.text, /PRIVATE/);
  const goals = recipientMessagePreview(snapshot, manual, cells, 'production_goals');
  assert.doesNotMatch(goals.text, /Pessoa autorizada|Compromisso familiar registrado|ABSENTEÍSMO|PRIVATE/);
});

test('recipient report types produce different real messages and reject unknown types', () => {
  const { cells, snapshot } = recipientPreviewFixture();
  const before = structuredClone(snapshot);
  const daily = recipientMessagePreview(snapshot, null, cells);
  const goals = recipientMessagePreview(snapshot, { report: { notes: 'Private free notes', absences: [{ name: 'Private employee' }] } }, cells, 'production_goals');
  assert.equal(recipientReportType(undefined), 'daily_production');
  assert.equal(daily.reportType, 'daily_production');
  assert.match(daily.text, /RELATÓRIO DE PRODUÇÃO/);
  assert.match(goals.text, /PRODUÇÃO E METAS POR CÉLULA/);
  assert.match(goals.text, /Meta: 24 chapas/);
  assert.notEqual(daily.text, goals.text);
  assert.doesNotMatch(JSON.stringify(goals), /Private/);
  assert.equal(recipientMessagePreview({ ...snapshot, generatedAt: '2027-01-01T00:00:00Z' }, null, cells, 'production_goals').text, goals.text,
    'Regenerating an unchanged snapshot does not invalidate the confirmed message merely because time advanced');
  assert.throws(() => recipientMessagePreview(snapshot, null, cells, 'executive_summary'), /REPORT_TYPE_INVALID/);
  assert.throws(() => recipientReportType(null), /REPORT_TYPE_INVALID/);
  assert.deepEqual(snapshot, before);
});

test('daily report can include goals without replacing its production message or broadening recipient scope', () => {
  const { cells, snapshot } = recipientPreviewFixture();
  const without = recipientMessagePreview(snapshot, null, cells, 'daily_production');
  const withGoals = recipientMessagePreview(snapshot, null, cells, 'daily_production', { includeGoals: true });
  assert.equal(without.includeGoals, false);
  assert.equal(withGoals.includeGoals, true);
  assert.equal(withGoals.reportType, 'daily_production');
  assert.ok(withGoals.text.startsWith(without.text + '\n\n'));
  assert.match(withGoals.text, /Meta: 24 chapas/);
  assert.doesNotMatch(without.text, /PRODUÇÃO E METAS POR CÉLULA|Meta: 24 chapas/);
  assert.doesNotMatch(withGoals.text, /Outro setor|999/);
  assert.throws(() => recipientMessagePreview(snapshot, null, cells, 'daily_production', { includeGoals: 'false' }), /REPORT_CONFIGURATION_INVALID/);
  assert.equal(recipientMessagePreview(snapshot, null, cells, 'daily_production', { includeGoals: false }).text, without.text);
});

test('recipient goal previews expose only positive authorized cells and keep quantity units separate', () => {
  const { cells, snapshot } = recipientPreviewFixture();
  const preview = recipientMessagePreview(snapshot, null, cells, 'production_goals');
  assert.deepEqual(preview.previewSummary.rows.map(row => row.cell), ['Bordo', 'Corte', 'Marcenaria']);
  assert.deepEqual(preview.previewSummary.totalsByUnit.map(row => [row.metricUnit, row.produced]), [['meters', 3.5], ['pieces', 4], ['sheets', 12]]);
  assert.deepEqual(preview.previewSummary.rows.find(row => row.cell === 'Marcenaria'), { cell: 'Marcenaria', metricUnit: 'pieces', unitLabel: 'peças', produced: 4, target: null, attainment: null });
  assert.doesNotMatch(JSON.stringify(preview), /Outro setor|Sem produção|Private|999|300/);
  assert.equal(preview.previewSummary.total, undefined, 'Mixed physical units have no invented grand total');
  assert.match(preview.text, /Meta: —/);
  assert.equal(preview.hasProduction, true);
  snapshot.summary.byCell.forEach(row => { row.realized = 0; });
  assert.equal(recipientMessagePreview(snapshot, null, cells, 'production_goals').hasProduction, false);
});

test('goal preview does not turn missing target coverage or pending measurements into attainment', () => {
  const { cells, snapshot } = recipientPreviewFixture();
  Object.assign(snapshot.summary.byCell[0], { missingTargets: 1 });
  Object.assign(snapshot.summary.byCell[1], { measurementPending: 1 });
  const { previewSummary } = recipientMessagePreview(snapshot, null, cells, 'production_goals');
  assert.equal(previewSummary.rows.find(row => row.cell === 'Corte').target, null);
  assert.equal(previewSummary.rows.find(row => row.cell === 'Corte').attainment, null);
  assert.equal(previewSummary.rows.find(row => row.cell === 'Bordo').target, 7);
  assert.equal(previewSummary.rows.find(row => row.cell === 'Bordo').attainment, null);
  assert.equal(previewSummary.totalsByUnit.find(row => row.metricUnit === 'meters').attainment, null);
  Object.assign(snapshot.summary.byCell[0], { target: 6, efficiencyTarget: 200, missingTargets: 0 });
  assert.equal(recipientMessagePreview(snapshot, null, cells, 'production_goals').previewSummary.rows.find(row => row.cell === 'Corte').attainment, 200,
    'Attainment is a percentage and may exceed 100; it is not clamped or treated as a 0–1 fraction');
  snapshot.coverage.complete = false;
  assert.throws(() => recipientMessagePreview(snapshot, null, cells, 'production_goals'), /REPORT_QUERY_INCOMPLETE/);
});

function captureClient(entries, captures, { failure = null } = {}) {
  const tables = { production_entries: entries, production_collection_events: captures,
    production_daily_goals: [], workday_calendar: [], cells: [{ id: 'cell-cut', name: 'Corte', active: true }] };
  const calls = [];
  return { calls, from(table) {
    let rows = [...tables[table]], columns = '*', range = [0, 999], signal;
    const filters = [];
    const query = {
      select(value) { columns = value; return query; },
      gte(field, value) { filters.push(['gte', field, value]); rows = rows.filter(row => row[field] >= value); return query; },
      lte(field, value) { filters.push(['lte', field, value]); rows = rows.filter(row => row[field] <= value); return query; },
      lt(field, value) { rows = rows.filter(row => row[field] < value); return query; },
      in(field, values) { filters.push(['in', field, values]); rows = rows.filter(row => values.includes(row[field])); return query; },
      order() { return query; }, limit(max) { rows = rows.slice(0, max); return query; },
      range(start, end) { range = [start, end]; return query; },
      abortSignal(value) { signal = value; return query; },
      then(resolve, reject) {
        calls.push({ table, columns, filters, range, signal });
        const result = { error: table === failure ? { code: '57014' } : null,
          data: rows.slice(range[0], range[1] + 1).map(row => columns === '*' ? { ...row }
            : Object.fromEntries(columns.split(',').map(name => [name, row[name]]))) };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return query;
  } };
}
function captureEntry(id, overrides = {}) {
  return { id, client_event_id: 'event-' + id, date: '2026-10-14', shift: '1º Turno', cell: 'Corte',
    produced: 1, pieces_quantity: 1, metric_unit: 'pieces', source: 'collection_fabric_v3',
    approval_status: 'valid', created_at: '2026-10-14T12:00:00Z', ...overrides };
}
const captureSector = { id: 'sector-fixture', name: 'Setor de teste', active: true };
const captureSchedule = { period_mode: 'closed_shift', report_date: '2026-10-14',
  cell_filter: ['Corte'], shift_filter: ['1º Turno'], filter_snapshot: { shift_window: { start: '00:00', end: '15:19' } } };

test('closed shift selects original client capture with half-open boundaries, timezone and delayed offline ingestion', async () => {
  const period = resolveReportPeriod(captureSchedule, '2026-10-14T20:00:00Z');
  const entries = [
    captureEntry('start', { created_at: '2026-10-14T15:00:00Z' }),
    captureEntry('offline', { created_at: '2026-10-15T12:00:00Z' }),
    captureEntry('offset'), captureEntry('before'), captureEntry('end'), captureEntry('after'),
    captureEntry('other-shift', { shift: '2º Turno' }), captureEntry('other-cell', { cell: 'Outro setor' }),
    captureEntry('pending', { approval_status: 'pending' }),
  ];
  const captures = [
    ['start', '2026-10-14T03:00:00Z'], ['offline', '2026-10-14T18:18:59.999Z'],
    ['offset', '2026-10-14T10:00:00-03:00'], ['before', '2026-10-14T02:59:59.999Z'],
    ['end', '2026-10-14T18:19:00Z'], ['after', '2026-10-14T18:20:00Z'],
  ].map(([id, time]) => ({ id: 'capture-' + id, client_event_id: 'event-' + id, created_at_client: time }));
  const before = structuredClone({ entries, captures });
  const client = captureClient(entries, captures);
  const controller = new AbortController();
  const data = await fetchCanonicalReportData(client, period.from, period.to, controller.signal, period);
  assert.deepEqual(data.entries.map(row => row.id), ['start', 'offline', 'offset']);
  const snapshot = buildReportSnapshot(data, period, captureSector);
  assert.equal(snapshot.coverage.productionRows, 3);
  assert.equal(snapshot.summary.totalsByUnit[0].produced, 3);
  assert.equal(snapshot.productiveDate, '2026-10-14');
  assert.equal(snapshot.calculationVersion, 'goal-summary-v2-closed-shift-time');
  assert.ok(client.calls.filter(call => call.table === 'production_collection_events').every(call => call.signal === controller.signal));
  assert.deepEqual({ entries, captures }, before, 'Original ledger rows and capture evidence remain unchanged');
  const raw = { ...data, entries: entries.map(row => ({ ...row, report_captured_at: captures.find(event => event.client_event_id === row.client_event_id)?.created_at_client })) };
  assert.equal(buildReportSnapshot(raw, period, captureSector).summary.totalsByUnit[0].produced, 3,
    'Snapshot independently filters canonical data supplied by a caller');
});

test('overnight shift fetches the following UTC date and uses its starting productive date for goal analysis', async () => {
  const schedule = { ...captureSchedule, report_date: '2026-12-31', shift_filter: ['3º Turno'],
    filter_snapshot: { shift_window: { start: '22:00', end: '06:00' } } };
  const period = resolveReportPeriod(schedule, '2027-01-01T10:00:00Z');
  const entries = [captureEntry('night', { date: '2027-01-01', shift: '3º Turno', created_at: '2027-01-02T10:00:00Z' })];
  const client = captureClient(entries, [{ id: 'capture-night', client_event_id: 'event-night', created_at_client: '2027-01-01T05:45:00Z' }]);
  const data = await fetchCanonicalReportData(client, period.from, period.to, undefined, period);
  assert.equal(data.entries.length, 1);
  assert.equal(data.entries[0].date, '2026-12-31');
  assert.equal(entries[0].date, '2027-01-01', 'Canonical production entry remains unchanged');
  assert.equal(buildReportSnapshot(data, period, captureSector).summary.totalsByUnit[0].produced, 1);
  assert.ok(client.calls.some(call => call.table === 'production_entries'
    && call.filters.some(filter => filter[0] === 'lte' && filter[1] === 'date' && filter[2] === '2027-01-01')));
});

test('closed shift blocks missing, malformed or ambiguous capture evidence and failed capture pages', async () => {
  const period = resolveReportPeriod(captureSchedule, '2026-10-14T20:00:00Z');
  const row = captureEntry('missing');
  await assert.rejects(fetchCanonicalReportData(captureClient([row], []), period.from, period.to, undefined, period), /REPORT_ENTRY_TIMESTAMP_REQUIRED/);
  assert.throws(() => buildReportSnapshot({ entries: [{ ...row, created_at: period.start, hour: '00:00' }], goals: [], calendar: [],
    cells: [{ name: 'Corte', active: true }] }, period, captureSector), /REPORT_ENTRY_TIMESTAMP_REQUIRED/,
  'Ingestion timestamp and editable hour bucket do not fabricate exact capture time');
  const malformed = [{ id: 'capture', client_event_id: row.client_event_id, created_at_client: '2026-10-14T12:00:00' }];
  await assert.rejects(fetchCanonicalReportData(captureClient([row], malformed), period.from, period.to, undefined, period), /REPORT_ENTRY_TIMESTAMP_REQUIRED/);
  const duplicate = [{ id: 'one', client_event_id: row.client_event_id, created_at_client: period.start },
    { id: 'two', client_event_id: row.client_event_id, created_at_client: period.start }];
  await assert.rejects(fetchCanonicalReportData(captureClient([row], duplicate), period.from, period.to, undefined, period), /REPORT_ENTRY_TIMESTAMP_AMBIGUOUS/);
  await assert.rejects(fetchCanonicalReportData(captureClient([row], [], { failure: 'production_collection_events' }), period.from, period.to, undefined, period), /REPORT_QUERY_INCOMPLETE/);
  assert.throws(() => buildReportSnapshot({ entries: [], goals: [], calendar: [], cells: [{ name: 'Corte' }] }, { ...period, end: period.start }, captureSector), /REPORT_PERIOD_INVALID/);
});

test('capture lookup batches every client event while daily reports retain date and shift behavior without new capture queries', async () => {
  const period = resolveReportPeriod(captureSchedule, '2026-10-14T20:00:00Z');
  const entries = Array.from({ length: 201 }, (_, i) => captureEntry(String(i)));
  const captures = entries.map(row => ({ id: 'capture-' + row.id, client_event_id: row.client_event_id, created_at_client: period.start }));
  const client = captureClient(entries, captures);
  assert.equal((await fetchCanonicalReportData(client, period.from, period.to, undefined, period)).entries.length, 201);
  assert.equal(client.calls.filter(call => call.table === 'production_collection_events').length, 3);
  const daily = captureClient([captureEntry('legacy', { client_event_id: null })], []);
  const dayData = await fetchCanonicalReportData(daily, period.from, period.to);
  const dailySnapshot = buildReportSnapshot(dayData, { ...period, mode: 'current_day' }, captureSector);
  assert.equal(dailySnapshot.summary.totalsByUnit[0].produced, 1);
  assert.equal(dailySnapshot.calculationVersion, 'goal-summary-v1');
  assert.equal(daily.calls.some(call => call.table === 'production_collection_events'), false);
});

test('email closed-shift production uses the same original-capture boundary as the canonical Telegram snapshot', async () => {
  const entries = [captureEntry('inside', { created_at: '2026-10-15T12:00:00Z' }), captureEntry('outside')];
  const captures = [{ id: 'capture-inside', client_event_id: 'event-inside', created_at_client: '2026-10-14T18:18:59Z' },
    { id: 'capture-outside', client_event_id: 'event-outside', created_at_client: '2026-10-14T18:19:00Z' }];
  const data = await fetchReportDataForType(captureClient(entries, captures), 'shift_closure', captureSchedule);
  assert.deepEqual(data.entries.map(row => row.id), ['inside']);
  await assert.rejects(fetchReportDataForType(captureClient([captureEntry('manual', {
    client_event_id: null, source: 'manual_entry', hour: '15:00' })], []), 'shift_closure', captureSchedule), /REPORT_ENTRY_TIME_BUCKET_AMBIGUOUS/);
});

test('declared manual hour and volume minute buckets count only when wholly inside the interval, with explicit precision', async () => {
  const period = resolveReportPeriod(captureSchedule, '2026-10-14T20:00:00Z');
  const entries = [
    captureEntry('hour', { client_event_id: null, source: 'manual_entry', entry_mode: 'manual', hour: '14:00', created_at: '2026-10-15T18:00:00Z' }),
    captureEntry('minute', { client_event_id: null, source: 'manual_untraceable_stage', entry_mode: 'manual_volume', hour: '15:18', created_at: '2026-10-15T18:00:00Z' }),
    captureEntry('outside', { client_event_id: null, source: 'manual_entry', hour: '16:00' }),
  ];
  const original = structuredClone(entries);
  const data = await fetchCanonicalReportData(captureClient(entries, []), period.from, period.to, undefined, period);
  const snapshot = buildReportSnapshot(data, period, captureSector);
  assert.deepEqual(data.entries.map(row => row.id), ['hour', 'minute']);
  assert.deepEqual(snapshot.coverage.timeBasis, { interval: '[start,end)', exactCaptureRows: 0, containedHourBucketRows: 1, containedMinuteBucketRows: 1 });
  assert.equal(snapshot.summary.totalsByUnit[0].produced, 2);
  assert.deepEqual(entries, original, 'Declared production dates and ingestion timestamps are not edited');
  const partial = { ...period, end: '2026-10-14T18:18:30Z' };
  assert.throws(() => buildReportSnapshot({ ...data, entries: [data.entries[1]] }, partial, captureSector), /REPORT_ENTRY_TIME_BUCKET_AMBIGUOUS/);
  const overnight = resolveReportPeriod({ ...captureSchedule, report_date: '2026-12-31', shift_filter: ['3º Turno'],
    filter_snapshot: { shift_window: { start: '22:00', end: '06:00' } } }, '2027-01-01T10:00:00Z');
  const night = captureEntry('night-manual', { client_event_id: null, source: 'manual_entry', date: '2027-01-01', shift: '3º Turno', hour: '05:00' });
  const nightData = await fetchCanonicalReportData(captureClient([night], []), overnight.from, overnight.to, undefined, overnight);
  assert.equal(buildReportSnapshot(nightData, overnight, captureSector).summary.totalsByUnit[0].produced, 1);
  assert.equal(nightData.entries[0].date, '2026-12-31');
  assert.equal(nightData.entries[0].report_original_date, '2027-01-01');
});

test('Brasília midnight, calendar boundaries and completed overnight shifts', () => {
  assert.equal(localInstant('2026-12-31', '00:00').toISOString(), '2026-12-31T03:00:00.000Z');
  assert.equal(localDate('2027-01-01T02:59:59Z'), '2026-12-31');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.throws(() => addDays('2026-02-30', 0), /REPORT_DATE_INVALID/);
  assert.equal(nextReportRun('daily', '00:00', { after: '2026-12-31T03:00:00Z' }).toISOString(), '2027-01-01T03:00:00.000Z');
  assert.equal(nextReportRun('workdays', '07:00', { after: '2026-10-09T12:00:00Z' }).toISOString(), '2026-10-12T10:00:00.000Z');
  const schedule = { period_mode: 'closed_shift', shift_filter: ['3º Turno'], filter_snapshot: { shift_window: { start: '22:00', end: '06:00' } } };
  const closed = resolveReportPeriod(schedule, '2027-01-01T10:00:00Z');
  assert.equal(closed.date, '2026-12-31');
  assert.equal(closed.start, '2027-01-01T01:00:00.000Z');
  assert.equal(closed.end, '2027-01-01T09:00:00.000Z');
  assert.equal(resolveReportPeriod(schedule, '2027-01-01T08:00:00Z').date, '2026-12-30');
  assert.throws(() => resolveReportPeriod(schedule, '2027-01-01T08:00:00Z', { date: '2026-12-31' }), /REPORT_PERIOD_NOT_CLOSED/);
});

test('complete pagination and any failed page prevents a partial report', async () => {
  const rows = Array.from({ length: 2501 }, (_, id) => ({ id }));
  const pages = [];
  assert.deepEqual(await fetchReportPages(() => ({ range: async (a, b) => { pages.push(a); return { data: rows.slice(a, b + 1) }; } })), rows);
  assert.deepEqual(pages, [0, 1000, 2000]);
  await assert.rejects(fetchReportPages(() => ({ range: async (a) => a ? { error: { code: 'TIMEOUT' } } : { data: rows.slice(0, 1000) } })), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchReportPages(() => ({ range: async () => ({ data: null }) })), /REPORT_QUERY_INCOMPLETE/);
});

function fixture() {
  const date = '2026-10-08';
  const entries = [
    { id: 'a', date, cell: 'Corte', shift: '1º Turno', produced: 70, scrap: 3, metric_unit: 'pieces', approval_status: 'valid' },
    { id: 'b', date, cell: 'Borda', shift: '1º Turno', produced: 12.5, metric_unit: 'meters', approval_status: 'valid' },
    { id: 'c', date, cell: 'Corte', shift: '1º Turno', produced: 999, metric_unit: 'pieces', approval_status: 'pending' },
    { id: 'd', date, cell: 'Corte', shift: '2º Turno', produced: 999, metric_unit: 'pieces', approval_status: 'valid' },
  ];
  return { entries, cells: [{ name: 'Corte', active: true }, { name: 'Borda', active: true }], calendar: [], goals: [
    { id: 'old', date: '2026-10-01', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 100, updated_at: '2026-10-01T10:00:00Z' },
    { id: 'revision', date, cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 80, updated_at: '2026-10-08T11:00:00Z' },
  ] };
}
test('complete report includes production and effective goal revisions after the first thousand rows', async () => {
  const entries = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(5, '0'), created_at: '2026-10-08T10:00:00Z', date: '2026-10-08', cell: 'Corte', shift: '1º Turno', metric_unit: 'pieces', produced: 1, approval_status: 'valid' }));
  entries.push({ id: '99999', created_at: '2026-10-08T11:00:00Z', date: '2026-10-08', cell: 'Borda', shift: '1º Turno', metric_unit: 'meters', produced: 17, edge_meters: 17.375, approval_status: 'valid' });
  const goals = Array.from({ length: 1501 }, (_, i) => ({ id: String(i).padStart(5, '0'), date: '2026-10-01', updated_at: new Date(Date.UTC(2026, 9, 1, 10, 0, i)).toISOString(), cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 500 + i }));
  goals.push({ id: '99999', date: '2026-10-08', updated_at: '2026-10-08T11:00:00Z', cell_name: 'Borda', shift: '1º Turno', metric_unit: 'meters', target: 34.75 });
  const tables = { production_entries: entries, production_daily_goals: goals, workday_calendar: [], cells: [{ id: 'a', name: 'Corte', active: true }, { id: 'b', name: 'Borda', active: true }] };
  let queries = 0;
  const client = { from(table) {
    let rows = [...tables[table]], columns;
    const query = {
      select(value) { columns = value.split(','); return query; },
      gte(field, value) { rows = rows.filter(row => row[field] >= value); return query; },
      lte(field, value) { rows = rows.filter(row => row[field] <= value); return query; },
      order() { return query; },
      range(start, end) { queries++; return Promise.resolve({ data: rows.slice(start, end + 1).map(row => Object.fromEntries(columns.map(name => [name, row[name]]))), error: null }); },
    };
    return query;
  } };
  const period = resolveReportPeriod({ shift_filter: ['1º Turno'] }, '2026-10-08T15:00:00Z');
  const started = performance.now();
  const data = await fetchCanonicalReportData(client, period.from, period.to);
  const snapshot = buildReportSnapshot(data, period, { id: 'sector-a', name: 'LSM', active: true });
  assert.equal(snapshot.coverage.productionRows, 2501);
  assert.equal(snapshot.coverage.goalRevisions, 1502);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'pieces').target, 2000);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'pieces').realized, 2500);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'meters').realized, 17.375);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'meters').efficiencyTarget, 50);
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
  assert.ok(bytes < 25000, 'Snapshot retains aggregates instead of all source rows');
  console.log(JSON.stringify({ isolatedFixture: true, productionRows: 2501, goalRevisions: 1502, queries, snapshotBytes: bytes, calculationMs: Math.round(performance.now() - started) }));
});
test('Telegram and DailySummary use identical calculations, filters and goal revisions', () => {
  const data = fixture(), period = resolveReportPeriod({ shift_filter: ['1º Turno'] }, '2026-10-08T15:00:00Z');
  const snap = buildReportSnapshot(data, period, { id: 'sector-a', name: 'LSM', active: true });
  const page = summaryFromGoalProgress(analyzeGoalProgress(data.entries, data, { period: { from: period.from, to: period.to }, status: 'ready', shifts: period.shifts, includeInsights: false }), { activeCells: data.cells.map(c => c.name), shifts: period.shifts });
  const { analysis: sourceRows, ...pageSummary } = page;
  assert.deepEqual(snap.summary, pageSummary);
  assert.equal(sourceRows.entries.length, snap.coverage.eligibleRows);
  assert.equal('analysis' in snap.summary, false, 'Frozen summary does not retain raw production rows');
  assert.equal(snap.coverage.eligibleRows, 2);
  assert.equal(snap.summary.totalsByUnit.length, 2);
  const text = renderTelegramReport(snap).map(p => p.text).join('\n');
  assert.match(text, /70/); assert.match(text, /12,5/); assert.doesNotMatch(text, /999/);
  assert.match(text, /sem base/); assert.match(text, /login necessário/);
  assert.throws(() => buildReportSnapshot(data, { ...period, cells: ['Outro setor'] }, { id: 'sector-a', active: true }), /REPORT_CELL_DENIED/);
  assert.throws(() => buildReportSnapshot(data, period, { id: 'sector-a', active: false }), /WORKSPACE_ACCESS_DENIED/);
});

const response = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
test('verified selected destination uses only read calls and records actual identity', async () => {
  const methods = [];
  const values = [{ id: 10, username: 'test_bot' }, { id: -100123, title: 'Grupo escolhido', type: 'supergroup' }, { status: 'administrator', can_send_messages: true }];
  const found = await verifyTelegramDestination('123:TEST_ONLY', { chat_id: '@escolhido', name: 'Teste' }, { transport: async (url) => { methods.push(url.split('/').at(-1)); return response(200, { ok: true, result: values.shift() }); } });
  assert.deepEqual(methods, ['getMe', 'getChat', 'getChatMember']);
  assert.equal(found.chatId, '-100123');
});
test('acceptance requires message id, correct chat and paid broadcasts remain off', async () => {
  let payload;
  const sent = await sendTelegramPart('123:TEST_ONLY', { chat_id: '-100123', thread_id: 4 }, 'Relatório', { transport: async (_url, opts) => { payload = JSON.parse(opts.body); return response(200, { ok: true, result: { message_id: 55, chat: { id: -100123 } } }); } });
  assert.equal(sent.messageId, '55'); assert.equal(payload.allow_paid_broadcast, false); assert.equal(payload.message_thread_id, 4); assert.equal(payload.parse_mode, undefined);
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-100123' }, 'x', { transport: async () => response(200, { ok: true, result: { message_id: 1, chat: { id: -100999 } } }) }), e => e.uncertain);
});
test('429 permits bounded retry; rejection and unknown response remain distinct without leaking token', async () => {
  for (const [status, code, uncertain] of [[401, 'TELEGRAM_TOKEN_INVALID', false], [403, 'TELEGRAM_PERMISSION_DENIED', false], [500, 'TELEGRAM_RESPONSE_UNKNOWN', true]]) {
    await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => response(status, { ok: false, error_code: status, description: 'secret provider data' }) }), e => e instanceof TelegramError && e.code === code && e.uncertain === uncertain && !e.message.includes('secret'));
  }
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => response(429, { ok: false, error_code: 429, parameters: { retry_after: 20 } }) }), e => e.retryAfter === 20 && !e.uncertain);
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => { throw Error('https://api.telegram.org/bot123:TEST_ONLY'); } }), e => e.uncertain && !e.message.includes('TEST_ONLY'));
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => new Response('invalid') }), e => e.uncertain);
});
test('long reports preserve every cell and deterministic parts under Telegram limits', () => {
  const period = resolveReportPeriod({ shift_filter: REPORT_SHIFTS }, '2026-10-08T15:00:00Z');
  const snap = buildReportSnapshot(fixture(), period, { id: 'sector-a', name: 'LSM', active: true });
  snap.summary.byCell = Array.from({ length: 180 }, (_, i) => ({ cell: `Célula ${i}`, entries: 1, realized: i, target: 100, unitLabel: 'peças' }));
  const parts = renderTelegramReport(snap);
  assert.ok(parts.length > 1); assert.ok(parts.every(p => p.text.length <= 4096 && p.state === 'pending'));
  for (let i = 0; i < 180; i++) assert.match(parts.map(p => p.text).join('\n'), new RegExp(`Célula ${i} · peças`));
  assert.deepEqual(parts, renderTelegramReport(snap));
});

function productiveClient(rows, {failPage = null} = {}) {
  const calls = [];
  return {calls, from(table) {
    assert.equal(table, 'production_entries');
    let before, ordered = [];
    const q = {select(){return q;}, lt(field,value){assert.equal(field,'date');before=value;return q;},
      order(field,options){ordered.push([field,options]);return q;},
      async range(start,end) {calls.push({before,start,ordered});
        if(start===failPage)return {error: new Error('offline')};
        return {data:rows.filter(r=>r.date<before).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id)).slice(start,end+1)};
      }};
    return q;
  }};
}
test('last productive day crosses weekends and invalid newer entries using DailySummary eligibility', async()=>{
  const rows=[{id:'today',date:'2026-10-12',approval_status:'valid'},
    {id:'pending',date:'2026-10-11',approval_status:'pending'},
    {id:'rejected',date:'2026-10-10',approval_status:'rejected'},
    {id:'friday',date:'2026-10-09',approval_status:'valid'},
    {id:'legacy',date:'2026-10-08',approval_status:null}];
  const client=productiveClient(rows);
  const schedule={period_mode:'last_productive_day',shift_filter:['1º Turno']};
  const period=await resolveProductionReportPeriod(client,schedule,'2026-10-12T03:00:00Z');
  assert.equal(period.date,'2026-10-09');assert.equal(period.mode,'last_productive_day');
  assert.equal(client.calls[0].before,'2026-10-12');
  assert.throws(()=>resolveReportPeriod(schedule),/REPORT_PRODUCTIVE_DATE_REQUIRED/);
  const explicit=productiveClient([]);
  assert.equal((await resolveProductionReportPeriod(explicit,schedule,'2026-10-12T12:00:00Z',{date:'2026-10-08'})).date,'2026-10-08');
  assert.equal(explicit.calls.length,0);
});
test('last productive day paginates invalid readings, blocks failed queries and reports absent history',async()=>{
  const rows=Array.from({length:1000},(_,i)=>({id:String(i),date:'2026-10-11',approval_status:'pending'}));
  rows.push({id:'valid',date:'2026-10-09',approval_status:'valid'});
  const schedule={period_mode:'last_productive_day'};
  const client=productiveClient(rows);
  assert.equal((await resolveProductionReportPeriod(client,schedule,'2026-10-12T12:00:00Z')).date,'2026-10-09');
  assert.deepEqual(client.calls.map(c=>c.start),[0,1000]);
  await assert.rejects(resolveProductionReportPeriod(productiveClient(rows,{failPage:1000}),schedule,'2026-10-12T12:00:00Z'),/REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(resolveProductionReportPeriod(productiveClient([]),schedule,'2026-10-12T12:00:00Z'),/REPORT_PRODUCTIVE_DAY_UNAVAILABLE/);
});
test('comparative message preserves exact target, attainment and gap without mixing units or inventing missing goals',()=>{
  const data=fixture();
  const period=resolveReportPeriod({period_mode:'last_productive_day',shift_filter:['1º Turno']},'2026-10-09T12:00:00Z',{date:'2026-10-08'});
  const snapshot=buildReportSnapshot(data,period,{id:'sector-a',name:'LSM',active:true});
  const message=renderTelegramReport(snapshot).map(p=>p.text).join('\n');
  assert.match(message,/📅 Último dia produtivo: 08\/10\/2026/);
  assert.match(message,/🎯 Meta vigente: 80 peças/);assert.match(message,/🏭 Produzido: 70 peças/);
  assert.match(message,/🟡 Atingimento: 87,5%/);assert.match(message,/📉 Diferença da meta: -10 peças/);
  const meters=message.split('📏 Borda · metros')[1].split('\n\n')[0];
  assert.match(meters,/12,5 metros/);assert.match(meters,/Sem meta comparável/);assert.doesNotMatch(meters,/Atingimento:.*%/);
});

test('daily-summary message uses the selected shift colours and does not claim measured production without physical data',()=>{
  const snap={productiveDate:'2026-09-29',period:{mode:'last_productive_day'},sector:{id:'a',name:'LSM'},reportId:'r',revision:1,generatedAt:'2026-10-10T12:00:00Z',timezone:'America/Sao_Paulo',filters:{cells:[],shifts:['2º Turno']},coverage:{complete:true,eligibleRows:1},observations:[],summary:{byCell:[{cell:'Corte',unitLabel:'chapas',entries:1,measurementPending:true,realized:0,target:200,efficiencyTarget:0,differenceTarget:-200,downtime:3}],totalsByUnit:[]}};
  const before=JSON.stringify(snap),message=renderTelegramReport(snap).map(p=>p.text).join('\n');
  assert.match(message,/🟦 2º Turno/);assert.doesNotMatch(message,/🟨|🟪/);
  assert.match(message,/✂️ Corte · chapas/);assert.match(message,/🏭 Produzido: medição física pendente/);
  assert.match(message,/📈 Atingimento: —/);assert.doesNotMatch(message,/Produzido: 0 chapas|Atingimento: 0%/);
  assert.match(message,/⏸️ Paradas: 3 min/);assert.equal(JSON.stringify(snap),before);
});

test('negrito do relatório vai ao Telegram como entidade, sem asteriscos nem parse_mode', async () => {
  const source = '📊 *RELATÓRIO DE PRODUÇÃO*\n▪️ *Peças embaladas*\n  Total: 642 peças\n🟠 *AFASTAMENTOS* — 1 pessoa\n▪️ *Pessoa_Sintética [A]*\n  3 * 4 = 12';
  const rendered = telegramTextEntities(source);
  assert.equal(rendered.text, '📊 RELATÓRIO DE PRODUÇÃO\n▪️ Peças embaladas\n  Total: 642 peças\n🟠 AFASTAMENTOS — 1 pessoa\n▪️ Pessoa_Sintética [A]\n  3 * 4 = 12');
  assert.deepEqual(rendered.entities.map(item => rendered.text.slice(item.offset, item.offset + item.length)), ['RELATÓRIO DE PRODUÇÃO', 'Peças embaladas', 'AFASTAMENTOS', 'Pessoa_Sintética [A]']);
  assert.ok(rendered.entities.every(item => item.type === 'bold'));
  // Mais de 100 trechos: o excedente perde o negrito, mas nunca volta a mostrar asteriscos.
  const many = telegramTextEntities(Array.from({ length: 130 }, (_, n) => `*linha ${n}*`).join('\n'));
  assert.equal(many.entities.length, 100);
  assert.doesNotMatch(many.text, /\*/);
  let payload;
  await sendTelegramPart('123:TEST_ONLY', { chat_id: '-100123' }, source, { transport: async (_url, options) => { payload = JSON.parse(options.body); return response(200, { ok: true, result: { message_id: 7, chat: { id: -100123 } } }); } });
  assert.equal(payload.text, rendered.text);
  assert.deepEqual(payload.entities, rendered.entities);
  assert.equal(payload.parse_mode, undefined);
  const plain = telegramTextEntities('Relatório sem destaque');
  assert.deepEqual(plain, { text: 'Relatório sem destaque', entities: [] });
});
