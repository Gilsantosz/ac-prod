import { expect, test } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { productivityReferenceFixture } from './productivity-reference-fixture';

test.use({ serviceWorkers: 'block', bypassCSP: true });
const phase = process.env.BLOCK1_CAPTURE_PHASE || 'after';
const output = `docs/design-block1/productivity/evidence/${phase}`;
// Dia: faixa de lotes, resumo do turno, roteiro do lote e um card por etapa na unidade dela.
const stageValue = (page, cell) => page.locator(`[data-stage-card="${cell}"] [data-stage-value]`);
const lotCard = (page, code) => page.locator(`[data-lot-card="${code}"]`);
// A grade calcula as larguras depois de montar: mede só quando ritmo e atingimento já estão lado a lado.
const waitForDayGrid = page => expect.poll(() => page.evaluate(() => {
  const box = id => document.querySelector(`[data-panel-id="${id}"]`)?.getBoundingClientRect();
  const hourly = box('hourly'), history = box('stageHistory');
  return Boolean(hourly && history && hourly.width > 0 && Math.round(hourly.y) === Math.round(history.y) && hourly.x < history.x);
})).toBe(true);
const goToTvPage = async (page, title) => {
  const indicator = page.getByTestId('tv-page-indicator');
  for (let step = 0; step < 8 && !(await indicator.textContent())?.includes(title); step++) {
    await page.getByRole('button', { name: 'Próximo', exact: true }).click();
  }
  await expect(indicator).toContainText(title);
};

for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']]) test(`productivity reference ${phase} ${width} ${theme}`, async ({ page, baseURL }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const fixture = await productivityReferenceFixture(page, baseURL);
  await mkdir(output, { recursive: true });
  await page.goto('');
  await expect(stageValue(page, 'Embalagem')).toHaveText('620');
  await expect(stageValue(page, 'Montagem')).toHaveText('410');
  await expect(stageValue(page, 'Pintura')).toHaveText('180');
  await expect(stageValue(page, 'Usinagem')).toHaveText('30');
  await expect(page.locator('[data-stage-card="Embalagem"]')).toContainText('77,5% da meta de 800 peças');
  await expect(lotCard(page, '1001')).toContainText('62,5%pronto para separar');
  await expect(lotCard(page, '1001')).toContainText('4 pç em reposição');
  await expect(lotCard(page, '1003')).toContainText('Na fila do corte');
  await expect(page.getByRole('region', { name: 'Resumo do turno' })).toContainText('Paradas registradas18min');
  await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toBeEnabled();
  if (phase === 'after' && width > 767) {
    const gap = await page.locator('.productivity-charts').evaluate(element => element.getBoundingClientRect().top - document.querySelector('.lf-flow-stack').getBoundingClientRect().bottom);
    expect(gap).toBeLessThanOrEqual(18);
  }
  if (phase === 'after') {
    await page.locator('.productivity-origin >summary').click();
    await expect(page.locator('.productivity-origin .executive-kpi-coverage >summary')).toHaveText('4/4 grupos com meta compatível');
    await expect(page.locator('.productivity-data-status')).toContainText('Apontamentos às');
    await expect(page.locator('.productivity-data-status')).toContainText('Baixas às');
    await page.locator('.productivity-origin >summary').click();
  }
  await page.mouse.move(width - 2, 2);
  await page.screenshot({ path: `${output}/dashboard-${width}-${theme}.png`, animations: 'disabled' });
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Configurar painéis/i })).toBeVisible();
  if (phase === 'after') {
    await page.getByRole('dialog').evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    const geometry = await page.getByRole('dialog').evaluate(element => { const rect = element.getBoundingClientRect(); return { width: rect.width, height: rect.height, blur: getComputedStyle(element.previousElementSibling).backdropFilter }; });
    expect(geometry.blur).toBe('none');
    if (width > 767) { expect(geometry.width).toBe(518); expect(geometry.height).toBeLessThanOrEqual(400); }
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Cancelar', exact: true })).toBeInViewport();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Salvar configuração', exact: true })).toBeInViewport();
  }
  await page.mouse.move(width - 2, 2);
  await page.screenshot({ path: `${output}/layout-${width}-${theme}.png`, animations: 'disabled' });
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  expect(fixture.preferenceWrites).toEqual([]);
  await page.goto('quiosque');
  await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM');
  await expect(page.getByRole('img', { name: 'Leo Madeiras', exact: true })).toHaveCount(1);
  await expect(page.getByTestId('tv-page-indicator')).toContainText('Lotes em produção · Painel 1 de 6');
  await expect(lotCard(page, '1001')).toContainText('62,5%');
  if (phase === 'after') {
    await page.locator('.productivity-tv-info >summary').click();
    await expect(page.locator('.productivity-tv-info .executive-kpi-coverage >summary')).toHaveText('4/4 grupos com meta compatível');
    await page.locator('.productivity-tv-info >summary').click();
  }
  await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
  await goToTvPage(page, 'Produção do dia por etapa');
  await expect(stageValue(page, 'Embalagem')).toHaveText('620');
  if (phase === 'after' && width > 767) {
    const bounds = await page.locator('.productivity-tv-shell').evaluate(element => ({ scroll: element.scrollHeight, viewport: innerHeight,
      bottom: Math.max(...[...element.querySelectorAll('.lf-flow-stage')].map(card => card.getBoundingClientRect().bottom)) }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.viewport + 1);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewport - 10);
  }
  await page.mouse.move(width - 2, 2);
  await page.screenshot({ path: `${output}/tv-${width}-${theme}.png`, animations: 'disabled' });
  expect(fixture.businessWrites).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
  await writeFile(`${output}/results-${width}-${theme}.json`, JSON.stringify({ phase, width, theme, errors, businessWrites: fixture.businessWrites, preferenceWrites: fixture.preferenceWrites }, null, 2));
});

