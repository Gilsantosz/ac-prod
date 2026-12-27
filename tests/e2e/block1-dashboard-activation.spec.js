import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { operationDesignFixture } from './design-operations-fixture';

test.use({ serviceWorkers: 'block' });
test('Dashboard MES abre na central de Alertas e destaca a central no menu', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const state = await operationDesignFixture(page, baseURL, 'light');
  await page.route('**/rest/v1/rpc/get_mes_dashboard_*', route => {
    const summary = new URL(route.request().url()).pathname.endsWith('get_mes_dashboard_summary_v1');
    return route.fulfill({ contentType: 'application/json', headers: { 'content-range': '0-0/0', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(summary ? { complete: true, groups: [] } : []) });
  });
  await page.goto('alertas-mes');
  const menu = page.getByRole('complementary', { name: 'Navegação principal' });
  await menu.hover();
  await expect(menu.getByRole('link', { name: 'Dashboard MES', exact: true })).toHaveCount(0);
  await page.mouse.move(700, 180);
  const link = page.getByRole('navigation', { name: 'Áreas de Alertas MES' }).getByRole('link', { name: 'Dashboard MES', exact: true });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/alertas-mes\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Dashboard de Alertas MES', exact: true })).toBeVisible();
  await menu.hover();
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Alertas MES', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Nenhum alerta encontrado para os filtros selecionados.', { exact: true })).toBeVisible();
  expect(state.businessWrites).toEqual([]);
  await expect.poll(() => state.activityEvents.some(({event}) => event.action === 'page_access' && event.page === '/alertas-mes/dashboard')).toBe(true);
  const output = process.env.LEOFLOW_BLOCK1_ACTIVATION_OUTPUT || '/tmp/leoflow-block1-dashboard-activation';
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: `${output}/dashboard-visible-navigation.png`, fullPage: true });
});
