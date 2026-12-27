import { expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
import { localNetworkFence } from './page-interactivity-fixture';
import { TEST_BATCH_A, batchManifest, batchPart, singleSourceMetrics } from '../admin-completion-metrics/partition-fixtures.mjs';

export const PRODUCTIVITY_DATE = '2026-10-31';
export const productivityCells = ['Embalagem', 'Montagem', 'Pintura', 'Usinagem'].map((name, index) => ({
  id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, name, active: true,
}));
const produced = [620, 410, 180, 30], targets = [800, 500, 250, 50];
const entries = productivityCells.map((cell, index) => ({ id: `reference-production-${index}`, date: PRODUCTIVITY_DATE,
  cell: cell.name, shift: index === 2 ? '2º Turno' : '1º Turno', hour: `${8 + index * 2}:00`,
  metric_unit: 'pieces', produced: produced[index], pieces_quantity: produced[index], target: targets[index],
  downtime: [5, 5, 4, 4][index], scrap: 0, source: 'collector', entry_mode: 'scan', approval_status: 'valid',
  created_at: `${PRODUCTIVITY_DATE}T12:00:00Z`, ...(index === 0 ? { pcp_import_batch_id: 'reference-lot-0' } : {}),
}));
// Fluxo dos lotes (faixa de lotes, roteiro por pedido e Modo TV): 1001 e 1002 em produção, 1003 na fila do corte.
const stage = (code, required, completed, replacement = 0) => ({ stage_code: code, required_pieces: required, completed_pieces: completed, replacement_pending_pieces: replacement });
export const referenceLots = [800, 600, 400].map((total, index) => ({ batch_id: `reference-lot-${index}`, code: String(1001 + index), total_parts: total,
  completed_parts: [620, 410, 0][index], pending_parts: total - [620, 410, 0][index], progress_percent: [77.5, 68.33, 0][index],
  total_operations: total, completed_operations: [620, 410, 0][index], customers_count: 2, created_at: `2026-10-2${7 + index}T12:00:00Z` }));
const orderStages = { 'reference-lot-0': { 'reference-order-1': [stage('cut', 500, 500), stage('drill', 500, 500), stage('separation', 500, 300), stage('packaging', 500, 100)],
  'reference-order-2': [stage('cut', 300, 300), stage('drill', 300, 280, 4), stage('separation', 300, 0), stage('packaging', 300, 0)] },
'reference-lot-1': { 'reference-order-3': [stage('cut', 400, 400), stage('drill', 400, 400), stage('separation', 400, 0), stage('packaging', 400, 0)],
  'reference-order-4': [stage('cut', 200, 200), stage('drill', 200, 90), stage('separation', 200, 0), stage('packaging', 200, 0)] },
'reference-lot-2': { 'reference-order-5': [stage('cut', 400, 0), stage('drill', 400, 0), stage('separation', 400, 0), stage('packaging', 400, 0)] } };
const batchStages = orders => ['cut', 'drill', 'separation', 'packaging'].map(code => { const rows = Object.values(orders).flat().filter(row => row.stage_code === code);
  return stage(code, rows.reduce((sum, row) => sum + row.required_pieces, 0), rows.reduce((sum, row) => sum + row.completed_pieces, 0), rows.reduce((sum, row) => sum + row.replacement_pending_pieces, 0)); });
export const referenceRoutes = Object.fromEntries(Object.entries(orderStages).map(([id, orders]) => [id, { batch_id: id, batch_stages: batchStages(orders), lot_stages: orders }]));
const referenceOrders = Object.entries(orderStages).flatMap(([batch, orders]) => Object.keys(orders).map(id => ({ id, lot_code: `L-${id.slice(-1)}`,
  order_number: String(147000 + Number(id.slice(-1))), customer_name: `Cliente ${id.slice(-1)}`, pcp_import_batch_id: batch })));
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: {
  'content-range': Array.isArray(body) ? body.length ? `0-${body.length - 1}/${body.length}` : '*/0' : '0-0/1',
  'access-control-expose-headers': 'content-range',
}, body: JSON.stringify(body) });

