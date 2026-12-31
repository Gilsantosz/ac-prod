import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadEnv } from 'vite';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
import { buildConsultationView, decorateConsultationPieces } from '../../src/lib/orderConsultationModel.mjs';
test.use({ serviceWorkers: 'block' });
// No CI a opção vem de sector-isolation.yml: se ela sumir de lá, o teste tem de falhar, e não ser pulado.
// loadEnv lê também os arquivos .env, como o vite.config.js faz ao subir o site.
const pagingEnabled = loadEnv('development', process.cwd(), 'VITE_').VITE_CONSULTATION_PAGING_V2 === 'true';
test.skip(!process.env.CI && !pagingEnabled,
  'Rode com VITE_CONSULTATION_PAGING_V2=true: sem a opção, a página usa a consulta completa, que este teste não simula.');
// O teste espera duas conferências automáticas da página, uma a cada 10,4 s no máximo (usePagedConsultation.js).
// São uns 21 s fixos; os 30 s padrão não deixavam folga. O limite de cada passo continua o mesmo.
test.setTimeout(60_000);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const batch = id(800);
const pieces = Array.from({ length: 123 }, (_, index) => ({ id: id(index + 1),
  traceability_code: String(index + 1).padStart(8, '0'), piece_name: index === 122 ? 'Painel exclusivo final' : `Painel ${index + 1}`,
  quantity: 1, length: 500, width: 400, thickness: 15, is_active: true, is_replacement: false,
  pcp_import_batch_id: batch, route_steps: ['cut'], completed_steps: [], order_number: '000001' }));
