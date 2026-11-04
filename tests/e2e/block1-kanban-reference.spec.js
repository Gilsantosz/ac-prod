import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { operationDesignFixture } from './design-operations-fixture';
import { LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
const phase = process.env.LEOFLOW_BLOCK1_PHASE || 'after';
const output = process.env.LEOFLOW_BLOCK1_OUTPUT || '/tmp/leoflow-block1-kanban';
const stages = ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'packaging', 'completed'];
const lots = stages.map((stage, i) => ({ id: `history-${i}`, sector_id: LSM, lot_code: `L${1001 + i}`, current_stage: stage, is_active: true, status: 'in_progress', production_order_id: `history-order-${i}`, ...(i === 0 ? { pcp_import_batch_id: 'history-batch-0', order_number: '2048' } : {}), planned_quantity: 120, product_name: 'Cozinha Completa', started_at: '2026-10-28T10:00:00Z' }));
const orders = lots.map((lot, i) => ({ id: lot.production_order_id, order_number: `${2048 + i}`, customer_name: `Cliente ${['Alpha', 'Beta', 'Gama', 'Delta', 'Ômega', 'Sigma', 'Alfa', 'Zeta'][i]}`, product_name: 'Cozinha Completa', delivery_date: '2026-11-05' }));
const readings = Array.from({ length: 12 }, (_, i) => ({ id: `history-reading-${i}`, lot_id: lots[0].id, tag_value: `123456${String(i).padStart(2, '0')}`, step_name: stages[i % 5], cell_name: ['Corte 01', 'Bordo 01', 'Furação 01', 'Usinagem 01', 'Marcenaria 01'][i % 5], machine_name: ['Serra 01', 'Coladeira 01', 'Furadeira 01', 'CNC 01', 'CNC 02'][i % 5], operator: `Colaborador ${i + 1}`, status: i === 3 ? 'rejected' : 'approved', shift: i % 2 ? '2' : '1', quantity: 1, created_at: `2026-10-${i < 6 ? '28' : '29'}T${String(10 + i % 5).padStart(2, '0')}:30:00Z` }));

async function fixture(page, baseURL, theme) {
  const state = await operationDesignFixture(page, baseURL, theme);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    if (request.method() !== 'GET') return route.fallback();
    const tables = { active_traceability_lots: lots, production_lots: lots, production_orders: orders, pcp_order_load_assignments: [{ batch_id: 'history-batch-0', order_number: '2048', load_code: '00424614' }], production_stage_readings: readings, lot_step_events: [{ id: 'event-start', lot_id: lots[0].id, step_code: 'cut', event_type: 'start', notes: 'Lote iniciado na etapa de Corte.', created_at: '2026-10-28T09:30:00Z', operator: 'Colaborador 01' }] };
    if (!tables[name]) return route.fallback();
    let rows = tables[name].filter(row => [...url.searchParams].every(([key, value]) => !value.startsWith('eq.') || row[key] === undefined || String(row[key]) === value.slice(3)));
    if (name === 'production_stage_readings' && url.searchParams.get('lot_id')?.startsWith('in.')) rows = rows.map(({ shift: _shift, ...row }) => row);
    return route.fulfill({ contentType: 'application/json', headers: { 'content-range': `0-${Math.max(0, rows.length - 1)}/${rows.length}`, 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(rows) });
  });
  return state;
}

for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
  test(`bloco1 histórico Kanban ${width} ${theme}`, async ({ page, baseURL }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    const state = await fixture(page, baseURL, theme), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('rastreabilidade?tab=timeline');
    const catalog = page.locator('.lf-timeline-catalog');
    await expect(catalog.getByRole('button', { name: /L1001/ })).toBeVisible();
    await catalog.getByRole('button', { name: /L1001/ }).click();
    await expect(page.getByRole('table', { name: 'Leituras do lote' })).toBeVisible();
    await mkdir(`${output}/${phase}`, { recursive: true });
    await page.screenshot({ path: `${output}/${phase}/history-${theme}-${width}.png`, fullPage: true });
    if (phase !== 'before') {
      await expect(page.getByRole('tab', { name: 'Visão Geral', exact: true })).toBeVisible();
      await expect(page.getByText('Qtd. planejada', { exact: true })).toBeVisible();
      await expect(page.getByText('120 peças', { exact: true })).toBeVisible();
      await expect(page.getByText('05/11/2026', { exact: true })).toBeVisible();
      await expect(page.getByText('Pedido 2048', { exact: true })).toBeVisible();
      await expect(catalog.getByRole('button', { name: /L1001.*Carga 00424614/ })).toBeVisible();
      await expect(page.getByText('Carga 00424614', { exact: true }).last()).toBeVisible();
      const table = page.getByRole('table', { name: 'Leituras do lote' });
      await expect(table.locator('tbody tr')).toHaveCount(5);
      await page.getByRole('button', { name: /Ver todas as leituras/ }).click();
      await expect(table.locator('tbody tr')).toHaveCount(12);
      await page.getByRole('combobox', { name: 'Turno do histórico' }).selectOption('1');
      await expect(table.locator('tbody tr')).toHaveCount(6);
      await page.getByLabel('Histórico até').fill('2026-10-28');
      await expect(table.locator('tbody tr')).toHaveCount(3);
      await page.getByRole('combobox', { name: 'Turno do histórico' }).selectOption('all');
      await page.getByLabel('Histórico até').fill('2026-11-02');
      await page.getByRole('combobox', { name: 'Turno do histórico' }).selectOption('2');
      await catalog.getByRole('textbox').fill('Beta');
      await expect(catalog.getByRole('button')).toHaveCount(1);
      await catalog.getByRole('button', { name: /L1002/ }).click();
      await expect(page.getByText('Nenhuma coleta registrada para este lote.')).toBeVisible();
      await expect(table).toHaveCount(0);
      await expect(page.getByRole('combobox', { name: 'Turno do histórico' })).toHaveValue('all');
    }
    const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 1);
    expect(errors).toEqual([]);
    expect(state.businessWrites).toEqual([]);
    await writeFile(`${output}/${phase}/history-${theme}-${width}.json`, JSON.stringify({ passed: true, synthetic_backend: true, phase, width, theme, page_errors: errors, business_writes: state.businessWrites, no_overflow: true }, null, 2));
  });
}
