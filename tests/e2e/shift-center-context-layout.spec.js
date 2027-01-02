import { expect, test } from 'playwright/test';
import { pageInteractivityFixture } from './page-interactivity-fixture';
import { choosePcpSector, LSM } from './pcp-fixture';

const DAY = '2026-11-17';
const uid = n => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const respond = (route, data) => route.fulfill({ status: 200, contentType: 'application/json',
  headers: { 'content-range': Array.isArray(data) ? `0-${Math.max(0, data.length - 1)}/${data.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(data) });
test.use({ serviceWorkers: 'block' });

async function setup(page, baseURL) {
  page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date(`${DAY}T12:00:00Z`) });
  const base = await pageInteractivityFixture(page, baseURL, { selectSector: false });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ body: '', contentType: 'text/css' }));
  const cells = ['Corte', 'Furação', 'Bordo'].map((name, i) => ({ id: uid(100 + i), name, active: true, goal_mode: i === 2 ? 'machines' : 'cell' }));
  base.allowed.splice(0, base.allowed.length, ...base.allowed.map(s => s.id === LSM ? { ...s, cells } : s));
  const profile = { id: '00000000-0000-4000-8000-000000000001', email: 'admin@example.invalid', name: 'Gestor sintético', role: 'admin', active: true, permissions: {}, dashboard_layout: { order: ['hourly', 'kpis'], hidden: ['weeklyTrend'] } };
  const state = { profile, writes: [], machineReads: 0, errors: [], failMachines: false };
  page.on('pageerror', e => state.errors.push(e.message));
  const goal = (cell_name, metric_unit, target, id) => ({ id: uid(id), date: '2026-01-01', shift: '1º Turno', cell_name, metric_unit, target, capacity: target });
  await page.route('**://*.supabase.co/**', async route => {
    const req = route.request(), url = new URL(req.url()), name = url.pathname.split('/').pop();
    if (name === 'profiles') {
      if (req.method() === 'PATCH') { const patch = req.postDataJSON(); state.writes.push(patch); Object.assign(profile, patch); }
      return respond(route, req.headers().accept?.includes('object+json') ? profile : [profile]);
    }
    if (name === 'cells') return respond(route, cells);
    if (name === 'production_entries') return respond(route, [
      { cell: 'Corte', metric_unit: 'sheets', produced: 5, sheet_count: 5, process_step: 'cut', machine_id: uid(1) },
      { cell: 'Furação', metric_unit: 'pieces', produced: 50, process_step: 'drill', machine_id: uid(2) },
      { cell: 'Bordo', metric_unit: 'meters', produced: 60, edge_meters: 60, process_step: 'edge', machine_id: uid(3) },
    ].map((e, i) => ({ ...e, id: uid(200 + i), date: DAY, shift: '1º Turno', hour: '08:00', created_at: `${DAY}T11:00:00Z`, approval_status: 'valid', source: 'manual', entry_mode: 'manual' })));
    if (name === 'production_daily_goals') return respond(route, [goal('Corte', 'sheets', 10, 301), goal('Furação', 'pieces', 100, 302), goal('Bordo', 'meters', 9999, 303)]);
    if (name === 'production_machine_goals') return respond(route, [{ ...goal('Bordo', 'meters', 300, 401), machine_id: uid(3) }, { ...goal('Bordo', 'meters', 700, 402), machine_id: uid(4) }]);
    if (name === 'workday_calendar') return respond(route, [{ id: uid(501), date: DAY, is_workday: true, cell: null, shift: null }]);
    if (name === 'get_shift_center_summary_v1') return respond(route, { version: 1, date: DAY, lots: [], replacements: { open: 0, delayed: 0, by_lot: [], by_cell: [] }, quality: { open: 0, critical: 0, overdue: 0 }, collection: [], downtime: { occurrences: 0, occurrence_minutes: 0, entries_with_downtime: 0, entry_minutes: 0 } });
    if (name === 'get_shift_machine_status_v1') {
      state.machineReads++;
      if (state.failMachines) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'TEST_UNAVAILABLE', message: 'Falha sintética' }) });
      return respond(route, { version: 1, date: DAY, machines: [
        { id: uid(1), name: 'Serra de teste', cell_name: 'Corte', active: true },
        { id: uid(3), name: 'Bordadeira de teste', cell_name: 'Bordo', active: true },
      ], events: [{ machine_id: uid(1), occurred_at: `${DAY}T11:40:00Z`, general_lot_code: 'LOTE-14001', order_number: 'PED-780025', piece_code: 'PECA-1' },
        { machine_id: uid(3), occurred_at: `${DAY}T11:58:00Z`, general_lot_code: 'LOTE-16019', order_number: 'PED-147295' }], downtimes: [] });
    }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  await page.goto(`${baseURL.replace(/\/$/, '')}/central-turno`);
  await expect(page.getByRole('heading', { name: 'Central do Turno', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeEnabled();
  return { ...base, state };
}
const grid = page => page.locator('.dashboard-resizable-grid');
const panel = (page, id) => grid(page).locator(`[data-panel-id="${id}"]`);

for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
  test(`metas, máquinas, filtros e organização persistente em ${viewport.width}px`, async ({ page, baseURL }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    const { state, businessWrites, blocked } = await setup(page, baseURL);
    // Metas por unidade (com a meta por máquina do Bordo) seguem na passagem de turno, na mesma base do Painel.
    // Cada meta é um cartão com o realizado, o percentual e a barra colorida.
    const handover = page.getByRole('group', { name: 'Resumo da passagem de turno', exact: true });
    const goals = handover.getByRole('region', { name: 'Metas do turno', exact: true });
    const goal = label => goals.getByRole('listitem').filter({ has: page.getByText(label, { exact: true }) });
    await expect(goal('Peças')).toContainText('50 de 100');
    await expect(goals.getByRole('progressbar', { name: 'Peças: 50% da meta', exact: true })).toHaveCount(1);
    await expect(goal('Chapas')).toContainText('5 de 10');
    await expect(goals.getByRole('progressbar', { name: 'Chapas: 50% da meta', exact: true })).toHaveCount(1);
    await expect(goal('Metros')).toContainText('60 de 300');
    await expect(goals.getByRole('progressbar', { name: 'Metros: 20% da meta', exact: true })).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Resumo do turno' })).toContainText('Etapas no ritmo');
    await expect(panel(page, 'machines')).toContainText('LOTE-14001');
    await expect(panel(page, 'machines')).toContainText('PED-780025');
    await expect(panel(page, 'machines')).toContainText('PED-147295');
    await page.clock.runFor(1800);
    await page.screenshot({ path: testInfo.outputPath(`central-inicial-${viewport.width}.png`) });
    await panel(page, 'machines').scrollIntoViewIfNeeded();
    await page.clock.runFor(1800);
    await page.screenshot({ path: testInfo.outputPath(`maquinas-${viewport.width}.png`) });
    const before = state.machineReads;
    await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await expect.poll(() => state.machineReads).toBeGreaterThan(before);
    await page.getByLabel('Célula', { exact: true }).selectOption('Bordo');
    await expect(panel(page, 'machines')).not.toContainText('Serra de teste');
    await expect(panel(page, 'machines')).toContainText('Bordadeira de teste');
    await expect(goal('Peças')).toHaveCount(0);
    await expect(goals.getByRole('progressbar', { name: 'Metros: 20% da meta', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: /Limpar filtros/ }).click();
    // The same organizer as the Dashboard is usable by touch and keyboard.
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Mais opções', { exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Mover Máquinas agora para cima', exact: true })).toBeVisible();
    const orderBefore = await dialog.locator('[data-panel-id]').evaluateAll(nodes => nodes.map(n => n.dataset.panelId));
    const machineIndex = orderBefore.indexOf('machines');
    await dialog.getByRole('button', { name: 'Mover Máquinas agora para cima', exact: true }).click();
    await dialog.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
    await expect.poll(() => state.writes.length).toBeGreaterThan(0);
    expect(state.profile.shift_center_layout.order.indexOf('machines')).toBeLessThan(state.profile.shift_center_layout.order.indexOf(orderBefore[machineIndex - 1]));
    expect(state.writes.every(p => Object.keys(p).join(',') === 'shift_center_layout')).toBe(true);
    expect(state.profile.dashboard_layout).toEqual({ order: ['hourly', 'kpis'], hidden: ['weeklyTrend'] });
    // Resize via edge keyboard interaction; desktop also exercises dragging.
    const edge = panel(page, 'attention').getByRole('button', { name: 'Redimensionar pela borda inferior. Use as setas do teclado.', exact: true });
    await edge.focus(); await edge.press('ArrowDown');
    await expect.poll(() => state.profile.shift_center_layout.grid.attention.h).toBe(18);
    expect(state.profile.shift_center_layout.layoutVersion).toBe(2);
    if (viewport.width > 1000) {
      // Sem alça nem barra de botões visíveis: o painel é arrastado pelo título.
      await panel(page, 'separation').hover();
      await expect(panel(page, 'separation').getByRole('button', { name: /^Reposicionar/ })).toHaveCSS('opacity', '0');
      await expect(panel(page, 'separation').getByRole('group', { name: /Controles de layout/ })).toHaveCount(0);
      // Painel com título: arrasta pelo próprio título.
      const title = panel(page, 'blocks').getByRole('heading', { name: 'Bloqueios', exact: true });
      await title.scrollIntoViewIfNeeded();
      const titleBox = await title.boundingBox(), beforeTitle = state.writes.length;
      await page.mouse.move(titleBox.x + 20, titleBox.y + titleBox.height / 2);
      await page.mouse.down(); await page.mouse.move(titleBox.x + 20, titleBox.y - 260, { steps: 16 }); await page.mouse.up();
      await expect.poll(() => state.writes.length).toBeGreaterThan(beforeTitle);
    }
    const saved = structuredClone(state.profile.shift_center_layout);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeEnabled();
    await expect(panel(page, 'attention')).toBeVisible();
    const actualOrder = await grid(page).locator('[data-panel-id]').evaluateAll(nodes => nodes.map(n => n.dataset.panelId));
    expect(actualOrder).toEqual(saved.order);
    await page.screenshot({ path: testInfo.outputPath(`central-${viewport.width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(state.errors).toEqual([]);
    expect(businessWrites).toEqual([]);
    expect(blocked.filter(row => row.origin !== 'https://fonts.googleapis.com')).toEqual([]);
  });
}

test('passagem de turno vai para o WhatsApp como imagem: copiada no computador, compartilhada no celular', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const caption = '*PASSAGEM DE TURNO* · LSM · 17/11/2026\n*1º Turno* 06:00–14:45 · Gerado às 09:00';
  const open = async options => {
    const context = await browser.newContext({ baseURL, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block', ...options }), page = await context.newPage();
    // Guarda o que sairia do sistema, sem abrir o WhatsApp nem a lista de aplicativos.
    await page.addInitScript(() => {
      window.sent = {};
      window.open = url => { window.sent.url = url; return null; };
      navigator.canShare = () => true;
      navigator.share = async data => { window.sent.share = { text: data.text, files: data.files.map(file => ({ name: file.name, type: file.type, size: file.size })) }; };
    });
    const { state } = await setup(page, baseURL);
    await page.getByRole('button', { name: 'WhatsApp', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Enviar passagem de turno', exact: true });
    const preview = dialog.getByRole('img', { name: /^Imagem da passagem de turno de LSM/ });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate(node => node.naturalWidth)).toBe(1080);
    return { context, page, dialog, state };
  };

  const desktop = await open({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await desktop.page.screenshot({ path: testInfo.outputPath('envio-computador.png') });
  // A janela abre de dentro de um painel arrastável: mexer no título dela não pode arrastar o painel.
  const heading = await desktop.dialog.getByRole('heading', { name: 'Enviar passagem de turno', exact: true }).boundingBox(), writes = desktop.state.writes.length;
  await desktop.page.mouse.move(heading.x + 20, heading.y + 8); await desktop.page.mouse.down(); await desktop.page.mouse.move(heading.x + 20, heading.y - 60, { steps: 6 });
  await expect(desktop.page.locator('.react-draggable-dragging, .react-grid-placeholder')).toHaveCount(0);
  await desktop.page.mouse.up();
  expect(desktop.state.writes.length).toBe(writes);
  await desktop.dialog.getByRole('button', { name: 'Copiar e abrir o WhatsApp', exact: true }).click();
  await expect(desktop.dialog.getByRole('status')).toContainText('Imagem copiada.');
  const url = new URL(await desktop.page.evaluate(() => window.sent.url));
  expect(url.origin + url.pathname).toBe('https://api.whatsapp.com/send');
  expect(url.searchParams.get('text')).toBe(caption);
  expect(await desktop.page.evaluate(async () => { const [item] = await navigator.clipboard.read(); return { types: item.types, size: (await item.getType('image/png')).size }; }))
    .toEqual({ types: ['image/png'], size: expect.any(Number) });
  const downloading = desktop.page.waitForEvent('download');
  await desktop.dialog.getByRole('button', { name: 'Baixar imagem', exact: true }).click();
  expect((await downloading).suggestedFilename()).toBe('passagem-de-turno-lsm-17-11-2026.png');
  expect(desktop.state.errors).toEqual([]);
  await desktop.context.close();

  const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const name of ['Compartilhar imagem', 'Baixar imagem']) await expect(phone.dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  await phone.page.screenshot({ path: testInfo.outputPath('envio-celular.png') });
  await phone.dialog.getByRole('button', { name: 'Compartilhar imagem', exact: true }).click();
  await expect(phone.dialog).toHaveCount(0);
  expect(await phone.page.evaluate(() => window.sent.share)).toEqual({ text: caption, files: [{ name: 'passagem-de-turno-lsm-17-11-2026.png', type: 'image/png', size: expect.any(Number) }] });
  expect(phone.state.errors).toEqual([]);
  await phone.context.close();
});

test('falha nas máquinas permanece visível e Atualizar recupera a leitura', async ({ page, baseURL }) => {
  const { state } = await setup(page, baseURL);
  await expect(panel(page, 'machines')).toContainText('PED-780025');
  state.failMachines = true;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(panel(page, 'machines').getByRole('alert')).toBeVisible();
  state.failMachines = false;
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(panel(page, 'machines').getByRole('alert')).toHaveCount(0);
  await expect(panel(page, 'machines')).toContainText('PED-780025');
});
