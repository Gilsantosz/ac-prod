import { expect, test } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { buildPanelGrid, gridById } from '../../src/lib/dashboardPanelLayout.js';
import { productivityReferenceFixture } from './productivity-reference-fixture';

test.use({ serviceWorkers: 'block', bypassCSP: true });
const phase = process.env.BLOCK1_CAPTURE_PHASE || 'after';
const output = `docs/design-block1/productivity/evidence/${phase}`;

for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']]) test(`productivity reference ${phase} ${width} ${theme}`, async ({ page, baseURL }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const fixture = await productivityReferenceFixture(page, baseURL);
  await mkdir(output, { recursive: true });
  await page.goto('');
  await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
  await expect(page.locator('[data-kpi="target"] .executive-kpi-value')).toHaveText('1.600');
  await expect(page.locator('[data-kpi="attainment"] .executive-kpi-value')).toHaveText('77,5%');
  await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toBeEnabled();
  if (phase === 'after' && width > 767) {
    const gap = await page.locator('.productivity-charts').evaluate(element => element.getBoundingClientRect().top - document.querySelector('[data-testid=executive-kpis]').getBoundingClientRect().bottom);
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
  await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
  if (phase === 'after') {
    await page.locator('.productivity-tv-info >summary').click();
    await expect(page.locator('.productivity-tv-info .executive-kpi-coverage >summary')).toHaveText('4/4 grupos com meta compatível');
    await page.locator('.productivity-tv-info >summary').click();
    if (width > 767) {
      const bounds = await page.locator('.productivity-tv-shell').evaluate(element => ({ scroll: element.scrollHeight, viewport: innerHeight, bottom: Math.max(...[...element.querySelectorAll('.dashboard-sortable-panel')].map(panel => panel.getBoundingClientRect().bottom)), gap: element.querySelector('.dashboard-sortable-panel').getBoundingClientRect().top - element.querySelector('[data-testid=executive-kpis]').getBoundingClientRect().bottom }));
      expect(bounds.scroll).toBeLessThanOrEqual(bounds.viewport + 1);
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewport - 10);
      expect(bounds.gap).toBeLessThanOrEqual(18);
    }
  }
  // A página 1 da TV é Produção × meta (7 dias); a distribuição por célula está na página 2.
  await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
  await page.getByRole('button', { name: 'Próximo', exact: true }).click();
  if (phase === 'after') await expect.poll(() => page.locator('.production-mix-visual').evaluate(element => {
    const svg = element.querySelector('svg'), total = element.querySelector('.production-mix-total');
    if (!svg || !total) return 9999;
    const a = svg.getBoundingClientRect(), b = total.getBoundingClientRect();
    return Math.abs(a.y + a.height / 2 - b.y - b.height / 2);
  })).toBeLessThan(2);
  await page.mouse.move(width - 2, 2);
  await page.screenshot({ path: `${output}/tv-${width}-${theme}.png`, animations: 'disabled' });
  expect(fixture.businessWrites).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
  await writeFile(`${output}/results-${width}-${theme}.json`, JSON.stringify({ phase, width, theme, errors, businessWrites: fixture.businessWrites, preferenceWrites: fixture.preferenceWrites }, null, 2));
});

