import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
const phase = process.env.CONSULTATION_BLOCK_PHASE || 'after';
const directory = `docs/design-block1/consultation/${phase}`;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const batches = [1, 2, 3].map(n => ({ id: id(800 + n), general_lot_code: String(16000 + n), file_name: `Cliente sintético ${n} · plano_${16000 + n}.csv` }));
const rows = ['PAINEL TAMBURATO', 'PAILEO', 'PAINEL EDI', 'PAINEL FRONTAL'].map((name, index) => ({
  id: id(900 + index), piece_uid: String(16001001 + index), traceability_code: String(16001001 + index),
  piece_name: name, description: name, environment: ['Sala', 'Dormitório', 'Cozinha', 'Sala'][index],
  length: [1250, 900, 1200, 1400][index], width: [600, 420, 400, 1300][index], thickness: index ? 18 : 36,
  material: 'MDF Branco', color: 'Branco', quantity: 1, is_active: true, status: index === 2 ? 'completed' : 'in_progress',
  current_stage: index === 2 ? 'separation' : 'joinery', route_steps: ['cut', 'edge', 'joinery'], completed_steps: index === 2 ? ['cut', 'edge', 'joinery'] : ['cut'],
  lot_id: id(850), production_order_id: id(860), pcp_import_batch_id: batches[0].id, order_number: '2048', customer_name: 'Cliente sintético 1',
}));

