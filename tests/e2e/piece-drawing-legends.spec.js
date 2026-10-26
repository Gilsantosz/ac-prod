import { test, expect } from 'playwright/test';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';
import { decodeMonoBmp, traceDiagram } from '../../src/lib/pcpDiagram.mjs';

test.use({ serviceWorkers: 'block' });
const fixture = JSON.parse(fs.readFileSync(new URL('../pcp-images/diagram-fixtures.json', import.meta.url)))[0];
const bmp = gunzipSync(Buffer.from(fixture.bmp_gzip_base64, 'base64'));
const image = decodeMonoBmp(bmp.buffer.slice(bmp.byteOffset, bmp.byteOffset + bmp.byteLength));
const vector = traceDiagram(image);
const description = 'BASE SUPERIOR COM NOME EXTENSO OFF WHITE SUAVE';

for (const width of [1280, 390]) test(`desenho inteiro e ampliação legível ${width}`, async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width, height: 900 });
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const state = await pcpFixture(page); await choosePcpSector(page, LSM);
  const record = { id: PCP_BATCH, general_lot_code: '15967', file_name: 'PCP sintético.csv' };
  const piece = { id: '11111111-2222-4333-8444-555555555555', is_active: true, sector_id: LSM,
    pcp_import_batch_id: PCP_BATCH, traceability_code: '10126531', general_lot_code: '15967', order_number: '146805',
    piece_name: description, length: 210, width: 540, thickness: 15, quantity: 1, material: 'MDF OFF WHITE SUAVE',
    machining_side_a: 'BAS00271586A', machining_side_b: 'BAS00271586B', route_steps: ['cut', 'edge', 'drill'], completed_steps: [] };
  const cells = Array(33).fill(''); cells[5] = '210'; cells[6] = '540'; cells[11] = description; cells[23] = 'DESENHO.BMP';
  await page.route('**/storage/v1/object/**', route => route.fulfill({ contentType: 'image/bmp', body: bmp }));
  await page.route('**/rest/v1/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'get_general_lot_consultation_v1') return json({ version: 1, complete: true, found: true,
      sector_id: LSM, batch_id: PCP_BATCH, as_of: new Date().toISOString(), record, lots: [], orders: [],
      batches: [record], pieces: [piece], piece_count: 1 });
    if (name === 'list_order_consultation_lots_v1') return json([{ kind: 'general_lot', id: PCP_BATCH, code: '15967' }]);
    if (name === 'get_external_packaging_v1') return json({ batch_id: PCP_BATCH, latest: null, history: [], selection: null });
    if (name === 'pcp_import_rows') return json([{ batch_id: PCP_BATCH, barcode_normalized: piece.traceability_code, raw_cells: cells }]);
    if (name === 'pcp_piece_images') return json([{ id: 'image-1', batch_id: PCP_BATCH, file_key: 'DESENHO.BMP', storage_path: 'fixture/DESENHO.BMP' }]);
    return route.fallback();
  });
  await page.goto(`consulta-pedidos?kind=general_lot&id=${PCP_BATCH}`);
  await page.getByRole('button', { name: 'Ver detalhes da peça 10126531', exact: true }).click();
  const preview = page.getByRole('img', { name: 'Desenho real da peça importado no PCP', exact: true });
  await expect(preview).toHaveAttribute('viewBox', `0 0 ${vector.width} ${vector.height}`);
  // Verify the complete lower legend's actual traced pixels, not only a caption.
  const expectedPath = vector.rects.map(([x,y,w,h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');
  await expect(preview.locator('path')).toHaveAttribute('d', expectedPath);
  await page.getByRole('button', { name: 'Ampliar desenho', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Desenho completo da peça' });
  await expect(dialog).toBeVisible();
  const expanded = dialog.getByRole('img', { name: 'Desenho ampliado com todas as legendas do PCP' });
  await expect(expanded.locator('path')).toHaveAttribute('d', expectedPath);
  await expect(dialog.getByText(description, { exact: false })).toBeVisible();
  await expect.poll(async () => {
    const bounds = await dialog.boundingBox();
    return bounds.x >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y >= 0 && bounds.y + bounds.height <= 901;
  }).toBe(true);
  if (process.env.LEOFLOW_LABEL_OUTPUT) {
    await fs.promises.mkdir(process.env.LEOFLOW_LABEL_OUTPUT, { recursive: true });
    await page.screenshot({ path: `${process.env.LEOFLOW_LABEL_OUTPUT}/desenho-ampliado-${width}.png` });
  }
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Detalhes da peça' })).toBeVisible();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Relatório PDF da peça', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  if (process.env.LEOFLOW_LABEL_OUTPUT) await download.saveAs(`${process.env.LEOFLOW_LABEL_OUTPUT}/relatorio-com-desenho-${width}.pdf`);
  expect(state.mutations).toHaveLength(0);
});

for (const width of [1280, 390]) test(`etiqueta do produto TAMB do CSV sem vínculo físico ${width}`, async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width, height: 900 });
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const state = await pcpFixture(page); await choosePcpSector(page, LSM);
  const record = { id: PCP_BATCH, general_lot_code: '15940', file_name: 'PCP sintético.csv' };
  const importId = '12345678-1234-4234-8234-123456789012';
  const item = { source_row: 16, source_quantity: 1, source_identifier: '', source_machining: 'TAMB01.00014226',
    source_description: 'TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO', source_customer: 'CLIENTE DE TESTE',
    order_number: '146572', lot_code: '15940', match_method: 'order_scope', physical_piece_ids: [], physical_root_piece_ids: [] };
  const selection = { import_id: importId, state: 'completed', file_name: '15940.csv', missing_count: 0,
    missing_piece_ids: [], missing_root_piece_ids: [], source_items: [item], source_items_complete: true,
    source_row_count: 1, declared_missing_quantity: 1, external_missing_count: 1, order_scope_missing_count: 1, outside_pcp_missing_count: 0 };
  await page.route('**/rest/v1/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'get_general_lot_consultation_v1') return json({ version: 1, complete: true, found: true,
      sector_id: LSM, batch_id: PCP_BATCH, as_of: new Date().toISOString(), record, lots: [], orders: [], batches: [record], pieces: [], piece_count: 0 });
    if (name === 'list_order_consultation_lots_v1') return json([{ kind: 'general_lot', id: PCP_BATCH, code: '15940' }]);
    if (name === 'get_external_packaging_v1') return json({ batch_id: PCP_BATCH, active: { id: importId, file_name: '15940.csv', declared_missing_quantity: 1 }, latest: null, history: [], rows: [], selection });
    return route.fallback();
  });
  await page.goto(`consulta-pedidos?kind=general_lot&id=${PCP_BATCH}&source=pcp`);
  await page.getByRole('button', { name: 'Ver detalhes da peça TAMB01.00014226 · linha 16', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Esquema ilustrativo do produto do CSV' })).toBeVisible();
  await page.getByRole('button', { name: 'Imprimir etiqueta', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Conferir etiquetas dos produtos do CSV' });
  await expect(review.getByLabel('Comprimento do item TAMB01.00014226')).toHaveValue('1436');
  await expect(review.getByLabel('Largura do item TAMB01.00014226')).toHaveValue('215');
  await expect(review.getByLabel('Espessura do item TAMB01.00014226')).toHaveValue('42');
  await expect(review.getByRole('button', { name: 'Gerar etiquetas conferidas' })).toBeDisabled();
  if (process.env.LEOFLOW_LABEL_OUTPUT) await page.screenshot({ path: `${process.env.LEOFLOW_LABEL_OUTPUT}/revisao-csv-${width}.png` });
  await review.getByRole('checkbox', { name: /Conferi os produtos e as medidas/ }).check();
  const popupEvent = page.waitForEvent('popup');
  // Headless Chromium downloads the blob PDF instead of displaying its viewer.
  const pdfEvent = popupEvent.then(popup => popup.waitForEvent('download'));
  await review.getByRole('button', { name: 'Gerar etiquetas conferidas' }).click();
  const pdf = await pdfEvent;
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  if (process.env.LEOFLOW_LABEL_OUTPUT) await pdf.saveAs(`${process.env.LEOFLOW_LABEL_OUTPUT}/etiqueta-csv-browser-${width}.pdf`);
  await expect(page.getByText(/1 etiqueta\(s\) vetorial/).first()).toBeVisible();
  expect(state.mutations).toHaveLength(0);
});