for (const width of [1280, 390]) test(`consulta paginada ${width}: totais, cursor, seleção global e filtro sem composição integral`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const errors = [], calls = [], interactions = [];
  let revision = '1.0.synthetic';
  const currentPieces = () => pieces.map(piece => (revision !== '1.0.synthetic' && piece.id === id(123)
    || revision === '3.0.synthetic' && piece.id === id(1))
    ? { ...piece, completed_steps: ['cut'] } : piece);
  const pageRows = args => {
    const description = (args.p_filters?.descriptionSearch || '').toLowerCase();
    const matching = currentPieces()
      .filter(piece => description.split(/\s+/).every(word => piece.piece_name.toLowerCase().includes(word)))
      .filter(piece => args.p_filters?.status !== 'pending' || !piece.completed_steps.length);
    const rows = matching.filter(piece => !args.p_after || piece.id > args.p_after).slice(0, args.p_limit || 50);
    const hasMore = rows.length > 0 && matching.some(piece => piece.id > rows.at(-1).id);
    return { version:2, found:true, sector_id:LSM, revision, rows,
      filtered_records:matching.length, filtered_quantity:matching.length, has_more:hasMore,
      next_after:hasMore ? rows.at(-1).id : null };
  };
  page.on('pageerror', error => errors.push(error.message));
  await pcpFixture(page); await choosePcpSector(page, LSM);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), name = new URL(request.url()).pathname.split('/').pop();
    const args = request.method() === 'POST' ? request.postDataJSON() : {};
    const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'can_request_consultation_replacements_v1') return json(false);
    if (name === 'list_order_consultation_lots_v1') return json([]);
    if (name === 'file_processing_capabilities_v1') return json({ contract_version: 1, external: false, pcp: false });
    if (['get_external_packaging_v1', 'get_external_packaging_status_v2'].includes(name)) return json({ batch_id: batch, sector_id: LSM, latest: null, active: null, history: [], rows: [], can_mutate: false });
    if (name === 'get_order_consultation_revision_v2') return json({ version: 2, found: true, sector_id: LSM, revision });
    if (['get_order_consultation_summary_v2', 'get_order_consultation_initial_v2', 'get_order_consultation_view_v2'].includes(name)) {
      calls.push({ name, args });
      if (revision !== '1.0.synthetic') await new Promise(resolve => setTimeout(resolve, 500));
      const snapshot = { found: true, rows: decorateConsultationPieces(currentPieces()) };
      const summaries = Object.fromEntries(['original', 'replacement'].map(population => [population, buildConsultationView(snapshot, { population }).summary]));
      const record = { id: batch, general_lot_code: 'SYNTH-100', file_name: 'synthetic.csv' };
      return json({ version: 2, found: true, sector_id: LSM, revision, as_of: '2026-10-29T20:00:00Z',
        context: { kind: 'general_lot', id: batch, record, lots: [], orders: [], batches: [record] },
        summary_by_population: summaries, missing_summary_by_population: null, official_import: null,
        ...(name !== 'get_order_consultation_summary_v2' ? { initial_missing: false, initial_page: pageRows(args) } : {}) });
    }
    if (name === 'list_order_consultation_pieces_v2') {
      calls.push({ name, args });
      const result=pageRows(args);
      return json({...result,filtered_records:args.p_include_totals ? result.filtered_records : null,
        filtered_quantity:args.p_include_totals ? result.filtered_quantity : null});
    }
    if (name === 'get_general_lot_consultation_v1') {
      calls.push({ name });
      return json({ code: 'TEST_UNEXPECTED_FULL_COMPOSITION', message: 'Unexpected eager composition read' });
    }
    return route.fallback();
  });
  await page.goto(`consulta-pedidos?kind=general_lot&id=${batch}&view=all`);
  await expect(page.getByLabel('Selecionar peça 00000001', { exact: true })).toBeVisible();
  expect(calls.filter(call => ['get_order_consultation_initial_v2','get_order_consultation_view_v2'].includes(call.name))).toHaveLength(1);
  expect(calls.filter(call => call.name === 'list_order_consultation_pieces_v2')).toHaveLength(0);
  await page.evaluate(() => {
    window.__consultationLongTasks = [];
    new PerformanceObserver(list => { window.__consultationLongTasks.push(...list.getEntries().map(entry => entry.duration)); }).observe({ type: 'longtask', buffered: false });
  });
  await expect(page.getByText('123 peças · 123 registros no filtro', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mais ações da seleção', exact: true }).click();
  let started = Date.now();
  await page.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }).click();
  await expect(page.getByText('123 item(ns) selecionado(s)', { exact: true })).toBeVisible();
  interactions.push({ action: 'select_all', milliseconds: Date.now() - started });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Próxima', exact: true }).click();
  await expect(page.getByLabel('Selecionar peça 00000051', { exact: true })).toBeChecked();
  const input = page.getByLabel('Buscar peças por descrição ou medidas', { exact: true });
  started = Date.now(); await input.fill('exclusivo');
  await expect(page.getByLabel('Selecionar peça 00000123', { exact: true })).toBeVisible();
  interactions.push({ action: 'search', milliseconds: Date.now() - started });
  await expect(input).toBeFocused();
  expect(calls.filter(call => call.name === 'get_general_lot_consultation_v1')).toHaveLength(0);
  expect(calls.find(call => call.args?.p_after)?.args.p_after).toBe(id(50));
  // Observe the actual automatic refresh, including every painted frame while
  // the new page is delayed. A manual refresh hid the transient error banner.
  await page.getByText('Painel exclusivo final', { exact: true }).scrollIntoViewIfNeeded();
  await page.getByRole('button', {name:'Mais ações da seleção', exact:true}).click();
  await page.getByRole('button', {name:'Selecionar todos do filtro', exact:true}).click();
  await page.keyboard.press('Escape');
  await page.getByText('Painel exclusivo final', { exact: true }).scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const root = document.querySelector('.block1-piece-list');
    const row = root.querySelector('tbody tr');
    const input = document.querySelector('#consultation-piece-search');
    window.__consultationStability = { root, row, input, issues: [], active: true };
    const initialTop = row.getBoundingClientRect().top;
    const sample = () => {
      const state = window.__consultationStability;
      if (!state.active) return;
      if (!row.isConnected || document.querySelector('.block1-piece-list') !== root) state.issues.push('rows replaced');
      if (!input.isConnected || input.value !== 'exclusivo') state.issues.push('filter lost');
      if (row.querySelector('input[type="checkbox"]').disabled) state.issues.push('selection blink');
      if (!row.querySelector('input[type="checkbox"]').checked) state.issues.push('selection lost');
      if (Math.abs(row.getBoundingClientRect().top - initialTop) > 1) state.issues.push('layout jumped');
      if ([...document.querySelectorAll('[role="alert"]')].some(el => /revis|composição|mudou/i.test(el.textContent))) state.issues.push('revision alert');
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  revision = '2.0.synthetic';
  const readsBefore = calls.filter(call => call.name === 'list_order_consultation_pieces_v2').length;
  await expect(page.locator('.block1-piece-list tbody [data-state="completed"]')).toBeVisible({timeout:12000});
  const stability = await page.evaluate(() => { window.__consultationStability.active = false; return [...new Set(window.__consultationStability.issues)]; });
  expect(stability).toEqual([]);
  await expect(page.getByLabel('Selecionar peça 00000123', {exact:true})).toBeChecked();
  await expect(input).toHaveValue('exclusivo');
  await expect(page.getByText('1 peça · 1 registro no filtro', { exact: true })).toBeVisible();
  expect(calls.at(-1)).toMatchObject({name:'get_order_consultation_view_v2',args:{p_filters:{descriptionSearch:'exclusivo'}}});
  expect(calls.filter(call => call.name === 'list_order_consultation_pieces_v2')).toHaveLength(readsBefore);
  await input.fill('');
  await page.getByLabel('Mostrar na consulta', {exact:true}).selectOption('live');
  await expect(page.getByText('122 peças · 122 registros no filtro', {exact:true})).toBeVisible();
  await page.evaluate(() => {
    window.__pendingRoot=document.querySelector('.block1-piece-list');
    window.__pendingRow=document.querySelector('input[aria-label="Selecionar peça 00000002"]').closest('tr');
  });
  revision='3.0.synthetic';
  await expect(page.getByText('121 peças · 121 registros no filtro', {exact:true})).toBeVisible({timeout:12000});
  await expect(page.locator('[data-card-id="pending"]')).toContainText('121');
  await expect(page.getByLabel('Selecionar peça 00000001', {exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>window.__pendingRoot===document.querySelector('.block1-piece-list') && window.__pendingRow.isConnected)).toBe(true);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (process.env.LEOFLOW_FIX_OUTPUT) {
    await mkdir(process.env.LEOFLOW_FIX_OUTPUT, { recursive: true });
    await page.screenshot({ path: `${process.env.LEOFLOW_FIX_OUTPUT}/consultation-paging-${width}.png`, fullPage: true });
    const browser = await page.evaluate(() => ({ long_tasks_ms: window.__consultationLongTasks,
      heap_bytes: performance.memory?.usedJSHeapSize ?? null, user_agent: navigator.userAgent }));
    await writeFile(`${process.env.LEOFLOW_FIX_OUTPUT}/consultation-paging-${width}.json`, JSON.stringify({ width, intercepted_backend: true,
      integrated_capacity_evidence: false, interactions, browser, requests: calls.length, eager_full_reads: 0 }, null, 2));
  }
});
