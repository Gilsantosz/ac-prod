import { expect, test } from 'playwright/test';
import { writeFile } from 'node:fs/promises';
import { pageInteractivityFixture } from './page-interactivity-fixture';
import { choosePcpSector, CS, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });

const DAY = '2026-11-17';
const uuid = (number, sector = LSM) => `${sector === CS ? '22222222' : '11111111'}-1111-4111-8111-${String(number).padStart(12, '0')}`;
const stage = (code, required, completed) => ({ stage_code: code, required_pieces: required,
  completed_pieces: completed, replacement_pending_pieces: 0 });
const respond = (route, data) => route.fulfill({ status: 200, contentType: 'application/json',
  headers: { 'access-control-expose-headers': 'content-range',
    'content-range': Array.isArray(data) ? (data.length ? `0-${data.length - 1}/${data.length}` : '*/0') : '0-0/1' },
  body: JSON.stringify(data) });

// Real App, Router, providers and queries. Supabase and WebSockets are fenced
// by pageInteractivityFixture: all identities/data below are synthetic.
async function fixture(page, baseURL) {
  page.setDefaultTimeout(15_000);
  await page.clock.install({ time: new Date(`${DAY}T12:00:00Z`) });
  const base = await pageInteractivityFixture(page, baseURL, { selectSector: false });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  base.allowed.splice(0, base.allowed.length, ...base.allowed.map(sector => ({ ...sector, cells: sector.id === LSM
    ? [{ id: uuid(101), name: 'Corte', active: true }, { id: uuid(102), name: 'Borda', active: true }]
    : sector.cells })));
  const state = { requests: [], routes: [], pending: new Set(), active: new Map(), maxActive: 0, hold: true, phase: 'initial', errors: [] };
  page.on('pageerror', error => state.errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname.endsWith('.supabase.co')) {
      state.pending.add(request);
      state.requests.push({ name: url.pathname.split('/').pop(),
        sector: request.headers()['x-client-info']?.replace('acprod-workspace/1/', ''), phase: state.phase });
    }
  });
  page.on('requestfinished', request => state.pending.delete(request));
  page.on('requestfailed', request => {
    state.pending.delete(request);
    const pending = state.active.get(request);
    if (pending) { pending.aborted = true; pending.release(); state.active.delete(request); }
  });
  state.releaseAll = () => {
    state.hold = false;
    for (const pending of state.active.values()) pending.release();
  };
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const name = url.pathname.split('/').pop();
    const sector = request.headers()['x-client-info']?.replace('acprod-workspace/1/', '') || LSM;
    const args = request.method() === 'POST' ? request.postDataJSON() : {};
    const cells = sector === CS ? ['Corte CS'] : ['Corte', 'Borda'];
    if (name === 'get_shift_machine_status_v1') return respond(route, { version: 1, date: DAY, machines: [], events: [], downtimes: [] });
    if (name === 'production_entries') return respond(route, cells.map((cell, index) => ({
      id: uuid(200 + index, sector), date: DAY, created_at: `${DAY}T11:00:00Z`, shift: '1º Turno', cell,
      hour: '08:00', produced: sector === CS ? 90 : index ? 40 : 60, metric_unit: 'pieces',
      approval_status: 'valid', entry_mode: 'manual', source: 'manual', process_step: index ? 'edge' : 'cut',
    })));
    if (name === 'production_daily_goals') return respond(route, cells.map((cell, index) => ({
      id: uuid(300 + index, sector), date: '2026-01-01', cell_name: cell, shift: '1º Turno', metric_unit: 'pieces', target: 100, capacity: 100,
    })));
    if (name === 'workday_calendar') return respond(route, [{ id: uuid(400, sector), date: DAY, cell: null, shift: null, is_workday: true }]);
    if (name === 'get_shift_center_summary_v1') return respond(route, {
      version: 1, date: DAY, as_of: `${DAY}T12:00:00Z`,
      lots: Array.from({ length: 9 }, (_, index) => ({ batch_id: uuid(index + 1, sector), code: `${sector === CS ? 'CS-' : ''}${16001 + index}`,
        total_parts: 100, completed_parts: 0, total_operations: 200, completed_operations: 0, customers_count: 2 })),
      replacements: { open: 3, delayed: 1, oldest_at: `${DAY}T08:00:00Z`, by_lot: [], by_cell: [] },
      quality: { open: 0, critical: 0, overdue: 0 },
      collection: cells.map(cell => ({ cell, readings: 12, blocked: 0, last_at: `${DAY}T11:55:00Z` })),
      downtime: { occurrences: 0, occurrence_minutes: 0, entries_with_downtime: 0, entry_minutes: 0 },
    });
    if (name === 'production_lots') {
      const batchId = url.searchParams.get('pcp_import_batch_id')?.replace('eq.', '');
      return respond(route, ['A', 'B'].map((order, index) => ({ id: uuid(501 + index, sector), pcp_import_batch_id: batchId,
        lot_code: `PEDIDO-${order}`, order_number: `PEDIDO-${order}`, customer_name: `Cliente sintético ${order}` })));
    }
    if (['get_lot_route_stage_progress', 'get_lot_route_metrics_bundle_v1'].includes(name)) {
      const index = Number(args.p_batch_id?.slice(-12));
      const item = { sector, id: args.p_batch_id, index, phase: state.phase, endpoint: name, startedAt: Date.now(), aborted: false };
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      state.routes.push(item);
      state.active.set(request, { ...item, release });
      state.maxActive = Math.max(state.maxActive, state.active.size);
      try {
        if (state.hold) await gate;
        else await new Promise(resolve => setTimeout(resolve, 160));
        if (request.failure()) { item.aborted = true; return; }
        const data = { batch_id: args.p_batch_id,
          batch_stages: [stage('cut', 100, sector === CS ? 100 : index * 10), stage('edge', 100, sector === CS ? 100 : index * 5)],
          lot_stages: index === 9 ? { [uuid(501, sector)]: [stage('cut', 60, 60), stage('edge', 60, 30)],
            [uuid(502, sector)]: [stage('cut', 40, 30), stage('edge', 40, 15)] } : {} };
        await respond(route, name === 'get_lot_route_metrics_bundle_v1' ? { route_progress: data, completion_metrics: {} } : data);
      } catch (error) {
        if (!request.failure()) throw error;
        item.aborted = true;
      } finally {
        item.finishedAt = Date.now();
        state.active.delete(request);
      }
      return;
    }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  await expect(page.getByRole('heading', { name: 'Painéis de Produtividade', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toBeEnabled();
  // Let the initial Dashboard reads and shared recovery finish before measuring
  // another page. The source page's startup must not count as Central traffic.
  // The recovery re-reads cells only when its revision check lands after the
  // cells query mounted, so wait for the check and for a quiet network instead
  // of a fixed number of cells reads.
  await expect.poll(() => state.requests.some(row => row.name === 'cells')
    && state.requests.some(row => row.name === 'get_production_refresh_revision_v1')).toBe(true);
  let seen = -1;
  await expect.poll(() => {
    const quiet = state.pending.size === 0 && state.requests.length === seen;
    seen = state.requests.length;
    return quiet;
  }, { intervals: [750], timeout: 15_000 }).toBe(true);
  return { ...base, ...state, state };
}

async function openCentral(page) {
  const sidebar = page.getByRole('complementary', { name: 'Navegação principal' });
  await page.mouse.move(700, 180);
  await sidebar.hover();
  const group = sidebar.getByRole('button', { name: 'Gestão', exact: true });
  if (await group.getAttribute('aria-expanded') === 'false') await group.click();
  await sidebar.getByRole('link', { name: /^Central do turno$/i }).click();
  await expect(page.getByRole('heading', { name: 'Central do Turno', exact: true })).toBeVisible();
}

const routeKpi = page => page.getByRole('region', { name: 'Indicadores do turno' }).getByRole('link', { name: /Roteiro concluído/ });
const metaKpi = page => page.getByRole('region', { name: 'Metas por unidade' });

test('Central usa o setor validado, mostra indicadores antes dos 9 roteiros e limita também a renovação a 2 HTTP', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const fixtureState = await fixture(page, baseURL), { state } = fixtureState;
  const before = state.requests.length;
  const started = Date.now();
  try {
    await openCentral(page);
    await expect(metaKpi(page)).toContainText('50%');
    await expect(page.getByRole('list', { name: 'Células do turno' }).getByRole('listitem')).toHaveCount(2);
    const overviewMs = Date.now() - started;
    await expect.poll(() => state.active.size).toBe(2);
    expect(state.routes).toHaveLength(2);
    expect(state.routes.every(row => !row.finishedAt)).toBe(true);
    const openingReads = state.requests.slice(before);
    const duplicatedContext = openingReads.filter(row => ['get_sector_access_status_v1', 'list_sectors_v1', 'cells'].includes(row.name));
    expect(duplicatedContext).toEqual([]);
    expect(state.routes.every(row => row.endpoint === 'get_lot_route_stage_progress')).toBe(true);

    // Choosing a still queued lot moves it ahead without opening a third slot.
    await page.getByLabel('Lote', { exact: true }).selectOption(uuid(9));
    expect(state.active.size).toBe(2);
    [...state.active.values()][0].release();
    await expect.poll(() => state.routes.length).toBe(3);
    expect(state.routes[2].id).toBe(uuid(9));
    state.releaseAll();
    await expect.poll(() => state.routes.filter(row => row.finishedAt).length).toBe(9);
    await expect(routeKpi(page)).toContainText('67,5%');
    const completedMs = Date.now() - started;
    const readsBeforeFilters = state.routes.length;
    await page.getByLabel('Pedido', { exact: true }).selectOption(uuid(502));
    await expect(routeKpi(page)).toContainText('56,3%');
    await page.getByLabel('Célula', { exact: true }).selectOption('Borda');
    await expect(routeKpi(page)).toContainText('37,5%');
    await expect(metaKpi(page)).toContainText('40%');
    await page.getByRole('button', { name: /Limpar filtros/ }).click();
    await expect(routeKpi(page)).toContainText('37,5%');
    await expect(routeKpi(page)).toContainText('675 de 1.800 peças-etapa');
    expect(state.routes).toHaveLength(readsBeforeFilters);

    // All queries are now cached: the old growing window unleashed all nine
    // on the 5-minute refresh. Keep them pending to observe actual HTTP slots.
    state.hold = true; state.phase = 'periodic-refresh';
    await page.clock.fastForward(5 * 60_000 + 1_000);
    await expect.poll(() => state.routes.filter(row => row.phase === 'periodic-refresh').length).toBe(2);
    await expect(metaKpi(page)).toContainText('50%');
    await expect(routeKpi(page)).toContainText('675 de 1.800 peças-etapa');
    state.releaseAll();
    await expect.poll(() => state.routes.filter(row => row.phase === 'periodic-refresh' && row.finishedAt).length).toBe(9);
    expect(state.maxActive).toBe(2);
    await expect(routeKpi(page)).toContainText('37,5%');

    // Manual refresh still renews only the chosen route, preserving filters.
    await page.getByLabel('Lote', { exact: true }).selectOption(uuid(9));
    state.phase = 'manual-refresh';
    await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await expect.poll(() => state.routes.filter(row => row.phase === 'manual-refresh').length).toBe(1);
    await expect(routeKpi(page)).toContainText('67,5%');
    await expect(page.getByLabel('Lote', { exact: true })).toHaveValue(uuid(9));
    expect(state.routes.filter(row => row.phase === 'manual-refresh').map(row => row.id)).toEqual([uuid(9)]);
    expect(fixtureState.businessWrites).toEqual([]);
    expect(fixtureState.blocked.filter(row => row.origin !== 'https://fonts.googleapis.com')).toEqual([]);
    expect(state.errors).toEqual([]);
    const evidence = { notes: 'Synthetic isolated browser timings, not production latency or capacity. All Supabase calls intercepted; no database writes.',
      overviewMs, nineRoutesReadyMs: completedMs, heldRouteResponsesAtOverview: 2, blockedExternalRequests: fixtureState.blocked,
      openingRequests: openingReads.map(row => row.name), duplicatedContextRequests: duplicatedContext.length,
      routeRequests: state.routes.length, maxConcurrentRouteHttp: state.maxActive,
      requestsByPhase: Object.fromEntries(['initial', 'periodic-refresh', 'manual-refresh'].map(phase => [phase, state.routes.filter(row => row.phase === phase).length])) };
    const path = testInfo.outputPath('shift-center-synthetic-loading.json');
    await writeFile(path, JSON.stringify(evidence, null, 2));
    await testInfo.attach('shift-center-synthetic-loading', { path, contentType: 'application/json' });
  } finally { state.releaseAll(); }
});

test('trocar setor cancela a fila antiga e não reapresenta seus lotes ou indicadores', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const fixtureState = await fixture(page, baseURL), { state } = fixtureState;
  try {
    await openCentral(page);
    await expect(metaKpi(page)).toContainText('50%');
    await expect.poll(() => state.routes.filter(row => row.sector === LSM).length).toBe(2);
    await choosePcpSector(page, CS);
    await expect(page.locator('.lf-shift-subtitle')).toContainText('CS');
    await expect(metaKpi(page)).toContainText('90%');
    await expect(page.getByRole('list', { name: 'Células do turno' })).toContainText('Corte CS');
    await expect(page.getByRole('list', { name: 'Células do turno' })).not.toContainText('Borda');
    await expect.poll(() => state.routes.filter(row => row.sector === CS).length).toBe(2);
    state.releaseAll();
    await expect.poll(() => state.routes.filter(row => row.sector === CS && row.finishedAt).length).toBe(9);
    expect(state.routes.filter(row => row.sector === LSM)).toHaveLength(2);
    await expect(routeKpi(page)).toContainText('100%');
    await expect(routeKpi(page)).toContainText('1.800 de 1.800 peças-etapa');
    await expect(page.getByLabel('Lote', { exact: true }).locator('option')).toHaveCount(10);
    await expect(page.getByLabel('Lote', { exact: true })).toHaveText(/CS-16001/);
    expect(state.errors).toEqual([]);
    expect(fixtureState.businessWrites).toEqual([]);
    expect(fixtureState.blocked.filter(row => row.origin !== 'https://fonts.googleapis.com')).toEqual([]);
  } finally { state.releaseAll(); }
});
