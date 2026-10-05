import { expect, test } from 'playwright/test';
import { choosePcpSector, LSM, pcpFixture } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    return ['127.0.0.1', 'localhost', 'leoflow.net', 'uozuzdfvnufsjsonswag.supabase.co'].includes(host)
      ? route.continue() : route.abort();
  });
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  await page.goto('operadores');
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toBeVisible();
});

test('recolhe após selecionar com o mouse e retirar o cursor, inclusive no link ativo', async ({ page }) => {
  const sidebar = page.getByRole('complementary', { name: 'Navegação principal' });
  const slot = page.getByTestId('desktop-sidebar-slot');
  for (let selection = 0; selection < 2; selection++) {
    await sidebar.hover();
    await expect.poll(async () => (await slot.boundingBox()).width).toBe(240);
    await sidebar.getByRole('link', { name: 'Setores', exact: true }).click();
    await expect(page).toHaveURL(/\/setores$/);
    await page.mouse.move(600, 180);
    await expect.poll(async () => (await slot.boundingBox()).width).toBe(64);
    expect((await page.getByTestId('app-content').boundingBox()).y).toBe(0);
  }
});

test('mantém expansão enquanto o teclado navega dentro do menu', async ({ page }) => {
  const sidebar = page.getByRole('complementary', { name: 'Navegação principal' });
  const slot = page.getByTestId('desktop-sidebar-slot');
  await page.mouse.move(600, 180);
  await page.keyboard.press('Tab');
  await expect(sidebar.locator(':focus-visible')).toHaveCount(1);
  await expect.poll(async () => (await slot.boundingBox()).width).toBe(240);
  await page.mouse.move(700, 180);
  await expect.poll(async () => (await slot.boundingBox()).width).toBe(240);
  await page.getByPlaceholder('Buscar por nome, login ou matrícula...').click();
  await expect.poll(async () => (await slot.boundingBox()).width).toBe(64);
});