if (phase === 'after') {
  test('Painel reproduz as proporções da referência validada em uma área de 1784 px', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1848, height: 1170 });
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    await productivityReferenceFixture(page, baseURL);
    await page.goto('');
    const workspace = page.locator('.productivity-workspace');
    await expect(workspace.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
    await expect(workspace.locator('.productivity-date-display')).toHaveText('31/10/2026');
    await expect(workspace.getByRole('table', { name: 'Andamento atual dos lotes PCP' })).toBeVisible();
    const geometry = await workspace.evaluate(element => {
      const surface = element.getBoundingClientRect();
      const bounds = node => {
        const box = node.getBoundingClientRect();
        return { x: Math.round(box.x - surface.x), y: Math.round(box.y - surface.y),
          right: Math.round(surface.right - box.right), h: Math.round(box.height) };
      };
      const cards = [...element.querySelectorAll('.report-executive-card')].map(bounds);
      const charts = ['cellChart', 'productionMix', 'shiftChart', 'hourly'].map(id => bounds(element.querySelector(`[data-panel-id="${id}"]`)));
      return { width: surface.width, cards, charts, trend: bounds(element.querySelector('[data-panel-id="goalTrend"]')), lots: bounds(element.querySelector('[data-panel-id="generalLotProgress"]')) };
    });
    expect(geometry.width).toBe(1784);
    expect(geometry.cards).toHaveLength(4);
    expect(geometry.cards[0].x).toBeGreaterThanOrEqual(30);
    expect(geometry.cards[0].x).toBeLessThanOrEqual(38);
    expect(geometry.cards.at(-1).right).toBeLessThanOrEqual(38);
    expect(geometry.cards[0].y).toBeGreaterThanOrEqual(161);
    expect(geometry.cards[0].y).toBeLessThanOrEqual(186);
    expect(geometry.cards[0].h).toBeGreaterThanOrEqual(135);
    expect(geometry.cards[0].h).toBeLessThanOrEqual(143);
    expect(new Set(geometry.charts.map(chart => chart.x)).size).toBe(4);
    expect(new Set(geometry.charts.map(chart => chart.y)).size).toBe(1);
    expect(geometry.charts[0].h).toBeGreaterThanOrEqual(320);
    expect(geometry.charts[0].h).toBeLessThanOrEqual(334);
    // Produção × meta (7 dias) abre a grade; a linha de gráficos e os lotes seguem logo abaixo.
    expect(geometry.trend.y).toBeLessThan(geometry.charts[0].y);
    const lotsGap = geometry.lots.y - (geometry.charts[0].y + geometry.charts[0].h);
    expect(lotsGap).toBeGreaterThanOrEqual(4);
    expect(lotsGap).toBeLessThanOrEqual(28);
    expect(geometry.lots.h).toBeGreaterThanOrEqual(320);
    expect(geometry.lots.h).toBeLessThanOrEqual(334);
    const labels = workspace.locator('[data-panel-id="cellChart"] .reference-chart-tick');
    await expect(labels).toHaveCount(4);
    expect(await labels.evaluateAll(nodes => nodes.every(node => node.getBBox().x >= 0))).toBe(true);
    for (const [id, selector, attribute] of [
      ['cellChart', '.recharts-bar-rectangle [fill^="url(#"]', 'fill'],
      ['shiftChart', '.recharts-bar-rectangle [fill^="url(#"]', 'fill'],
      ['productionMix', '.recharts-pie-sector path[fill^="url(#"]', 'fill'],
      ['hourly', '.recharts-line-curve[stroke^="url(#"]', 'stroke'],
    ]) {
      const mark = workspace.locator(`[data-panel-id="${id}"] ${selector}`).first();
      await expect(mark).toBeVisible();
      const gradient = await mark.evaluate((node, name) => {
        const reference = node.getAttribute(name)?.match(/^url\(#(.+)\)$/)?.[1];
        return [...(document.getElementById(reference)?.querySelectorAll('stop') ?? [])]
          .map(stop => getComputedStyle(stop).stopColor);
      }, attribute);
      expect(new Set(gradient).size).toBeGreaterThanOrEqual(2);
    }
    await mkdir(output, { recursive: true });
    await page.mouse.move(1846, 2);
    await workspace.screenshot({ path: `${output}/dashboard-reference-1784-light.png`, animations: 'disabled' });
  });

  test('layout salva só ao confirmar, permite arrastar, ocultar, redimensionar e persiste ao reabrir', async ({ page, baseURL }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('');
    const panels = page.locator('.dashboard-resizable-grid .dashboard-sortable-panel');
    await expect(panels).toHaveCount(6);
    await expect(panels.first()).toHaveAttribute('data-panel-id', 'goalTrend');
    await expect(page.locator('[data-panel-id=shiftChart] .reference-chart-legend')).toContainText('Meta');
    await expect(page.locator('[data-panel-id=shiftChart] [data-goal-marker="1350"]')).toBeVisible();
    await page.locator('[data-panel-id=shiftChart] .recharts-bar-rectangle').first().hover();
    await expect(page.locator('[data-panel-id=shiftChart] .recharts-tooltip-wrapper')).toContainText('Meta');
    await expect(page.locator('[data-panel-id=shiftChart] .recharts-tooltip-wrapper')).toContainText('1.350 peças');
    const boxes = await panels.evaluateAll(nodes => Object.fromEntries(nodes.map(node => { const box = node.getBoundingClientRect(); return [node.dataset.panelId, { x: Math.round(box.x), y: Math.round(box.y), height: box.height }]; })));
    const firstRow = [boxes.cellChart, boxes.productionMix, boxes.shiftChart, boxes.hourly];
    expect(new Set(firstRow.map(item => item.x)).size).toBe(4);
    expect(new Set(firstRow.map(item => item.y)).size).toBe(1);
    expect(new Set(firstRow.map(item => item.height)).size).toBe(1);
    expect(boxes.generalLotProgress.y).toBeGreaterThan(boxes.cellChart.y);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Configurar painéis/i });
    await expect(dialog.locator('.productivity-layout-list >.productivity-layout-row')).toHaveCount(6);
    await expect(dialog.locator('.productivity-layout-options')).not.toHaveAttribute('open');
    await dialog.locator('.productivity-layout-options >summary').click();
    await expect(dialog.getByRole('checkbox')).toHaveCount(11);
    await expect(dialog.getByRole('button', { name: 'Restaurar grade de 4 colunas', exact: true })).toBeVisible();
    await dialog.locator('.productivity-layout-options >summary').click();
    await dialog.getByRole('checkbox', { name: 'Mostrar Distribuição por célula', exact: true }).uncheck();
    await dialog.getByRole('radio', { name: 'Largura total de Comparativo por célula', exact: true }).check();
    expect(fixture.preferenceWrites).toEqual([]);
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(panels).toHaveCount(6);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    await expect(dialog.getByRole('checkbox', { name: 'Mostrar Distribuição por célula', exact: true })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: 'Normal de Comparativo por célula', exact: true })).toBeChecked();
    const handle = dialog.getByRole('button', { name: /^Arrastar Confirmações por hora/ });
    await handle.focus(); await page.keyboard.press('Space');
    const dragging = dialog.locator('.productivity-layout-row.is-dragging');
    await expect(dragging).toBeVisible();
    for (let step = 0; step < 4; step++) { const previous = await dragging.getAttribute('style'); await page.keyboard.press('ArrowUp'); await expect.poll(() => dragging.getAttribute('style')).not.toBe(previous); }
    await page.keyboard.press('Space');
    await expect.poll(() => dialog.locator('.productivity-layout-list >.productivity-layout-row').first().getAttribute('data-panel-id')).toBe('hourly');
    await dialog.getByRole('checkbox', { name: 'Mostrar Distribuição por célula', exact: true }).uncheck();
    await dialog.getByRole('radio', { name: 'Largura total de Comparativo por célula', exact: true }).check();
    expect(fixture.preferenceWrites).toEqual([]);
    await dialog.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
    await expect.poll(() => fixture.preferenceWrites.length).toBe(1);
    expect(fixture.profile.dashboard_layout).toMatchObject({ order: ['hourly', 'goalTrend', 'cellChart', 'productionMix', 'shiftChart', 'generalLotProgress', 'weeklyTrend', 'productivity', 'realtimeProgress', 'monthlyTracker', 'goalProgress'], hidden: expect.arrayContaining(['weeklyTrend', 'productionMix']), sizes: { cellChart: 'full' }, grid: { cellChart: { w: 12 } } });
    await page.reload();
    await expect(panels).toHaveCount(5);
    await expect(panels.first()).toHaveAttribute('data-panel-id', 'hourly');
    const hourly = panels.filter({ has: page.getByRole('heading', { name: 'Confirmações por hora', exact: true }) });
    const right = hourly.locator('.react-resizable-handle-e');
    await right.focus(); await page.keyboard.press('ArrowRight');
    await expect.poll(() => fixture.profile.dashboard_layout.grid.hourly.w).toBe(4);
    const heightBeforeResize = fixture.profile.dashboard_layout.grid.hourly.h;
    const south = await hourly.locator('.react-resizable-handle-s').boundingBox();
    await page.mouse.move(south.x + south.width / 2, south.y + south.height / 2); await page.mouse.down();
    await page.mouse.move(south.x + south.width / 2, south.y + south.height / 2 + 64, { steps: 8 }); await page.mouse.up();
    await expect.poll(() => fixture.profile.dashboard_layout.grid.hourly.h).toBeGreaterThan(heightBeforeResize);
    const saved = structuredClone(fixture.profile.dashboard_layout);
    await page.reload(); await expect(panels).toHaveCount(5);
    expect(fixture.profile.dashboard_layout).toEqual(saved);
    await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
    expect(fixture.businessWrites).toEqual([]); expect(fixture.state.mutations).toEqual([]);
  });

  test('grade legada e resize customizado permanecem até restaurar quatro colunas e salvar', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await productivityReferenceFixture(page, baseURL);
    const order = ['productionMix', 'cellChart', 'hourly', 'shiftChart', 'generalLotProgress', 'weeklyTrend', 'productivity', 'realtimeProgress', 'monthlyTracker', 'goalProgress'];
    const hidden = ['weeklyTrend', 'productivity', 'realtimeProgress', 'monthlyTracker', 'goalProgress'];
    const sizes = Object.fromEntries(order.map(id => [id, id === 'shiftChart' ? 'full' : 'half']));
    const grid = { productionMix: { x: 0, y: 0, w: 6, h: 11 }, cellChart: { x: 6, y: 0, w: 6, h: 11 }, hourly: { x: 0, y: 11, w: 6, h: 13 }, generalLotProgress: { x: 6, y: 11, w: 6, h: 11 }, shiftChart: { x: 0, y: 24, w: 12, h: 11 } };
    const legacyOrder = ['cellChart', 'productionMix', 'hourly', 'generalLotProgress', 'shiftChart', 'productivity', 'weeklyTrend', 'realtimeProgress', 'monthlyTracker', 'goalProgress'];
    const legacySizes = Object.fromEntries(order.map(id => [id, ['cellChart', 'productionMix', 'hourly', 'shiftChart', 'weeklyTrend'].includes(id) ? 'half' : 'full']));
    fixture.profile.dashboard_layout = { order: legacyOrder, hidden: [], sizes: legacySizes, grid: gridById(buildPanelGrid(legacyOrder, legacySizes)) };
    await page.goto('');
    const normalPanels = page.locator('.dashboard-resizable-grid .dashboard-sortable-panel');
    await expect(normalPanels).toHaveCount(6);
    await expect.poll(() => normalPanels.evaluateAll(nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().x))).size)).toBe(4);
    expect(fixture.preferenceWrites).toEqual([]);
    fixture.profile.dashboard_layout = { order, hidden, sizes, grid };
    await page.reload();
    await expect(page.locator('.dashboard-resizable-grid .dashboard-sortable-panel')).toHaveCount(6);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Configurar painéis/i });
    await dialog.locator('.productivity-layout-options >summary').click();
    await dialog.getByRole('button', { name: 'Restaurar grade de 4 colunas', exact: true }).click();
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect(fixture.preferenceWrites).toEqual([]); expect(fixture.profile.dashboard_layout.grid).toEqual(grid);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    await dialog.locator('.productivity-layout-options >summary').click();
    await dialog.getByRole('button', { name: 'Restaurar grade de 4 colunas', exact: true }).click();
    await dialog.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
    await expect.poll(() => fixture.preferenceWrites.length).toBe(1);
    expect(fixture.profile.dashboard_layout).toMatchObject({ order: ['goalTrend', ...order], hidden, sizes });
    expect(fixture.profile.dashboard_layout.grid.hourly).toMatchObject({ w: 3, h: 8 });
    expect(fixture.profile.dashboard_layout.grid.shiftChart.w).toBe(12);
    await page.reload();
    await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
    await page.mouse.move(1438, 2);
    await page.screenshot({ path: `${output}/legacy-restored-1440-light.png`, animations: 'disabled' });
    expect(fixture.businessWrites).toEqual([]);
  });

  test('TV alterna em20s, pausa, navega, troca layout e célula, atualiza e mantém controles únicos', async ({ page, baseURL }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.clock.install({ time: new Date('2026-10-31T12:00:00Z') });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('quiosque');
    const indicator = page.getByTestId('tv-page-indicator');
    await expect(indicator).toContainText('Painel 1 de 3');
    await expect(page.getByTestId('goal-trend-panel')).toBeVisible();
    await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
    await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toHaveCount(1);
    await page.clock.fastForward(20000); await expect(indicator).toContainText('Painel 2 de 3');
    await page.clock.fastForward(20000); await expect(indicator).toContainText('Painel 3 de 3');
    await expect(page.getByRole('table', { name: 'Andamento atual dos lotes PCP' })).toBeVisible();
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
    await page.clock.fastForward(40000); await expect(indicator).toContainText('Painel 3 de 3');
    await page.getByRole('button', { name: 'Próximo', exact: true }).click(); await expect(indicator).toContainText('Painel 1 de 3');
    await page.getByRole('button', { name: 'Anterior', exact: true }).click(); await expect(indicator).toContainText('Painel 3 de 3');
    await page.getByRole('button', { name: 'Alternar a cada 20 s', exact: true }).click();
    await page.clock.fastForward(20000); await expect(indicator).toContainText('Painel 1 de 3');
    await page.getByLabel('Layout do modo TV', { exact: true }).selectOption('single'); await expect(indicator).toContainText('Painel 1 de 6');
    await page.getByLabel('Layout do modo TV', { exact: true }).selectOption('all'); await expect(indicator).toContainText('Painel 1 de 1');
    await expect(page.getByRole('button', { name: 'Próximo', exact: true })).toBeDisabled();
    await page.getByLabel('Layout do modo TV', { exact: true }).selectOption('standard');
    await page.getByRole('combobox', { name: 'Célula do quiosque', exact: true }).click();
    await page.getByRole('option', { name: 'Embalagem', exact: true }).click();
    await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM · Embalagem');
    await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('620');
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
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
  test('TV mostra os quatro gráficos do Painel em 1298x732 claro', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1298, height: 732 });
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.goto('quiosque');
    await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM');
    // A página 1 é Produção × meta (7 dias); os quatro gráficos vêm na página 2.
    await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
    await page.getByRole('button', { name: 'Próximo', exact: true }).click();
    await expect(page.getByTestId('tv-page-indicator')).toContainText('Painel 2 de 3');
    await expect(page.locator('[data-kpi="produced"] .executive-kpi-value')).toHaveText('1.240');
    await expect(page.locator('[data-kpi="target"] .executive-kpi-value')).toHaveText('1.600');
    await expect(page.locator('[data-kpi="attainment"] .executive-kpi-value')).toHaveText('77,5%');
    await expect(page.locator('.productivity-tv-actions >button')).toHaveCount(6);
    await expect(page.locator('.dashboard-sortable-panel')).toHaveCount(4);
    // Reserve space for font metrics and wrapped text in the TV header.
    await page.locator('.productivity-tv-header').evaluate(header => {
      header.style.minHeight = `${header.getBoundingClientRect().height + 24}px`;
    });
    const bounds = await page.locator('.productivity-tv-shell').evaluate(element => ({
      width: innerWidth, height: innerHeight, scrollHeight: element.scrollHeight, scrollWidth: document.documentElement.scrollWidth,
      chartTop: element.querySelector('.dashboard-sortable-panel').getBoundingClientRect().top,
      kpiBottom: element.querySelector('[data-testid=executive-kpis]').getBoundingClientRect().bottom,
      chartBottom: Math.max(...[...element.querySelectorAll('.dashboard-sortable-panel')].map(panel => panel.getBoundingClientRect().bottom)),
      chartColumns: new Set([...element.querySelectorAll('.dashboard-sortable-panel')].map(panel => panel.getBoundingClientRect().left)).size,
    }));
    expect(bounds.chartTop - bounds.kpiBottom).toBeLessThanOrEqual(18);
    expect(bounds.chartBottom).toBeLessThanOrEqual(722);
    expect(bounds.scrollHeight).toBeLessThanOrEqual(733);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(1298);
    expect(bounds.chartColumns).toBe(4);
    expect(fixture.businessWrites).toEqual([]); expect(fixture.preferenceWrites).toEqual([]); expect(fixture.state.mutations).toEqual([]); expect(errors).toEqual([]);
    await page.mouse.move(1296, 2);
    await page.screenshot({ path: `${output}/tv-1298-light-reference.png`, animations: 'disabled' });
    await writeFile(`${output}/exact-reference-tv-1298-light.json`, JSON.stringify({ bounds, errors, businessWrites: fixture.businessWrites, preferenceWrites: fixture.preferenceWrites, standaloneKiosk: true }, null, 2));
  });

  test('Painel recupera a leitura de CSV e atualiza o total com a tela aberta', async ({ page, baseURL }) => {
    await page.clock.install({ time: new Date('2026-10-31T12:00:00Z') });
    const fixture = await productivityReferenceFixture(page, baseURL);
    await page.clock.setSystemTime(new Date('2026-10-31T12:00:00Z'));
    fixture.audit.pieces = 60;
    await page.goto('');
    const produced = page.locator('[data-kpi="produced"] .executive-kpi-value');
    await expect(produced).toHaveText('1.300');
    await page.clock.fastForward(33_000);
    await expect.poll(() => fixture.requests.filter(row => row.name === 'get_production_refresh_revision_v1').length).toBeGreaterThan(0);

    Object.assign(fixture.audit, { pieces: 95, revision: 1, timeoutOnce: true });
    await page.clock.fastForward(31_000);
    await page.clock.fastForward(1_000);
    await expect(page.getByRole('alert')).toContainText('O Painel vai tentar novamente.');
    await expect(produced).toHaveText('1.300');

    await page.clock.fastForward(90_000);
    await page.clock.fastForward(1_000);
    await expect(produced).toHaveText('1.335');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(fixture.businessWrites).toEqual([]);
  });

}
