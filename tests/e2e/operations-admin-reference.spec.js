import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';

const phase = process.env.DESIGN_QA_PHASE || 'after';
const out = `docs/design-revision/evidence/operations-admin/${phase}`;
const lotId = '99999999-9999-4999-8999-999999999999';
const lot = { id: lotId, lot_id: lotId, lot_code: 'PED-SINT-101', order_number: '101', customer_name: 'Cliente sintético', status: 'in_progress', pcp_import_batch_id: PCP_BATCH, total_pieces: 4, ready_for_separation_pieces: 1, progress_percent: 25, stages: [{ stage_code: 'cut', stage_label: 'Corte', stage_order: 1, required_pieces: 4, completed_pieces: 4, progress_percent: 100 }, { stage_code: 'joinery', stage_label: 'Marcenaria', stage_order: 5, required_pieces: 4, completed_pieces: 1, progress_percent: 25 }] };
const pieces = ['Lateral direita', 'Prateleira', 'Porta', 'Fundo'].map((name, i) => ({ id: `piece-${i}`, piece_uid: `1234567${i}`, traceability_code: `1234567${i}`, piece_name: name, lot_id: lotId, lot_code: lot.lot_code, customer_name: lot.customer_name, order_number: '101', pcp_import_batch_id: PCP_BATCH, current_stage: ['joinery', 'joinery', 'cut', 'separation'][i], status: i === 1 ? 'blocked' : 'in_progress', completed_steps: i === 3 ? ['cut', 'joinery'] : ['cut'], route_steps: ['cut', 'joinery', 'separation'], material: 'MDF Branco', color: 'Branco', width: 450, height: 720, thickness: 18, created_at: '2026-11-02T10:00:00Z', updated_at: '2026-11-02T10:00:00Z' }));
const templates = [{ id: 'route-1', name: 'Rota MDF sintética', description: 'Corte, bordo e marcenaria', product_type: 'standard', material: 'MDF 18mm', active: true, requires_final_inspection: true }, { id: 'route-2', name: 'Rota especial pausada', description: 'Produção sob medida', product_type: 'special_joinery', material: 'MDF 25mm', active: false }];
const steps = [{ id: 'cut', code: 'cut', name: 'Corte', sequence: 1 }, { id: 'edge', code: 'edge', name: 'Bordo', sequence: 2 }, { id: 'joinery', code: 'joinery', name: 'Marcenaria', sequence: 3 }];

