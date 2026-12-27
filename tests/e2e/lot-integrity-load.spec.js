import { expect, test } from 'playwright/test';
import { choosePcpSector, LSM, pcpFixture, PCP_BATCH, BACKEND_HOSTS, BACKEND_WEBSOCKET } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
test.setTimeout(60_000);
const outsideBatch = '99999999-9999-4999-8999-999999999999';
const catalog = Array.from({ length: 10 }, (_, i) => ({
  id: i === 0 ? PCP_BATCH : `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
  general_lot_code: `SYNTH-${i + 1}`, production_lots: [{ id: `lot-${i}` }],
}));

async function setup(page) {
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    return ['127.0.0.1', 'localhost', 'leoflow.net', ...BACKEND_HOSTS].includes(host)
      ? route.continue() : route.abort();
  });
  await page.routeWebSocket(BACKEND_WEBSOCKET, socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  const state = { calls: [], failCatalog: false, failDetail: false, delay: null };
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop();
    if (!['promob_import_batches', 'get_general_lot_tracking_base', 'get_lot_route_metrics_bundle_v1', 'get_general_lot_tracking'].includes(name)) return route.fallback();
    state.calls.push({ name, args: request.method() === 'POST' ? request.postDataJSON() : null });
    const respond = (data, status = 200, total = 30) => route.fulfill({ status, contentType: 'application/json',
      headers: { 'content-range': `0-9/${total}`, 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(data) }).catch(() => {});
    if (name === 'promob_import_batches') {
      if (url.searchParams.has('general_lot_code')) {
        return respond(url.searchParams.get('general_lot_code').includes('MISSING') ? [] : [{ id: outsideBatch }]);
      }
      if (url.searchParams.has('id')) {
        const id = url.searchParams.get('id').replace('eq.', '');
        return respond(catalog.find(batch => batch.id === id) || { id: outsideBatch, general_lot_code: 'SYNTH-OUTSIDE' });
      }
      if (state.failCatalog) return respond({ code: '57014', message: 'Synthetic timeout' }, 500);
      return respond(catalog);
    }
    if (name === 'get_general_lot_tracking') return respond({ code: '57014', message: 'Unexpected collective forecast' }, 500);
    if (name === 'get_general_lot_tracking_base') {
      if (state.delay) await state.delay;
      if (state.failDetail) return respond({ code: '57014', message: 'Synthetic timeout' }, 500);
      const id = request.postDataJSON().p_batch_id;
      return respond({ general_lots: [{ batch_id: id, general_lot_code: id === outsideBatch ? 'SYNTH-OUTSIDE' : 'SYNTH-1',
        total_pieces: 12, client_lots_count: 0, client_lots: [], stages: [] }], stage_models: [] });
    }
    return respond({ route_progress: null, completion_metrics: null });
  });
  return state;
}

test('catálogo e paginação aparecem sem calcular previsões coletivas', async ({ page }) => {
  const state = await setup(page);
  await page.goto('integridade-lote');
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
  await expect(page.getByText('Página 1 de 3 · 30 lotes')).toBeVisible();
  expect(state.calls.some(call => call.name.startsWith('get_'))).toBe(false);
  let release;
  state.delay = new Promise(resolve => { release = resolve; });
  await page.getByText('SYNTH-1', { exact: true }).click();
  await expect.poll(() => state.calls.filter(call => call.name.startsWith('get_')).length).toBe(2);
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
  release(); state.delay = null;
  await expect(page.getByText('Pedidos do lote SYNTH-1', { exact: true })).toBeVisible();
  await expect(page.getByText('SYNTH-10', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Trocar lote' }).click();
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Fechar seleção' }).click();
  await expect(page.getByText('SYNTH-10', { exact: true })).toHaveCount(0);
});

test('link abre lote fora da primeira página sem consultar outro lote', async ({ page }) => {
  const state = await setup(page);
  await page.goto('integridade-lote?generalLot=SYNTH-OUTSIDE');
  await expect(page.getByText('Pedidos do lote SYNTH-OUTSIDE', { exact: true })).toBeVisible();
  await expect.poll(() => state.calls.filter(call => call.name.startsWith('get_')).length).toBe(2);
  expect(state.calls.filter(call => call.name.startsWith('get_')).every(call => call.args.p_batch_id === outsideBatch)).toBe(true);
});

test('erro não usa previsões antigas, não repete sozinho e Atualizar recupera', async ({ page }) => {
  const state = await setup(page);
  await page.goto('integridade-lote?generalLot=SYNTH-OUTSIDE');
  await expect(page.getByText('Pedidos do lote SYNTH-OUTSIDE', { exact: true })).toBeVisible();
  state.failDetail = true;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(page.getByText('Falha ao carregar os detalhes do lote', { exact: true })).toBeVisible();
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
  await expect(page.getByText('Pedidos do lote SYNTH-OUTSIDE', { exact: true })).toHaveCount(0);
  const calls = state.calls.filter(call => call.name.startsWith('get_')).length;
  await page.waitForTimeout(1500);
  expect(state.calls.filter(call => call.name.startsWith('get_')).length).toBe(calls);
  state.failDetail = false;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(page.getByText('Pedidos do lote SYNTH-OUTSIDE', { exact: true })).toBeVisible();
  expect(state.calls.some(call => call.name === 'get_general_lot_tracking')).toBe(false);
});

test('falha do catálogo não aparece como lista vazia', async ({ page }) => {
  const state = await setup(page); state.failCatalog = true;
  await page.goto('integridade-lote');
  await expect(page.getByText('Falha ao carregar os lotes', { exact: true })).toBeVisible();
  await expect(page.getByText('Nenhum lote ativo foi encontrado.', { exact: true })).toHaveCount(0);
  state.failCatalog = false;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(page.getByText('SYNTH-10', { exact: true })).toBeVisible();
});

test('link sem acesso não abre o primeiro lote como substituto', async ({ page }) => {
  const state = await setup(page);
  await page.goto('integridade-lote?generalLot=SYNTH-MISSING');
  await expect(page.getByText('Lote indisponível neste setor', { exact: true })).toBeVisible();
  expect(state.calls.some(call => call.name.startsWith('get_'))).toBe(false);
});