async function install(page) {
  const writes = [], loads = [], catalog = [];
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop();
    if (name === 'record_client_activity_v1') return route.fallback();
    const json = data => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(data) ? `0-${Math.max(0, data.length - 1)}/${data.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: request.method() === 'HEAD' ? '' : JSON.stringify(data) });
    if (url.pathname.includes('/rpc/') && !/^(get_|can_|list_|read_|search_|has_|is_)/.test(name) || !url.pathname.includes('/rpc/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push({ name, method: request.method() });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic visual fixture blocks writes' }) });
    }
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'can_request_consultation_replacements_v1') return json(true);
    if (name === 'list_order_consultation_lots_v1') { catalog.push(request.postDataJSON()); return json(batches.map(batch => ({ kind: 'general_lot', id: batch.id, code: batch.general_lot_code, context: batch.file_name, created_at: '2026-11-02T09:00:00Z' }))); }
    if (name === 'get_general_lot_consultation_v1') {
      const batch = batches.find(item => item.id === request.postDataJSON().p_batch_id) || batches[0]; loads.push(batch.id);
      const pieces = rows.map(piece => ({ ...piece, pcp_import_batch_id: batch.id, customer_name: `Cliente sintético ${batches.indexOf(batch) + 1}` }));
      return json({ version: 1, complete: true, found: true, sector_id: LSM, batch_id: batch.id, as_of: '2026-11-02T09:00:00Z', record: batch,
        lots: [{ id: id(850), lot_code: '2048', customer_name: pieces[0].customer_name, order_number: '2048', production_order_id: id(860), pcp_import_batch_id: batch.id }], pieces,
        orders: [{ id: id(860), order_number: '2048', customer_name: pieces[0].customer_name }], batches: [batch], piece_count: pieces.length });
    }
    if (['get_external_packaging_v1', 'get_external_packaging_status_v2'].includes(name)) {
      const batchId = request.postDataJSON().p_batch_id;
      const active = { id: id(950), batch_id: batchId, state: 'completed', file_name: 'faltantes_lote16001.csv', created_at: '2026-11-02T09:00:00Z', total: 4, declared_missing_quantity: 2, source_row_count: 2, missing_count: 2, completion_count: 2, conflict_count: 0, invalid_count: 0 };
      return json({ sector_id: LSM, batch_id: batchId, lot_code: batches.find(item => item.id === batchId)?.general_lot_code, can_mutate: true, active, latest: active, selection: null, history: [active], rows: [], has_more: false });
    }
    if (name === 'production_lots' || name === 'production_pieces') return json([]);
    return route.fallback();
  });
  return { writes, loads, catalog };
}

for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']]) test(`bloco1 consulta ${phase} ${width} ${theme}`, async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width, height: 1100 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const state = await install(page);
  await page.goto(`consulta-pedidos?kind=general_lot&id=${batches[0].id}`);
  await page.getByRole('heading', { name: 'Lote 16001', exact: true }).waitFor();
  await page.getByText('PAINEL TAMBURATO', { exact: true }).first().waitFor();
  await page.getByRole('checkbox', { name: 'Selecionar peça 16001001', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Selecionar peça 16001002', exact: true }).check();
  await mkdir(directory, { recursive: true });
  await page.locator('[data-app-scroll]').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: `${directory}/consultation-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
  const content = page.getByTestId('order-consultation-page');
  const height = await content.evaluate(node => node.scrollHeight);
  await page.setViewportSize({ width, height: height + 120 });
  await page.locator('[data-app-scroll]').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }));
  await content.screenshot({ path: `${directory}/content-${width}-${theme}.png`, animations: 'disabled' });
  await page.setViewportSize({ width, height: 1100 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const composition = await content.evaluate(node => Object.fromEntries(['block1-search-band', 'block1-ongoing-panel', 'block1-target-panel', 'block1-csv-panel', 'block1-categories', 'block1-piece-toolbar'].map(name => [name, Math.round(node.querySelector(`.${name}`)?.getBoundingClientRect().height || 0)])));
  if (phase === 'after') {
    if (width === 1440) { expect(composition['block1-piece-toolbar']).toBeLessThanOrEqual(110); expect(composition['block1-ongoing-panel']).toBeLessThanOrEqual(170); }
    if (width === 1440) {
      const lookupWidths = await page.locator('.block1-search-band').evaluate(node => [...node.querySelectorAll('form > label, form > button, .block1-quick-select')].map(control => Math.round(control.getBoundingClientRect().width)));
      expect(lookupWidths).toEqual([240, 220, 134, 288]);
    }
    const documentActions = page.getByRole('button', { name: 'Mais ações do lote', exact: true });
    await documentActions.click();
    await expect(page.getByRole('button', { name: 'Imprimir PDF', exact: true })).toBeVisible();
    const documentMenu = page.locator('.block1-target-controls .block1-action-menu-content');
    const menuBox = await documentMenu.boundingBox();
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(documentActions).toBeFocused();
    const statistics = page.getByRole('group', { name: 'Estatísticas do arquivo vigente' });
    await expect(statistics).toContainText('2Faltantes declarados');
    await expect(statistics).toContainText('2Registros do arquivo');
    await expect(statistics).toContainText('2Complemento do PCP');
    await expect(statistics).toContainText('0Pendências');
    const more = page.getByRole('button', { name: 'Mais ações da seleção', exact: true });
    await more.click();
    await expect(page.getByRole('button', { name: 'Baixar etiquetas selecionadas', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Imprimir PDF da seleção', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '4 item(ns) selecionado(s)' })).toBeVisible();
    await page.getByRole('button', { name: 'Limpar seleção', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Selecionar peça 16001001', exact: true })).not.toBeChecked();
    await page.getByRole('button', { name: 'Selecionar página', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Selecionar peça 16001004', exact: true })).toBeChecked();
    await page.getByLabel('Sentido do rolo na Zebra', { exact: true }).selectOption('tall');
    await expect(page.getByLabel('Sentido do rolo na Zebra', { exact: true })).toHaveValue('tall');
    await page.screenshot({ path: `${directory}/selection-actions-${width}-${theme}.png`, animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await expect(page.getByRole('button', { name: 'Baixar etiquetas selecionadas', exact: true })).not.toBeVisible();
    const ongoing = page.getByRole('region', { name: 'Lotes em andamento', exact: true });
    await expect(ongoing).toBeVisible();
    await expect(ongoing.getByRole('button', { name: 'Lote 16001 · em visualização', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const next = ongoing.getByRole('button', { name: 'Lote 16002', exact: true });
    await expect(next).toBeVisible();
    await expect(ongoing).toContainText('Cliente sintético 1');
    await next.click();
    await expect(page.getByRole('heading', { name: 'Lote 16002', exact: true })).toBeVisible();
    await expect(ongoing.getByRole('button', { name: 'Lote 16002 · em visualização', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(state.loads).toEqual([batches[0].id, batches[1].id]);
    await ongoing.getByRole('button', { name: 'Lote 16002 · em visualização', exact: true }).click();
    expect(state.loads).toHaveLength(2);
    await expect(page.getByRole('status').filter({ hasText: '0 item(ns) selecionado(s)' })).toBeVisible();
    await page.getByRole('button', { name: 'Organizar cards', exact: true }).click();
    await page.getByRole('dialog', { name: 'Organizar cards da consulta', exact: true }).getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Conciliar faltantes por CSV', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Conciliar faltantes por CSV', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  expect(state.writes).toEqual([]); expect(errors).toEqual([]);
  await writeFile(`${directory}/receipt-${width}-${theme}.json`, JSON.stringify({ phase, width, theme, contentHeight: height, composition, loads: state.loads, catalogReads: state.catalog.length, writes: state.writes, errors }, null, 2));
});
