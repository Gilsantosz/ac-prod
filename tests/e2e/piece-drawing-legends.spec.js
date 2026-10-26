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
  await page.setViewportSize({ width, height: 900 });
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const state = await pcpFixture(page); await choosePcpSector(page, LSM);
  const record = { id: PCP_BATCH, general_lot_code: '15967', file_name: 'PCP sintético.csv' };
  const piece = { id: '11111111-2222-4333-8444-555555555555', is_active: true, sector_id: LSM,
    pcp_import_batch_id: PCP_BATCH, traceability_code: '10126531', general_lot_code: '15967', order_number: '146805',
    piece_name: description, length: 210, width: 540, thickness: 15, quantity: 1, material: 'MDF OFF WHITE SUAVE',
    route_steps: ['cut', 'edge', 'drill'], completed_steps: [] };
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
  const bounds = await dialog.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
  expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.y + bounds.height).toBeLessThanOrEqual(901);
  if (process.env.LEOFLOW_LABEL_OUTPUT) {
    await fs.promises.mkdir(process.env.LEOFLOW_LABEL_OUTPUT, { recursive: true });
    await page.screenshot({ path: `${process.env.LEOFLOW_LABEL_OUTPUT}/desenho-ampliado-${width}.png` });
  }
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Detalhes da peça' })).toBeVisible();
  expect(state.mutations).toHaveLength(0);
});
