import { test, expect } from 'playwright/test';
import { readFile } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
// Desenhos sintéticos do repositório: dois lidos e um com medidas que não batem com o desenho.
const samples = [
  { code: '10139376', file: 'GAV00329397A', dims: [350, 152, 15] },
  { code: '10138495', file: 'FUN00096107A', dims: [2180, 620, 6] },
  { code: '10223109', file: 'LAT00223109A', dims: [900, 152, 15], fixture: '10139376' },
];

async function install(page) {
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const state = { downloads: [], writes: [], workers: [], errors: [] };
  page.on('worker', worker => state.workers.push(worker.url()));
  page.on('pageerror', error => state.errors.push(error.message));
  await pcpFixture(page); await choosePcpSector(page, LSM);
  const bytes = Object.fromEntries(await Promise.all(samples.map(async s => [s.file, await readFile(`tests/fixtures/piece-reconstruction/${s.fixture || s.code}.bmp`)])));
  await page.route('**://*.supabase.co/**', async route => {
    const req = route.request(), url = new URL(req.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    const json = (data, headers = {}) => route.fulfill({ contentType: 'application/json', headers, body: JSON.stringify(data) });
    if (url.pathname.includes('/storage/v1/')) {
      const file = Object.keys(bytes).find(key => url.pathname.endsWith(`${key}.bmp`));
      state.downloads.push({ path: url.pathname, sector: req.headers()['x-client-info'] });
      return file ? route.fulfill({ contentType: 'image/bmp', body: bytes[file] }) : route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' }) });
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method()) && url.pathname.includes('/rest/') && !url.pathname.includes('/rpc/')) state.writes.push(name);
    if (name === 'promob_import_batches' && url.searchParams.get('select') === 'id,created_at') return json([{ id: PCP_BATCH, created_at: '2026-12-01T10:00:00Z' }]);
    if (name === 'pcp_piece_images' && req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-range': `*/${samples.length}`, 'access-control-expose-headers': 'content-range' }, body: '' });
    if (name === 'pcp_piece_images') return json(samples.map((s, i) => ({ id: `i${i}`, file_key: `${s.file}.BMP`, storage_path: `${PCP_BATCH}/${s.file}.bmp`, sha256: `h${i}` })));
    if (name === 'pcp_import_rows') return json(samples.map((s, i) => ({ id: `r${i}`, barcode_normalized: s.code, f: String(s.dims[0]), g: String(s.dims[1]), h: String(s.dims[2]), x: `${s.file}.bmp`, img: null, nx: null })));
    if (name === 'production_pieces' && url.searchParams.get('pcp_import_batch_id')) return json(samples.map((s, i) => ({ id: `p${i}`, traceability_code: s.code, piece_name: `Peça ${s.code}`, description: '',
      width: s.dims[0], height: s.dims[1], length: s.dims[1], thickness: s.dims[2], updated_at: '2026-12-01T10:00:00Z' })));
    return route.fallback();
  });
  return state;
}

for (const width of [1440, 390]) test(`conferência dos desenhos no navegador ${width}`, async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width, height: 900 });
  const state = await install(page);
  await page.goto('pcp?tab=drawings');
  const tab = page.getByRole('navigation', { name: 'Seções do PCP' }).getByRole('button', { name: /Conferir desenhos/ });
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Iniciar conferência' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado' })).toBeVisible({ timeout: 60000 });
  await expect(page.getByText(/^3 de 3 desenhos · lotes 1 de 1/)).toBeVisible();
  const totals = page.locator('dl');
  await expect(totals).toContainText('Conferidos3');
  await expect(totals).toContainText('Lidos2');
  await expect(totals).toContainText('Não lidos1');
  await expect(page.getByRole('listitem').filter({ hasText: 'leitura: unavailable — Proporção do desenho diverge das medidas do PCP.' })).toContainText('1');
  expect(state.workers.filter(url => url.includes('drawingAudit.worker'))).not.toHaveLength(0);
  expect(state.downloads).toHaveLength(3);
  expect(state.downloads.every(item => item.sector?.includes(LSM))).toBe(true);
  expect(state.writes).toEqual([]);
  expect(state.errors).toEqual([]);
  for (const name of ['Copiar relatório', 'Baixar prancha (PNG)', 'Baixar tudo (.zip)']) {
    const button = page.getByRole('button', { name });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar prancha (PNG)' }).click();
  expect((await download).suggestedFilename()).toMatch(/^conferencia-desenhos-\d{12}\.png$/);
  const zip = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar tudo (.zip)' }).click();
  expect((await zip).suggestedFilename()).toMatch(/\.zip$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
