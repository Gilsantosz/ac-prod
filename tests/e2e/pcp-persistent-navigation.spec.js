import { test, expect } from 'playwright/test';
import { operationDesignFixture } from './design-operations-fixture';

test.use({ serviceWorkers: 'block' });
for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 1440, height: 1000, theme: 'dark' }, { width: 390, height: 844, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`PCP mantém navegação no Histórico ${config.width} ${config.theme}`, async ({ page, baseURL }, testInfo) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: config.width, height: config.height });
    const state = await operationDesignFixture(page, baseURL, config.theme);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const route of ['pcp', 'pcp?tab=history', 'pcp/historico']) {
      await page.goto(route);
      const nav = page.getByRole('navigation', { name: 'Seções do PCP', exact: true });
      await expect(nav).toBeVisible();
      // Administrador: Importar, Histórico e a conferência dos desenhos (somente leitura).
      await expect(nav.getByRole('button')).toHaveCount(3);
      await expect(nav.getByRole('button', { name: /^Conferir desenhos/ })).toBeVisible();
      const importer = nav.getByRole('button', { name: /^Importar arquivos/ });
      const history = nav.getByRole('button', { name: /^Histórico/ });
      if (route !== 'pcp') {
        await expect(history).toHaveAttribute('aria-current', 'page');
        await importer.click();
      }
      await expect(importer).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('button', { name: 'Selecionar arquivos', exact: true })).toBeVisible();
      await history.click();
      await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
      await expect(nav).toBeVisible();
      await expect(history).toHaveAttribute('aria-current', 'page');
      await expect(importer).toBeVisible();
      await expect(importer).not.toHaveAttribute('aria-current');
      if (route === 'pcp') await page.screenshot({ path: testInfo.outputPath(`pcp-history-navigation-${config.width}-${config.theme}.png`), fullPage: true });
      await importer.click();
      await expect(page.getByRole('heading', { name: 'PCP / Retaguarda', exact: true })).toBeVisible();
      await expect(importer).toHaveAttribute('aria-current', 'page');
      await expect(history).not.toHaveAttribute('aria-current');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    expect(errors).toEqual([]);
    expect(state.businessWrites).toEqual([]);
  });
}

test('PCP mantém somente Histórico para leitor sem permissão de importar', async ({ page, baseURL }) => {
  test.setTimeout(60000);
  const state = await operationDesignFixture(page, baseURL, 'light');
  const profile = { id: '00000000-0000-4000-8000-000000000001', email: 'admin.fixture@example.test', name: 'Consulta sintética', role: 'viewer', active: true, permissions: { view_pcp: true, manage_pcp: false, view_dashboards: true } };
  await page.route('**/rest/v1/profiles?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(route.request().headers().accept?.includes('object+json') ? profile : [profile]) }));
  for (const route of ['pcp?tab=import', 'pcp?tab=history', 'pcp/historico']) {
    await page.goto(route);
    const nav = page.getByRole('navigation', { name: 'Seções do PCP', exact: true });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('button')).toHaveCount(1);
    await expect(nav.getByRole('button', { name: /^Histórico/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: /Importar arquivos/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Selecionar arquivos', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  }
  expect(state.businessWrites).toEqual([]);
});
