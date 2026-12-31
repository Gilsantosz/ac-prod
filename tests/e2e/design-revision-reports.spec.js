import { test, expect } from 'playwright/test';
import { batchManifest } from '../admin-completion-metrics/partition-fixtures.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { localNetworkFence } from './page-interactivity-fixture';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

const DATE = '2026-10-31';
const phase = process.env.DESIGN_CAPTURE_PHASE || 'after';
const output = `docs/design-revision/evidence/reports-${phase}`;
const names = ['Corte LSM', 'Bordo', 'Furação', 'Usinagem', 'Marcenaria', 'Separação', 'Embalagem'];
const cells = names.map((name, i) => ({ id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, name, active: true, hours: 8 }));
const entries = Array.from({ length: 15 }, (_, day) => cells.map((cell, i) => ({
  id: `entry-${day}-${i}`, date: `2026-10-${String(31 - day).padStart(2, '0')}`,
  created_at: '2026-10-31T08:00:00Z', cell: cell.name, shift: '1º Turno', hour: `${8 + i}:00`,
  produced: 80 + i * 17, pieces_quantity: 80 + i * 17, target: 150, capacity: 180,
  metric_unit: 'pieces', scrap: i, downtime: 5 + i, source: 'collector', entry_mode: 'scan', approval_status: 'valid',
}))).flat();
const json = (route, body) => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(body) ? `0-${Math.max(0, body.length - 1)}/${body.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(body) });

async function setup(page, baseURL) {
  await page.clock.setFixedTime(new Date(`${DATE}T12:00:00Z`));
  await localNetworkFence(page, baseURL);
  const state = await pcpFixture(page);
  state.allowed = state.allowed.map(sector => sector.id === LSM ? { ...sector, cells } : sector);
  const writes = [];
  await page.route('**/functions/v1/telegram-reports', async route => {
    const body = route.request().postDataJSON();
    if (body.action !== 'history') { writes.push({ name: 'telegram-reports', action: body.action }); return json(route, { success: false }); }
    const byCell = cells.map((cell, i) => ({ id: cell.id, cell: cell.name, metric_unit: 'pieces', unitLabel: 'peças', target: 150, capacity: 180, realized: 80 + i * 17, entries: 1, comparable: true, efficiencyTarget: (80 + i * 17) / 150 * 100, differenceTarget: 80 + i * 17 - 150, downtime: 5 + i }));
    const realized = byCell.reduce((sum, row) => sum + row.realized, 0);
    const total = { downtime: 56 };
    const totals = { metric_unit: 'pieces', unitLabel: 'peças', realized, target: 1050, capacity: 1260, entries: 7, comparable: true, efficiencyTarget: realized / 1050 * 100, differenceTarget: realized - 1050, downtime: 56 };
    return json(route, { success: true, run: { id: 'synthetic-saved', report_snapshot: { reportId: 'synthetic-saved', revision: 1, productiveDate: DATE, generatedAt: `${DATE}T18:00:00Z`, timezone: 'America/Sao_Paulo', sector: { id: LSM, name: 'LSM' }, filters: { cells: [], shifts: ['1º Turno'] }, period: { from: DATE, to: DATE }, coverage: { complete: true }, summary: { total, totalsByUnit: [totals], byCell, byShift: [{ ...totals, id: 'synthetic-shift', shift: '1º Turno' }], shifts: ['1º Turno'], matrixByCell: byCell.map(row => ({ ...row, total: row, shifts: { '1º Turno': row } })) } } }, deliveries: [{ telegram_parts: [{ index: 0, text: 'Relatório sintético preservado para conferência visual. Nenhuma mensagem foi enviada.', state: 'sent' }] }] });
  });
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const name = url.pathname.split('/').pop();
    const args = request.method() === 'POST' ? request.postDataJSON() : {};
    if (name === 'cells') return json(route, cells);
    if (name === 'production_entries') {
      if (url.searchParams.get('select') === 'date') return json(route, [{ date: DATE }]);
      const constraints = url.searchParams.getAll('date');
      const filtered = entries.filter(row => constraints.every(value => value.startsWith('gte.') ? row.date >= value.slice(4) : value.startsWith('lte.') ? row.date <= value.slice(4) : value.startsWith('eq.') ? row.date === value.slice(3) : true));
      return json(route, filtered);
    }
    if (name === 'production_daily_goals') return json(route, cells.map((cell, i) => ({ id: `goal-${i}`, cell_name: cell.name, metric_unit: 'pieces', target: 150, capacity: 180, shift: '1º Turno', date: '2026-01-01' })));
    if (name === 'workday_calendar') return json(route, []);
    if (name === 'manual_daily_report_v1') {
      if (args.p_body) { writes.push({ name, args }); return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Design fixture is read only.' }) }); }
      return json(route, { sector_id: LSM, date: args.p_date, report: null, revision: 0, can_write: true, cells, machines: [], people: [{ employee_id: 'synthetic-person', name: 'Pessoa sintética', cell_name: 'Embalagem', shift: '1º Turno' }], leaves: [], supervisors: [{ name: 'Responsável sintético' }], preferences: {} });
    }
    if (name === 'production_lots') return json(route, [{ id: 'synthetic-lot-1', lot_code: 'LOTE-SINTÉTICO-001', current_stage: 'Usinagem', status: 'in_progress', progress_percent: 68, production_orders: { order_code: 'PED-SINTÉTICO-001', customer_name: 'Cliente sintético' } }]);
    if (['quality_nonconformities', 'quality_actions', 'occurrences', 'report_recipients', 'work_calendars'].includes(name)) return json(route, []);
    if (name === 'report_jobs' && request.method() !== 'GET') return json(route, { id: 'synthetic-report', ...args });
    if (['ai_requests', 'ai_audit_logs', 'ai_system_logs', 'system_audit_logs'].includes(name) && request.method() !== 'GET') return json(route, { id: 'synthetic-audit' });
    if (name === 'get_dashboard_external_completion_manifest_v2') return json(route, batchManifest({ from: args.p_from, to: args.p_to, sectorId: LSM, batchIds: [] }));
    if (name === 'get_dashboard_external_completion_metrics_v1') return json(route, { version: 1, entries: [], cutting: [], coverage: {}, warnings: [] });
    if (name === 'get_mes_dashboard_summary_v1') return json(route, { complete: true, groups: [] });
    if (name === 'get_production_refresh_revision_v1') return json(route, { version: 1, sector_id: LSM, enabled: false, tables: {} });
    if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push({ name, method: request.method() });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Design fixture is read only.' }) });
    }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  return { writes };
}

for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) test(`report compositions ${phase} ${width} ${theme}`, async ({ page, baseURL }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const { writes } = await setup(page, baseURL);
  await mkdir(output, { recursive: true });
  const shots = [];
  const capture = async name => {
    await page.locator('h1').first().waitFor();
    await page.evaluate(() => document.querySelectorAll('[data-app-scroll], main, .overflow-y-auto').forEach(element => { element.scrollTop = 0; }));
    if (name.includes('manual')) {
      const target = name === 'manual-import' ? page.getByRole('button', { name: 'Importar imagem ou mensagem', exact: true }) : page.getByRole('heading', { name: /^(Relatório de produção manual|Prévia do relatório manual|Mensagem pronta)$/ }).first();
      await target.evaluate(element => { const main = document.querySelector('[data-app-scroll]'); main.scrollTop += element.getBoundingClientRect().top - main.getBoundingClientRect().top - 18; });
    }
    if (name === 'ai-preview' && phase === 'before') await page.getByText('Leitura operacional', { exact: true }).scrollIntoViewIfNeeded();
    if (['dashboard', 'tv', 'reports-production', 'reports-trend', 'oee', 'daily-summary', 'ai-preview'].includes(name)) await page.waitForTimeout(1300);
    await page.screenshot({ path: `${output}/${name}-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name).toBe(true);
    shots.push(name);
    const detail = name === 'daily-manual' ? phase === 'before' ? page.getByRole('heading', { name: /Coladeira/ }).first() : page.getByRole('heading', { name: 'Lançamento de produção por seção e máquina', exact: true }) : name === 'manual-preview' ? page.getByRole('region', { name: 'Prévia do relatório manual', exact: true }) : null;
    if (detail && await detail.count()) {
      await detail.evaluate(element => { const main = document.querySelector('[data-app-scroll]'); main.scrollTop += element.getBoundingClientRect().top - main.getBoundingClientRect().top - 18; });
      await page.screenshot({ path: `${output}/${name}-detail-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
      shots.push(`${name}-detail`);
    }
  };
  if (process.env.DESIGN_CAPTURE_ONLY === 'manual-detail') {
    await page.goto(`resumo-diario?date=${DATE}`);
    await expect(page.locator('[data-kpi="Atingimento"]')).toBeVisible();
    await page.getByRole('button', { name: 'Relatar produção manual', exact: true }).click();
    await page.getByLabel('Supervisor do relatório manual', { exact: true }).fill('Responsável sintético');
    await page.getByLabel('Peças embaladas · 1º Turno', { exact: true }).fill('120');
    await capture('daily-manual');
    expect(writes).toEqual([]); expect(errors).toEqual([]);
    await writeFile(`${output}/manual-detail-results-${width}-${theme}.json`, JSON.stringify({phase,width,theme,screenshots:['daily-manual-detail'],errors,business_writes:writes},null,2));
    return;
  }
  await page.goto('');
  // Dia: o volume aparece nos cards por etapa (cada um na unidade da célula).
  await expect(page.locator('[data-stage-card] [data-stage-value]')).not.toHaveCount(0);
  await capture('dashboard');
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  const layoutDialog = page.getByRole('dialog', { name: 'Configurar painéis', exact: true });
  await expect(layoutDialog).toBeVisible(); await capture('dashboard-layout');
  await layoutDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  if (process.env.DESIGN_CAPTURE_ONLY === 'dashboard-layout') {
    expect(writes).toEqual([]); expect(errors).toEqual([]);
    await writeFile(`${output}/layout-results-${width}-${theme}.json`, JSON.stringify({phase,width,theme,screenshots:['dashboard-layout'],errors,business_writes:writes},null,2));
    return;
  }
  await page.goto('quiosque'); await capture('tv');
  await page.goto('relatorios'); await expect(page.getByText('Desempenho por unidade', { exact: true })).toBeVisible(); await capture('reports-production');
  await page.getByRole('tab', { name: 'Tendência', exact: true }).click(); await expect(page.getByText('Produção diária (peças)', { exact: true })).toBeVisible(); await capture('reports-trend');
  await page.goto('oee'); await expect(page.getByRole('region', { name: 'OEE do recorte', exact: true })).toBeVisible(); await capture('oee');
  await page.goto(`resumo-diario?date=${DATE}`); await expect(page.locator('[data-kpi="Atingimento"]')).toBeVisible(); await capture('daily-summary');
  await page.getByRole('button', { name: 'Relatar produção manual', exact: true }).click();
  await expect(page.getByLabel('Supervisor do relatório manual', { exact: true })).toBeVisible();
  await page.getByLabel('Supervisor do relatório manual', { exact: true }).fill('Responsável sintético');
  await page.getByLabel('Peças embaladas · 1º Turno', { exact: true }).fill('120');
  await capture('daily-manual');
  if (phase !== 'before') await page.getByText('Importação, responsáveis e orientações', {exact:true}).click();
  await page.getByRole('button', { name: 'Importar imagem ou mensagem', exact: true }).click();
  await page.getByLabel('Mensagem de produção para importar').fill('Data: 31/10/2026\nTurno: 1º\nSupervisor: Responsável sintético\nPeças embaladas: 120 peças');
  await page.getByRole('button', { name: 'Analisar mensagem', exact: true }).click();
  await expect(page.getByLabel('Quantidade reconhecida 1')).toHaveValue('120'); await capture('manual-import');
  await page.getByRole('button', { name: 'Importar imagem ou mensagem', exact: true }).click();
  await page.getByRole('button', { name: 'Gerar relatório', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Prévia do relatório manual', exact: true })).toBeVisible(); await capture('manual-preview');
  await page.goto(`resumo-diario?report=synthetic-saved&sector=${LSM}`); await expect(page.getByRole('heading', { name: 'Resumo Diário · relatório salvo', exact: true })).toBeVisible(); await capture('daily-saved');
  await page.goto('ia-operacional');
  await page.getByRole('button', { name: 'Solicitar Relatório', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Solicitar relatório operacional' })).toBeVisible(); await capture('ai-request');
  await page.getByRole('button', { name: 'Analisar e gerar', exact: true }).click();
  await expect(page.getByText('Leitura operacional', { exact: true })).toBeVisible(); await capture('ai-preview');
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
  await writeFile(`${output}/results-${width}-${theme}.json`, JSON.stringify({ phase, width, theme, screenshots: shots, errors, business_writes: writes }, null, 2));
});
