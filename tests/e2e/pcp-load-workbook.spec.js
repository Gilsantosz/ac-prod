import { expect, test } from 'playwright/test';
import { utils, write } from 'xlsx';
import { choosePcpSector, LSM, PCP_BATCH, pcpFixture, pcpTsv } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });

function loadFile(rows) {
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([['Pedido', 'Lote', 'Carga'], ...rows]), 'Pedidos');
  return { name: 'Cargas sintéticas.xlsm', mimeType: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    buffer: write(workbook, { type: 'buffer', bookType: 'xlsm' }) };
}

test('exibe a prévia opcional do plano e vincula depois pelo Histórico com confirmação explícita', async ({ page }) => {
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  const writes = [];
  await page.route(/\/rpc\/get_pcp_load_order_numbers_v1(?:\?|$)/, route => route.fulfill({ json: [
    { order_number: 'DEMO-26001' }, { order_number: 'DEMO-26002' },
  ] }));
  await page.route('**/rpc/apply_pcp_load_workbook_v1', route => {
    writes.push({ body: route.request().postDataJSON(), scope: route.request().headers()['x-client-info'] });
    return route.fulfill({ json: 1 });
  });

  await page.goto('pcp');
  await page.locator('input[type=file][accept^=".xlsx"]').setInputFiles({
    name: 'Plano_DEMO_1.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(pcpTsv(1)),
  });
  await page.getByLabel('Planilha de carga', { exact: true }).setInputFiles(loadFile([
    ['DEMO-26001', 'DEMO-1', '004'], ['FORA', 'DEMO-1', '009'],
  ]));
  await expect(page.getByText('1 pedido(s) do plano · 1 sem correspondência.')).toBeVisible();
  expect(writes).toHaveLength(0);

  await page.goto('pcp/historico');
  await page.getByRole('button', { name: 'Vincular cargas do lote DEMO-423649' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vincular cargas ao lote DEMO-423649' });
  await dialog.getByLabel('Planilha de carga', { exact: true }).setInputFiles(loadFile([
    ['DEMO-26001', 'DEMO-423649', '004'], ['FORA', 'DEMO-423649', '009'],
  ]));
  await expect(dialog.getByText('1 pedido(s) do lote · 1 sem correspondência.')).toBeVisible();
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Vincular cargas', exact: true }).click();
  await expect(dialog.getByText('1 pedido(s) com carga atualizada.')).toBeVisible();
  expect(writes).toEqual([{ scope: `acprod-workspace/1/${LSM}`, body: {
    p_batch_id: PCP_BATCH, p_lot: 'DEMO-423649', p_rows: [{ order: 'DEMO-26001', load: '004' }],
  } }]);
});
