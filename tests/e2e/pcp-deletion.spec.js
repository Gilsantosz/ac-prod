import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';
test.use({ serviceWorkers: 'block' });
test.setTimeout(60000);

async function setup(page, mode, { failStorage = false, rpcError = false } = {}) {
  // Every remote request is mocked. Only the local development server is real.
  await page.route('**/*', route => ['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const fixture = await pcpFixture(page);
  const state = { deleted: false, files: [], storageCalls: 0, rpcCalls: 0, failStorage };
  await page.route('**://*.supabase.co/**', async route => {
    const req = route.request();const name = new URL(req.url()).pathname.split('/').pop();
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (name === 'delete_promob_import_batch') {
      state.rpcCalls++;
      if (rpcError) return json({ message: 'Exclusão sintética negada', code: '42501' }, 403);
      state.deleted = mode === 'hard_deleted';
      if (state.deleted) state.files = [{ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', batch_id: PCP_BATCH, bucket_id: 'pcp-piece-images', storage_path: `${PCP_BATCH}/synthetic.bmp` }];
      return json({ success: true, mode, batch_id: PCP_BATCH, cleanup_queued: state.files.length });
    }
    if (name === 'list_pcp_storage_cleanup') return json(state.files);
    if (name === 'confirm_pcp_storage_cleanup') { state.files = [];return json(0); }
    if (req.url().includes('/storage/v1/object/') && req.method() === 'DELETE') {
      state.storageCalls++;
      return state.failStorage ? json({ error: 'offline', message: 'Falha sintética do Storage' }, 503) : json([]);
    }
    if (name === 'promob_import_batches' && state.deleted) return json([]);
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  await page.goto('pcp?tab=history');
  await expect(page.locator(`#btn-delete-${PCP_BATCH}`)).toBeVisible();
  return { state, fixture };
}
async function confirm(page) {
  await page.locator(`#btn-delete-${PCP_BATCH}`).click();
  await expect(page.getByText(/histórico, o original e as imagens serão preservados/)).toBeVisible();
  await page.getByLabel('Sua Senha de Confirmação').fill('SyntheticFixture123!');
  await page.getByRole('button', { name: 'Confirmar Exclusão', exact: true }).click();
}

test('PCP deletion: cancellation explains preserved history and never calls Storage', async ({ page }) => {
  const { state } = await setup(page, 'cancelled_preserving_history');await confirm(page);
  await expect(page.getByText(/Lote cancelado\. As coletas já realizadas/)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);expect(state.storageCalls).toBe(0);expect(state.rpcCalls).toBe(1);
  await expect(page.locator(`#btn-delete-${PCP_BATCH}`)).toBeVisible();
});
test('PCP deletion: failed Storage stays visible after reload and retry finishes cleanup', async ({ page }) => {
  const { state } = await setup(page, 'hard_deleted', { failStorage: true });await confirm(page);
  await expect(page.getByText(/Lote excluído\. A remoção dos arquivos e imagens está pendente/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Concluir limpeza de arquivos', exact: true })).toBeVisible();
  await page.reload();await expect(page.getByRole('button', { name: 'Concluir limpeza de arquivos', exact: true })).toBeVisible();
  state.failStorage = false;await page.getByRole('button', { name: 'Concluir limpeza de arquivos', exact: true }).click();
  await expect(page.getByText('Limpeza dos arquivos e imagens concluída.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Concluir limpeza de arquivos', exact: true })).toHaveCount(0);
  expect(state.rpcCalls).toBe(1);expect(state.storageCalls).toBe(2);
});
test('PCP deletion: RPC failure keeps dialog and lot intact without destructive fallback', async ({ page }) => {
  const { state, fixture } = await setup(page, 'hard_deleted', { rpcError: true });await confirm(page);
  await expect(page.getByText(/Falha ao excluir importação: Exclusão sintética negada/)).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();expect(state.storageCalls).toBe(0);
  expect(fixture.requests.some(req => req.method === 'DELETE')).toBe(false);
});
