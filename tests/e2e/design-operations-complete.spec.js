import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { operationDesignFixture as fixture } from './design-operations-fixture';
import { PCP_BATCH } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
const phase = process.env.LEOFLOW_DESIGN_PHASE || 'after';
const output = process.env.LEOFLOW_DESIGN_OUTPUT || '/tmp/leoflow-design-complete-operations';

for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`operações completas ${config.width} ${config.theme}`, async ({ page, baseURL }) => {
    test.setTimeout(180000);
    await page.setViewportSize(config);
    const state = await fixture(page, baseURL, config.theme), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const results = [], directory = `${output}/${phase}`;
    await mkdir(directory, { recursive: true });
    const capture = async (key, path, ready, prepare) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: ready, exact: true }).first()).toBeVisible();
      if (prepare) await prepare();
      await page.waitForTimeout(250);
      const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
      expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 1);
      const filename = `${key}-${config.width}-${config.theme}.png`;
      await page.screenshot({ path: `${directory}/${filename}`, fullPage: true });
      results.push({ key, path, phase, theme: config.theme, width: config.width, filename, no_overflow: true });
    };
    await capture('kanban', 'rastreabilidade', 'Kanban');
    await capture('kanban-search', 'rastreabilidade?tab=search&q=PROG_A', phase === 'before' ? 'Kanban' : 'Buscar', async () => { await expect(page.getByRole('article').first()).toBeVisible(); });
    await capture('kanban-history', 'rastreabilidade?tab=timeline', 'Kanban', async () => { await expect(page.getByRole('button', { name: /L1001/ })).toBeVisible({ timeout: 12000 }); await page.getByRole('button', { name: /L1001/ }).click(); await expect(page.getByText('Histórico de Coleta', { exact: true })).toBeVisible(); });
    await capture('pcp-import', 'pcp', 'PCP / Retaguarda');
    await capture('pcp-history', 'pcp?tab=history', phase === 'before' ? 'PCP / Retaguarda' : 'Histórico de importações');
    await capture('collection-identification', 'coleta', 'Coleta / Bipagem');
    await capture('entry', 'entrada', phase === 'before' ? 'Coleta / Bipagem' : 'Apontamento MES', async () => {
      await expect(page.getByLabel('Nome/Login do operador')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Entrar na Produção', exact: true })).toBeDisabled();
      await expect(page.getByRole('tab', { name: 'Manual Rápido', exact: true })).toHaveCount(0);
    });
    await capture('replacement', 'reposicao', 'Reposição MES');
    await capture('replacement-station', 'reposicao/posto', 'Posto de Reposição');
    await capture('consultation', `consulta-pedidos?kind=general_lot&id=${PCP_BATCH}`, 'Consulta de Lotes e Pedidos');
    await capture('mobile-consultation', 'consulta-mobile', 'Localizar peça');
    await capture('saved-labels', 'etiquetas-salvas', 'Etiquetas salvas');
    await capture('joinery', 'marcenaria', 'Marcenaria');
    await capture('routes', 'rotas-produtivas', 'Rotas Produtivas MES');
    await capture('integrity', 'integridade-lote', 'Painel de Integridade de Lote');
    await capture('tracking', 'acompanhamento-lotes', 'Acompanhamento e Previsão de Lotes');
    expect(errors).toEqual([]);
    expect(state.businessWrites).toEqual([]);
    await writeFile(`${directory}/results-${config.width}-${config.theme}.json`, JSON.stringify({ passed: true, synthetic_backend: true, production_writes: 0, results }, null, 2));
  });
}