if (phase === 'after') {
  test('Painel distribui lotes, resumo, etapas e grade sem sobras em uma área de 1784 px', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1848, height: 1170 });
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    const fixture = await productivityReferenceFixture(page, baseURL);
    // Com a baixa por CSV das 15h, a Embalagem tem confirmações em duas horas e o gráfico desenha a linha.
    fixture.audit.pieces = 60;
    await page.goto('');
    const workspace = page.locator('.productivity-workspace');
    await expect(stageValue(page, 'Embalagem')).toHaveText('680');
    await expect(workspace.locator('.productivity-date-display')).toHaveText('31/10/2026');
    await expect(workspace.getByRole('table', { name: /Matriz de lotes por etapa|Lotes por etapa/ }).or(workspace.locator('.lf-flow-matrix'))).toBeVisible();
    const spread = values => Math.max(...values) - Math.min(...values);
    await waitForDayGrid(page);
    await page.mouse.move(1846, 2);
    const geometry = await workspace.evaluate(element => {
      const surface = element.getBoundingClientRect();
      const bounds = node => { const box = node.getBoundingClientRect();
        return { x: Math.round(box.x - surface.x), y: Math.round(box.y - surface.y), right: Math.round(surface.right - box.right), w: Math.round(box.width), h: Math.round(box.height) }; };
      return { width: surface.width,
        lots: [...element.querySelectorAll('.lf-flow-lot')].map(bounds), summary: [...element.querySelectorAll('.lf-flow-summary-item')].map(bounds),
        stages: [...element.querySelectorAll('.lf-flow-stage')].map(bounds), route: bounds(element.querySelector('#roteiro-lote')),
        panels: Object.fromEntries(['lotMatrix', 'hourly', 'stageHistory'].map(id => [id, bounds(element.querySelector(`[data-panel-id="${id}"]`))])) };
    });
    expect(geometry.width).toBe(1784);
    expect(geometry.lots).toHaveLength(3);
    expect(spread(geometry.lots.map(card => card.y))).toBeLessThanOrEqual(2);
    expect(geometry.lots[0].x).toBeGreaterThanOrEqual(24);
    expect(geometry.lots[0].x).toBeLessThanOrEqual(40);
    expect(geometry.summary).toHaveLength(5);
    expect(spread(geometry.summary.map(item => item.y))).toBeLessThanOrEqual(2);
    expect(geometry.summary[0].y).toBeGreaterThan(geometry.lots[0].y);
    expect(geometry.route.y).toBeGreaterThan(geometry.summary[0].y);
    expect(geometry.stages).toHaveLength(4);
    expect(spread(geometry.stages.map(card => card.y))).toBeLessThanOrEqual(2);
    expect(Math.max(...geometry.stages.map(card => card.w)) - Math.min(...geometry.stages.map(card => card.w))).toBeLessThanOrEqual(2);
    expect(geometry.stages[0].y).toBeGreaterThan(geometry.route.y);
    // Grade do dia: matriz em largura total; ritmo por hora e atingimento lado a lado logo abaixo.
    expect(geometry.panels.lotMatrix.y).toBeGreaterThan(geometry.stages[0].y);
    expect(geometry.panels.lotMatrix.w).toBeGreaterThan(geometry.width - 80);
    expect(geometry.panels.hourly.y).toBe(geometry.panels.stageHistory.y);
    expect(geometry.panels.hourly.x).toBeLessThan(geometry.panels.stageHistory.x);
    expect(geometry.panels.hourly.y).toBeGreaterThan(geometry.panels.lotMatrix.y);
    // Barras e gráfico seguem os degradês do sistema.
    expect(await workspace.locator('.lf-flow-bar > [data-tone]').first().evaluate(node => getComputedStyle(node).backgroundImage)).toContain('linear-gradient');
    await page.locator('[data-stage-card="Embalagem"]').click();
    await expect(workspace.locator('[data-panel-id="hourly"]')).toContainText('Confirmações por hora · Embalagem');
    const mark = workspace.locator('[data-panel-id="hourly"] .recharts-line-curve[stroke^="url(#"]').first();
    await expect(mark).toBeVisible();
    const gradient = await mark.evaluate(node => {
      const reference = node.getAttribute('stroke')?.match(/^url\(#(.+)\)$/)?.[1];
      return [...(document.getElementById(reference)?.querySelectorAll('stop') ?? [])].map(stop => getComputedStyle(stop).stopColor);
    });
    expect(new Set(gradient).size).toBeGreaterThanOrEqual(2);
    await mkdir(output, { recursive: true });
    await page.mouse.move(1846, 2);
    await workspace.screenshot({ path: `${output}/dashboard-reference-1784-light.png`, animations: 'disabled' });
  });

  test('roteiro do lote abre pelo card, mostra cada pedido e segue o lote escolhido', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('');
    const route = page.locator('#roteiro-lote');
    await expect(route.getByRole('heading', { name: 'Roteiro do lote 1001', exact: true })).toBeVisible();
    const orders = route.getByRole('table');
    await expect(orders.locator('tbody tr')).toHaveCount(2);
    await expect(orders.locator('tbody tr').first()).toContainText('147001');
    await expect(orders.locator('tbody tr').first()).toContainText('Embalando');
    await expect(orders.locator('tbody tr').nth(1)).toContainText('Aguardando reposição · 4 pç');
    await lotCard(page, '1002').click();
    await expect(route.getByRole('heading', { name: 'Roteiro do lote 1002', exact: true })).toBeVisible();
    await expect(orders.locator('tbody tr').first()).toContainText('Pronto para separar');
    await expect(lotCard(page, '1002')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-stage-card="Montagem"]').click();
    await expect(page.locator('[data-panel-id="hourly"]')).toContainText('Confirmações por hora · Montagem');
    await page.getByRole('button', { name: 'Tudo em peças', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Tudo em peças', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(stageValue(page, 'Embalagem')).toHaveText('620');
    await page.goto('?lote=reference-lot-1#roteiro-lote');
    await expect(route.getByRole('heading', { name: 'Roteiro do lote 1002', exact: true })).toBeVisible();
    expect(fixture.businessWrites).toEqual([]); expect(fixture.preferenceWrites).toEqual([]);
  });

  test('layout salva só ao confirmar, permite arrastar, ocultar, redimensionar e persiste ao reabrir', async ({ page, baseURL }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('');
    const panels = page.locator('.dashboard-resizable-grid .dashboard-sortable-panel');
    await expect(panels).toHaveCount(3);
    await expect(panels.first()).toHaveAttribute('data-panel-id', 'lotMatrix');
    await waitForDayGrid(page);
    const boxes = await panels.evaluateAll(nodes => Object.fromEntries(nodes.map(node => { const box = node.getBoundingClientRect(); return [node.dataset.panelId, { x: Math.round(box.x), y: Math.round(box.y), height: box.height }]; })));
    expect(boxes.hourly.y).toBe(boxes.stageHistory.y);
    expect(boxes.hourly.x).toBeLessThan(boxes.stageHistory.x);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Configurar painéis/i });
    await expect(dialog.locator('.productivity-layout-list >.productivity-layout-row')).toHaveCount(5);
    await dialog.getByRole('checkbox', { name: 'Mostrar Atingimento por etapa', exact: true }).uncheck();
    await dialog.getByRole('radio', { name: 'Largura total de Confirmações por hora', exact: true }).check();
    expect(fixture.preferenceWrites).toEqual([]);
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(panels).toHaveCount(3);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    await expect(dialog.getByRole('checkbox', { name: 'Mostrar Atingimento por etapa', exact: true })).toBeChecked();
    const rows = dialog.locator('.productivity-layout-list >.productivity-layout-row');
    const position = (await rows.evaluateAll(nodes => nodes.map(node => node.dataset.panelId))).indexOf('hourly');
    expect(position).toBeGreaterThan(0);
    const handle = dialog.getByRole('button', { name: /^Arrastar Confirmações por hora/ });
    await handle.focus(); await page.keyboard.press('Space');
    const dragging = dialog.locator('.productivity-layout-row.is-dragging');
    await expect(dragging).toBeVisible();
    for (let step = 0; step < position; step++) {
      const previous = await dragging.getAttribute('style'); await page.keyboard.press('ArrowUp'); await expect.poll(() => dragging.getAttribute('style')).not.toBe(previous);
    }
    await page.keyboard.press('Space');
    await expect.poll(() => rows.first().getAttribute('data-panel-id')).toBe('hourly');
    await dialog.getByRole('checkbox', { name: 'Mostrar Atingimento por etapa', exact: true }).uncheck();
    await dialog.getByRole('radio', { name: 'Largura total de Confirmações por hora', exact: true }).check();
    expect(fixture.preferenceWrites).toEqual([]);
    await dialog.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
    await expect.poll(() => fixture.preferenceWrites.length).toBe(1);
    expect(fixture.profile.dashboard_layout).toMatchObject({ layoutVersion: 2, hidden: expect.arrayContaining(['stageHistory']), sizes: { hourly: 'full' }, grid: { hourly: { w: 12 } } });
    expect(fixture.profile.dashboard_layout.order.indexOf('hourly')).toBeLessThan(fixture.profile.dashboard_layout.order.indexOf('lotMatrix'));
    await page.reload();
    await expect(panels).toHaveCount(2);
    await expect(panels.first()).toHaveAttribute('data-panel-id', 'hourly');
    const hourly = page.locator('[data-panel-id="hourly"]');
    const left = hourly.locator('.react-resizable-handle-w');
    await left.focus(); await page.keyboard.press('ArrowRight');
    await expect.poll(() => fixture.profile.dashboard_layout.grid.hourly.w).toBe(11);
    const heightBeforeResize = fixture.profile.dashboard_layout.grid.hourly.h;
    const south = await hourly.locator('.react-resizable-handle-s').boundingBox();
    await page.mouse.move(south.x + south.width / 2, south.y + south.height / 2); await page.mouse.down();
    await page.mouse.move(south.x + south.width / 2, south.y + south.height / 2 + 64, { steps: 8 }); await page.mouse.up();
    await expect.poll(() => fixture.profile.dashboard_layout.grid.hourly.h).toBeGreaterThan(heightBeforeResize);
    const saved = structuredClone(fixture.profile.dashboard_layout);
    await page.reload(); await expect(panels).toHaveCount(2);
    expect(fixture.profile.dashboard_layout).toEqual(saved);
    await expect(stageValue(page, 'Embalagem')).toHaveText('620');
    expect(fixture.businessWrites).toEqual([]); expect(fixture.state.mutations).toEqual([]);
  });

  test('layout salvo antes da nova arrumação abre no novo padrão e mantém a trava', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await productivityReferenceFixture(page, baseURL);
    const legacyOrder = ['cellChart', 'productionMix', 'hourly', 'generalLotProgress', 'shiftChart', 'productivity', 'weeklyTrend', 'realtimeProgress', 'monthlyTracker', 'goalProgress'];
    const legacy = { order: legacyOrder, hidden: [], sizes: { cellChart: 'half', productionMix: 'half', hourly: 'half', shiftChart: 'half' },
      grid: { cellChart: { x: 0, y: 0, w: 3, h: 8 }, productionMix: { x: 3, y: 0, w: 3, h: 8 }, hourly: { x: 6, y: 0, w: 3, h: 8 }, shiftChart: { x: 9, y: 0, w: 3, h: 8 } } };
    fixture.profile.dashboard_layout = { ...legacy, locked: true, standard: { ...legacy, savedAt: '2026-10-01T12:00:00Z' } };
    await page.goto('');
    const panels = page.locator('.dashboard-resizable-grid .dashboard-sortable-panel');
    await expect(panels).toHaveCount(3);
    await expect(panels.first()).toHaveAttribute('data-panel-id', 'lotMatrix');
    await expect(page.getByRole('button', { name: 'Trava do layout: travado' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeDisabled();
    expect(fixture.preferenceWrites).toEqual([]);
    await expect(stageValue(page, 'Embalagem')).toHaveText('620');
    expect(fixture.businessWrites).toEqual([]);
  });

  test(`TV alterna a cada 15 s, pausa, navega, troca a célula, atualiza e mantém controles únicos`, async ({ page, baseURL }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.clock.install({ time: new Date('2026-10-31T12:00:00Z') });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('quiosque');
    const indicator = page.getByTestId('tv-page-indicator');
    await expect(indicator).toContainText('Lotes em produção · Painel 1 de 6');
    await expect(lotCard(page, '1001')).toBeVisible();
    await expect(page.getByLabel('Layout do modo TV', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toHaveCount(1);
    await page.clock.fastForward(15000); await expect(indicator).toContainText('Lote 1001 · roteiro e pedidos · Painel 2 de 6');
    await expect(page.locator('.lf-flow-tv-orders > div')).toHaveCount(2);
    await page.clock.fastForward(15000); await expect(indicator).toContainText('Lote 1002 · roteiro e pedidos · Painel 3 de 6');
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
    await page.clock.fastForward(40000); await expect(indicator).toContainText('Painel 3 de 6');
    await page.getByRole('button', { name: 'Próximo', exact: true }).click(); await expect(indicator).toContainText('Produção do dia por etapa · Painel 4 de 6');
    await expect(page.locator('.lf-flow-stage')).toHaveCount(4);
    await page.getByRole('button', { name: 'Próximo', exact: true }).click(); await expect(indicator).toContainText('Lotes × etapas · Painel 5 de 6');
    await page.getByRole('button', { name: 'Próximo', exact: true }).click(); await expect(indicator).toContainText('Atenção agora · Painel 6 de 6');
    await expect(page.getByRole('list', { name: 'Atenção agora' })).toContainText('aguardando reposição travam 1 pedido(s) do lote 1001');
    await page.getByRole('button', { name: 'Próximo', exact: true }).click(); await expect(indicator).toContainText('Painel 1 de 6');
    await page.getByRole('button', { name: 'Anterior', exact: true }).click(); await expect(indicator).toContainText('Painel 6 de 6');
    await page.getByRole('button', { name: 'Alternar a cada 15 s', exact: true }).click();
    await page.clock.fastForward(15000); await expect(indicator).toContainText('Painel 1 de 6');
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
    await page.getByRole('combobox', { name: 'Célula do quiosque', exact: true }).click();
    await page.getByRole('option', { name: 'Embalagem', exact: true }).click();
    await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM · Embalagem');
    await goToTvPage(page, 'Produção do dia por etapa');
    await expect(page.locator('.lf-flow-stage')).toHaveCount(1);
    await expect(stageValue(page, 'Embalagem')).toHaveText('620');
    await page.getByRole('combobox', { name: 'Célula do quiosque', exact: true }).click();
    await page.getByRole('option', { name: 'Todas as células', exact: true }).click();
    await page.locator('summary[aria-label="Controles de rotação de células"]').click();
    await page.getByRole('button', { name: 'Rotação', exact: true }).click();
    await page.clock.fastForward(12000);
    await expect(page.getByRole('combobox', { name: 'Célula do quiosque', exact: true })).toHaveText('Embalagem');
    await page.getByRole('button', { name: 'Rotacionando', exact: true }).click();
    await page.clock.fastForward(24000);
    await expect(page.getByRole('combobox', { name: 'Célula do quiosque', exact: true })).toHaveText('Embalagem');
    await page.locator('summary[aria-label="Controles de rotação de células"]').click();
    await page.locator('.productivity-theme').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.locator('.productivity-theme').click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expect(page.getByRole('img', { name: 'Leo Madeiras', exact: true })).toHaveCount(1);
    const reads = fixture.requests.filter(row => row.name === 'production_entries').length;
    await page.getByRole('button', { name: 'Atualizar produção e metas', exact: true }).click();
    await expect.poll(() => fixture.requests.filter(row => row.name === 'production_entries').length).toBeGreaterThan(reads);
    await page.getByRole('button', { name: 'Tela cheia', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sair da tela cheia', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sair da tela cheia', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Tela cheia', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sair do modo TV', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Painéis de Produtividade', exact: true })).toBeVisible();
    expect(fixture.preferenceWrites).toEqual([]); expect(fixture.businessWrites).toEqual([]); expect(fixture.state.mutations).toEqual([]);
  });

  test('TV mostra lotes e etapas do Painel em 1298x732 claro sem rolagem', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1298, height: 732 });
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('quiosque');
    await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM');
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
    await expect(page.locator('.productivity-tv-actions >button')).toHaveCount(6);
    const measure = () => page.locator('.productivity-tv-shell').evaluate(element => ({
      scrollHeight: element.scrollHeight, scrollWidth: document.documentElement.scrollWidth,
      bottom: Math.max(...[...element.querySelectorAll('.lf-flow-tv-page .lf-flow-card')].map(card => card.getBoundingClientRect().bottom)),
    }));
    // Cada página é aberta pelo indicador (a alternância automática pode ter avançado antes da pausa).
    await goToTvPage(page, 'Lotes em produção');
    await expect(lotCard(page, '1001')).toBeVisible();
    const lots = await measure();
    await goToTvPage(page, 'Lote 1001 · roteiro e pedidos');
    await expect(page.locator('[data-tv-order]')).toHaveCount(2);
    const lotPage = await measure();
    await goToTvPage(page, 'Produção do dia por etapa');
    await expect(stageValue(page, 'Embalagem')).toHaveText('620');
    await expect(page.locator('.lf-flow-stage')).toHaveCount(4);
    const stages = await measure();
    for (const bounds of [lots, lotPage, stages]) {
      expect(bounds.bottom).toBeLessThanOrEqual(722);
      expect(bounds.scrollWidth).toBeLessThanOrEqual(1298);
    }
    expect(fixture.businessWrites).toEqual([]); expect(fixture.preferenceWrites).toEqual([]); expect(fixture.state.mutations).toEqual([]); expect(errors).toEqual([]);
    await page.mouse.move(1296, 2);
    await page.screenshot({ path: `${output}/tv-1298-light-reference.png`, animations: 'disabled' });
    await writeFile(`${output}/exact-reference-tv-1298-light.json`, JSON.stringify({ lots, lotPage, stages, errors, businessWrites: fixture.businessWrites, preferenceWrites: fixture.preferenceWrites, standaloneKiosk: true }, null, 2));
  });

  test('TV de um lote com 40 pedidos mostra só os que cabem, travados primeiro, e diz quantos faltam', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1298, height: 732 });
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    const fixture = await productivityReferenceFixture(page, baseURL);
    const stage = (code, required, completed, replacement = 0) => ({ stage_code: code, required_pieces: required, completed_pieces: completed, replacement_pending_pieces: replacement });
    const ids = Array.from({ length: 40 }, (_, index) => `many-order-${index}`);
    // O pedido 39 está travado por reposição: aparece primeiro mesmo sendo o último da lista.
    const lotStages = Object.fromEntries(ids.map((id, index) => [id, [stage('cut', 20, 20), stage('drill', 20, index === 39 ? 18 : index % 3 ? 20 : 10, index === 39 ? 2 : 0),
      stage('separation', 20, 0), stage('packaging', 20, 0)]]));
    await page.route('**://*.supabase.co/**', async route => {
      const url = new URL(route.request().url());
      const name = url.pathname.split('/').pop();
      const body = route.request().method() === 'POST' ? route.request().postDataJSON() : {};
      if (name === 'get_lot_route_stage_progress' && body?.p_batch_id === 'reference-lot-0') return route.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ batch_id: 'reference-lot-0', batch_stages: [stage('cut', 800, 800), stage('drill', 800, 680, 2), stage('separation', 800, 0), stage('packaging', 800, 0)], lot_stages: lotStages }) });
      if (name === 'production_lots' && url.searchParams.get('select')?.includes('pcp_import_batch_id')) {
        const rows = ids.map((id, index) => ({ id, lot_code: `M-${index}`, order_number: String(150000 + index), customer_name: 'Cliente', pcp_import_batch_id: 'reference-lot-0' }));
        return route.fulfill({ contentType: 'application/json', headers: { 'content-range': `0-${rows.length - 1}/${rows.length}`, 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(rows) });
      }
      return route.fallback();
    });
    await page.goto('quiosque');
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
    await goToTvPage(page, 'Lote 1001 · roteiro e pedidos');
    const more = page.locator('[data-tv-more]');
    await expect(more).toBeVisible();
    const shown = await page.locator('[data-tv-order]').count();
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(40);
    await expect(more).toHaveAttribute('data-tv-more', String(40 - shown));
    await expect(page.locator('[data-tv-order]').first()).toHaveAttribute('data-tv-order', '150039');
    await expect(page.locator('[data-tv-order]').first()).toContainText('Aguardando reposição');
    const bounds = await page.locator('.productivity-tv-shell').evaluate(element => ({ scrollHeight: element.scrollHeight,
      bottom: Math.max(...[...element.querySelectorAll('.lf-flow-tv-orders > div')].map(card => card.getBoundingClientRect().bottom)) }));
    expect(bounds.bottom).toBeLessThanOrEqual(722);
    expect(bounds.scrollHeight).toBeLessThanOrEqual(732);
    expect(fixture.businessWrites).toEqual([]); expect(fixture.state.mutations).toEqual([]);
  });

  test('Painel recupera a leitura de CSV e atualiza o total com a tela aberta', async ({ page, baseURL }) => {
    await page.clock.install({ time: new Date('2026-10-31T12:00:00Z') });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.clock.setSystemTime(new Date('2026-10-31T12:00:00Z'));
    fixture.audit.pieces = 60;
    await page.goto('');
    const produced = stageValue(page, 'Embalagem');
    await expect(produced).toHaveText('680');
    await page.clock.fastForward(33_000);
    await expect.poll(() => fixture.requests.filter(row => row.name === 'get_production_refresh_revision_v1').length).toBeGreaterThan(0);

    Object.assign(fixture.audit, { pieces: 95, revision: 1, timeoutOnce: true });
    await page.clock.fastForward(31_000);
    await page.clock.fastForward(1_000);
    await expect(page.getByRole('alert')).toContainText('O Painel vai tentar novamente.');
    await expect(produced).toHaveText('680');

    await page.clock.fastForward(90_000);
    await page.clock.fastForward(1_000);
    await expect(produced).toHaveText('715');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(fixture.businessWrites).toEqual([]);
  });

}
