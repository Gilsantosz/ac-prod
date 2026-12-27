import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH, BACKEND_HOSTS, BACKEND_WEBSOCKET } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
test.setTimeout(60_000);
const batches = Array.from({ length: 10 }, (_, i) => ({
  id: i === 0 ? PCP_BATCH : `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
  general_lot_code: `SYNTH-${i + 1}`, production_lots: [{ id: `lot-${i}` }],
}));

async function setup(page) {
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    return ['127.0.0.1', 'localhost', 'leoflow.net', ...BACKEND_HOSTS].includes(host) ? route.continue() : route.abort();
  });
  await page.routeWebSocket(BACKEND_WEBSOCKET, socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  const state = { calls: [], failDetails: false, failCatalog: false, delay: null };
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop();
    if (!['promob_import_batches', 'get_general_lot_tracking_base', 'get_lot_route_metrics_bundle_v1', 'get_general_lot_tracking_bundle_v1'].includes(name)) return route.fallback();
    state.calls.push(name);
    const respond = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: {
      'content-range': '0-9/20', 'access-control-expose-headers': 'content-range',
    }, body: JSON.stringify(data) }).catch(() => {});
    if (name === 'promob_import_batches') {
      if (state.failCatalog) return respond({ code: '57014', message: 'Synthetic failure' }, 500);
      const id = url.searchParams.get('id')?.replace('eq.', '');
      return respond(id ? batches.find(b => b.id === id) : batches);
    }
    const args = request.postDataJSON();
    const batch = batches.find(b => b.id === args.p_batch_id);
    if (name === 'get_general_lot_tracking_bundle_v1') return respond({ code: '57014' }, 500);
    if (name === 'get_general_lot_tracking_base') {
      if (state.delay) await state.delay;
      return respond({ general_lots: [{ batch_id: batch.id, general_lot_code: batch.general_lot_code,
        total_pieces: 12, client_lots_count: 1, client_lots: [], stages: [] }], stage_models: [] });
    }
    if (state.failDetails) return respond({ code: '57014', message: 'Synthetic statement timeout' }, 500);
    return respond({ route_progress: { batch_id: batch.id, batch_stages: [{ stage_code: 'cut', stage_label: 'Corte', required_pieces: 12, completed_pieces: 4 }], lot_stages: {} },
      completion_metrics: { batch_summary: { total_pieces: 12, ready_for_separation_pieces: 4, total_operations: 12, completed_operations: 4 }, lot_summaries: {} } });
  });
  return state;
}

for (const width of [1600, 390]) {
  test(`catálogo ${width} aparece antes da previsão e consulta somente o lote aberto`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const state = await setup(page);
    let release;
    state.delay = new Promise(resolve => { release = resolve; });
    await page.goto('acompanhamento-lotes');
    await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
    await expect.poll(() => state.calls.filter(n => n.startsWith('get_')).length).toBe(2);
    expect(state.calls).not.toContain('get_general_lot_tracking_bundle_v1');
    release(); state.delay = null;
    await expect(page.getByText('Tempo aprendido por etapa', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Atualizar', exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

test('erro de detalhe não trava o catálogo, não repete sozinho e Atualizar recupera', async ({ page }) => {
  const state = await setup(page); state.failDetails = true;
  await page.goto('acompanhamento-lotes');
  await expect(page.getByText('Falha ao consultar os detalhes. Atualize para tentar novamente.')).toBeVisible();
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
  const reads = state.calls.filter(n => n.startsWith('get_')).length;
  await page.waitForTimeout(1200);
  expect(state.calls.filter(n => n.startsWith('get_')).length).toBe(reads);
  state.failDetails = false;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(page.getByText('Tempo aprendido por etapa', { exact: true })).toBeVisible();
  await expect(page.getByText('Falha ao consultar os detalhes. Atualize para tentar novamente.')).toHaveCount(0);
  expect(state.calls.filter(n => n === 'get_lot_route_metrics_bundle_v1')).toHaveLength(2);
});

test('erro no catálogo é distinto de vazio e permite nova tentativa', async ({ page }) => {
  const state = await setup(page); state.failCatalog = true;
  await page.goto('acompanhamento-lotes');
  await expect(page.getByText(/Falha ao consultar lotes/)).toBeVisible();
  expect(state.calls.filter(n => n.startsWith('get_'))).toEqual([]);
  state.failCatalog = false;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
  await expect(page.getByText(/Falha ao consultar lotes/)).toHaveCount(0);
});