export async function productivityReferenceFixture(page, baseURL) {
  await page.clock.setFixedTime(new Date(`${PRODUCTIVITY_DATE}T12:00:00Z`));
  const fence = await localNetworkFence(page, baseURL);
  const state = await pcpFixture(page);
  state.allowed = state.allowed.map(sector => sector.id === LSM ? { ...sector, cells: productivityCells } : sector);
  const profile = { id: '00000000-0000-4000-8000-000000000001', email: 'admin.fixture@example.test',
    name: 'Administrador de teste', role: 'admin', active: true, permissions: {}, dashboard_layout: null };
  const preferenceWrites = [], businessWrites = [], requests = [];
  const audit = { pieces: 0, revision: 0, timeoutOnce: false };
  const auditManifest = args => batchManifest({ from: args.p_from, to: args.p_to, sectorId: LSM,
    batchIds: audit.pieces && args.p_to === PRODUCTIVITY_DATE ? [TEST_BATCH_A] : [], revision: audit.revision });
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop();
    const args = request.method() === 'POST' || request.method() === 'PATCH' ? request.postDataJSON() : {};
    requests.push({ name, method: request.method(), scope: request.headers()['x-client-info'] });
    if (name === 'profiles') {
      if (request.method() === 'PATCH') {
        expect(Object.keys(args)).toEqual(['dashboard_layout']);
        preferenceWrites.push(structuredClone(args.dashboard_layout));
        profile.dashboard_layout = args.dashboard_layout;
      }
      return json(route, request.headers().accept?.includes('object+json') ? profile : [profile]);
    }
    if (name === 'cells') return json(route, productivityCells);
    if (name === 'production_entries') {
      if (url.searchParams.get('select') === 'date') return json(route, [{ date: PRODUCTIVITY_DATE }]);
      const dates = url.searchParams.getAll('date');
      return json(route, entries.filter(row => dates.every(value => value.startsWith('gte.') ? row.date >= value.slice(4) : value.startsWith('lte.') ? row.date <= value.slice(4) : value.startsWith('eq.') ? row.date === value.slice(3) : true)));
    }
    if (name === 'production_daily_goals') return json(route, Number(url.searchParams.get('offset')) > 0 ? [] : productivityCells.map((cell, index) => ({
      id: `reference-goal-${index}`, date: '2026-01-01', cell_name: cell.name, metric_unit: 'pieces',
      shift: index === 2 ? '2º Turno' : '1º Turno', target: targets[index], capacity: targets[index] + 100,
    })));
    if (name === 'workday_calendar') return json(route, [{ id: 'reference-saturday-shift', date: PRODUCTIVITY_DATE, cell: null, shift: null, is_workday: true }]);
    if (['quality_nonconformities', 'quality_actions', 'occurrences'].includes(name)) return json(route, []);
    if (name === 'promob_import_batches') return json(route, [800, 600, 400].map((total, index) => ({ id: `reference-lot-${index}`,
      general_lot_code: String(1001 + index), status: 'processed', total_parts: total, completed_parts: [620, 410, 180][index],
      pending_parts: total - [620, 410, 180][index], total_operations: total, completed_operations: [620, 410, 180][index],
      progress_percent: [77.5, 68.33, 45][index], client_lots_count: 1, customers_count: 1, created_at: `${PRODUCTIVITY_DATE}T12:00:00Z`,
    })));
    if (name === 'get_dashboard_external_completion_manifest_v2') {
      if (audit.timeoutOnce && args.p_to === PRODUCTIVITY_DATE) {
        audit.timeoutOnce = false;
        return json(route, { code: '57014', message: 'canceling statement due to statement timeout' }, 500);
      }
      return json(route, auditManifest(args));
    }
    if (name === 'get_dashboard_external_completion_batch_v2') {
      const manifest = auditManifest(args);
      const metrics = singleSourceMetrics({ from: manifest.from, to: manifest.to, sectorId: LSM, entries: [
        { id: 'audit-piece-count', source: 'official_missing_csv', date: PRODUCTIVITY_DATE, hour: '15:00', cell: 'Embalagem',
          process_step: 'packing', metric_unit: 'pieces', produced: audit.pieces, pieces_quantity: audit.pieces, is_additive: true },
      ] });
      return json(route, batchPart(manifest, TEST_BATCH_A, metrics));
    }
    if (name === 'get_shift_center_summary_v1') return json(route, { version: 1, date: PRODUCTIVITY_DATE, as_of: `${PRODUCTIVITY_DATE}T12:00:00Z`, lots: referenceLots,
      replacements: { open: 1, delayed: 0, oldest_at: `${PRODUCTIVITY_DATE}T10:00:00Z`, by_lot: [{ general_lot_code: '1001', lot_code: 'L-2', order_number: '147002',
        customer_name: 'Cliente 2', open: 1, oldest_at: `${PRODUCTIVITY_DATE}T10:00:00Z` }], by_cell: [{ cell: 'Usinagem', open: 1 }] },
      quality: { open: 0, critical: 0, overdue: 0 }, collection: [], downtime: { occurrences: 0, occurrence_minutes: 0, entries_with_downtime: 4, entry_minutes: 18 } });
    if (name === 'get_lot_route_stage_progress') return json(route, referenceRoutes[args.p_batch_id] || { batch_id: args.p_batch_id, batch_stages: [], lot_stages: {} });
    if (name === 'production_lots' && url.searchParams.get('select')?.includes('pcp_import_batch_id')) return json(route, referenceOrders);
    if (name === 'production_pieces' && url.searchParams.get('select')?.includes('current_stage')) return json(route, []);
    if (name === 'get_shift_machine_status_v1') return json(route, { version: 1, date: PRODUCTIVITY_DATE, machines: [], events: [], downtimes: [] });
    if (name === 'get_dashboard_external_completion_metrics_v1') return json(route, { version: 1, entries: [], cutting: [], coverage: {}, warnings: [] });
    if (name === 'get_production_refresh_revision_v1') return json(route, {
      version: 1, sector_id: LSM, enabled: true, tables: { promob_import_batches: String(audit.revision) },
    });
    if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/') && !['GET', 'HEAD'].includes(request.method())) {
      businessWrites.push({ name, method: request.method() });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic reference fixture rejects business writes.' }) });
    }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  return { state, profile, preferenceWrites, businessWrites, requests, fence, audit };
}
