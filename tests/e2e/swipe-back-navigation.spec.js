import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });

const swipe = async (page, deltaX, steps = 10) => {
  for (let index = 0; index < steps; index += 1) await page.mouse.wheel(deltaX, 0);
};

test('dois dedos no touchpad voltam uma única página e preservam rolagens horizontais', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await pcpFixture(page); await choosePcpSector(page, LSM);
  await page.goto('configuracoes');
  await expect(page.getByRole('heading', { name: 'Configurações', exact: true })).toBeVisible();
  const indicator = page.getByTestId('swipe-back-indicator');

  // Settings tabs replace the address, like every other page with tabs, so
  // "back" never stops on a duplicate of the same area.
  const position = () => page.evaluate(() => history.state?.idx);
  const start = await position();
  await page.getByRole('tab', { name: 'Logs do Sistema', exact: true }).click();
  await expect(page).toHaveURL(/tab=system-logs$/);
  await page.getByRole('tab', { name: 'Backups & Drive', exact: true }).click();
  await expect(page).toHaveURL(/tab=backups$/);
  expect(await position()).toBe(start);

  // In-app navigation through the menu: Configurações → Usuários → Setores.
  const menu = page.getByRole('complementary', { name: 'Navegação principal' });
  for (const label of ['Usuários', 'Setores']) {
    await page.mouse.move(700, 180); await menu.hover();
    const group = menu.getByRole('button', { name: 'Administração', exact: true });
    if (await group.getAttribute('aria-expanded') === 'false') await group.click();
    await menu.getByRole('link', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { name: label, exact: true }).first()).toBeVisible();
  }
  await expect(page).toHaveURL(/\/setores$/);

  // Swiping the fingers to the right with inertia goes back exactly once.
  await page.mouse.move(800, 300);
  await swipe(page, -45, 20);
  await expect(page).toHaveURL(/\/usuarios$/);
  await expect(page.getByRole('heading', { name: 'Usuários', exact: true }).first()).toBeVisible();
  await expect(indicator).toHaveCSS('opacity', '0');

  // A short or vertical gesture does not navigate.
  await swipe(page, -40, 2);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/usuarios$/);

  // A horizontally scrolled area keeps its own scroll before any navigation.
  await page.evaluate(() => {
    const strip = document.createElement('div');
    strip.id = 'swipe-strip';
    strip.style.cssText = 'position:fixed;left:200px;top:120px;width:300px;height:80px;overflow-x:auto;z-index:50;background:#fff';
    strip.innerHTML = '<div style="width:1500px;height:60px"></div>';
    document.querySelector('[data-testid="app-content"]').append(strip);
    strip.scrollLeft = 600;
  });
  await page.mouse.move(350, 160);
  await swipe(page, -40, 5);
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/usuarios$/);
  expect(await page.locator('#swipe-strip').evaluate(element => element.scrollLeft)).toBeLessThan(600);

  // Swiping the other direction is not "back": the app's indicator stays hidden.
  await page.mouse.move(800, 500);
  await page.mouse.wheel(45, 0);
  await expect(indicator).toHaveCSS('opacity', '0');
  expect(errors).toEqual([]);
});