async function install(page) {
  const blocked = [];
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    const reply = data => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(data) ? `0-${Math.max(0, data.length - 1)}/${data.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(data) });
    if (name === 'current_profile_has_global_cell_access') return reply(false);
    if (name === 'promob_import_batches') { const batch = { id: PCP_BATCH, general_lot_code: 'LOTE-SINT-01', production_archived: false, production_lots: [{ id: lotId }] }; return reply(request.headers().accept?.includes('object+json') ? batch : [batch]); }
    if (name === 'get_general_lot_tracking_base' || name === 'get_general_lot_tracking') return reply({ generated_at: '2026-11-02T10:00:00Z', general_lots: [{ batch_id: PCP_BATCH, general_lot_code: 'LOTE-SINT-01', total_pieces: 4, client_lots_count: 1, progress_percent: 25, ready_for_separation_pieces: 1, stages: lot.stages, client_lots: [lot] }], stage_models: [] });
    if (name === 'get_lot_route_metrics_bundle_v1') return reply({ route_progress: null, completion_metrics: null });
    if (name === 'calcular_integridade_do_lote') return reply({ success: true, lot_id: lotId, total_pieces: 4, approved_pieces: 1, pending_pieces: 3, blocked_pieces: 1, rejected_pieces: 0, rework_pieces: 0, replacement_pieces: 0, integrity_percent: 25, has_open_replacements: false, has_open_reworks: false, can_close: false });
    if (['production_pieces', 'active_traceability_pieces'].includes(name)) {
      let rows = pieces;
      if (url.searchParams.get('current_stage')?.startsWith('in.')) rows = rows.filter(row => row.current_stage === 'joinery');
      return reply(rows);
    }
    if (name === 'production_lots') return reply([lot]);
    if (name === 'route_templates') return reply(templates);
    if (name === 'routing_steps') return reply(steps);
    if (name === 'route_template_steps') return reply(steps.slice(0, 2).map((step, i) => ({ id: `ts-${i}`, route_template_id: 'route-1', step_code: step.code, sequence: i + 1, required: true, can_skip: false })));
    if (['production_events', 'production_stage_readings', 'production_collection_events'].includes(name)) return reply([]);
    if (['authorize_special_release', 'process_production_reading'].includes(name) || ['PATCH', 'DELETE'].includes(request.method())) { blocked.push({ name, method: request.method() }); return route.fulfill({ status: 409, body: '{}' }); }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  return blocked;
}

for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) test(`operations admin reference ${phase} ${width} ${theme}`, async ({ page }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width, height: 1000 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = [], captures = [];
  page.on('pageerror', error => errors.push(error.message));
  const blocked = await install(page);
  await mkdir(out, { recursive: true });
  async function shot(name) { await page.waitForTimeout(350); const path = `${out}/${name}-${width}-${theme}.png`; await page.screenshot({ path, fullPage: true, animations: 'disabled' }); const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth); expect(scrollWidth).toBeLessThanOrEqual(width + 1); captures.push({ name, path, scrollWidth }); }
  await page.goto('marcenaria'); await page.getByRole('button', { name: /PED-SINT-101/ }).waitFor(); await shot('joinery-queue');
  await page.getByRole('button', { name: /PED-SINT-101/ }).click(); await page.getByText('Lateral direita', { exact: true }).waitFor(); await shot('joinery-selected');
  await page.getByLabel('Buscar peça', { exact: true }).fill('Prateleira'); await shot('joinery-search'); await expect(page.getByText('Lateral direita', { exact: true })).toHaveCount(0);
  if (phase === 'after') { await page.getByLabel('Buscar lote da Marcenaria').fill('inexistente'); await expect(page.getByText('Nenhum lote corresponde à busca.')).toBeVisible(); await expect(page.getByText('Lote PED-SINT-101', { exact: true })).toBeVisible(); }
  await page.goto('rotas-produtivas'); await page.getByText('Rota MDF sintética', { exact: true }).waitFor(); await shot('routes-list');
  await page.getByText('Rota MDF sintética', { exact: true }).first().click(); await page.getByText('Fluxo de Etapas Produtivas', { exact: true }).waitFor(); await shot('routes-selected');
  if (phase === 'after') await page.getByRole('button', { name: 'Editar roteiro Rota MDF sintética', exact: true }).click();
  else await page.getByText('Rota MDF sintética', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]').getByRole('button').first().click();
  await page.getByText('Editar Roteiro', { exact: true }).waitFor(); await shot('routes-edit'); await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  if (phase === 'after') { await page.getByLabel('Buscar roteiro produtivo').fill('pausada'); await expect(page.getByRole('button', { name: 'Selecionar roteiro Rota especial pausada', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Selecionar roteiro Rota MDF sintética', exact: true })).toHaveCount(0); }
  const orderDetails = page.getByRole('button', { name: /^(Ver|Recolher) detalhes do pedido PED-SINT-101$/ });
  await page.goto('integridade-lote'); await expect(orderDetails).toBeVisible(); await shot('integrity-overview');
  await orderDetails.click(); await page.getByRole('tab', { name: 'Integridade do Lote', exact: true }).waitFor(); await shot('integrity-detail');
  await page.getByRole('tab', { name: 'Peças Fora de Fluxo', exact: true }).click(); await shot('integrity-flow');
  await page.getByRole('tab', { name: 'Auditoria de Logs', exact: true }).click(); await shot('integrity-audit');
  if (phase === 'after') {
    await page.getByLabel('Buscar cliente ou pedido na integridade').fill('inexistente');
    await expect(page.getByText(/Nenhum pedido corresponde aos filtros/)).toBeVisible();
    const filters = page.getByRole('button', { name: 'Filtros', exact: true });
    await filters.click();
    await expect(filters).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
    await expect(orderDetails).toBeVisible();
    await expect(orderDetails).toHaveAttribute('aria-expanded', 'true');
  }
  expect(errors).toEqual([]); expect(blocked).toEqual([]);
  await writeFile(`${out}/results-${width}-${theme}.json`, JSON.stringify({ phase, width, theme, captures, errors, blocked }, null, 2));
});
