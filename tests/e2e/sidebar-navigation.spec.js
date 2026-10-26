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
  await expect(page.getByRole('heading', { name: 'Gestão de Operadores', exact: true })).toBeVisible();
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

const verticalGeometry = sidebar => sidebar.evaluate(element => {
  const nav = element.querySelector('nav');
  const footer = element.lastElementChild;
  const vertical = item => ({ y: item.getBoundingClientRect().y, height: item.getBoundingClientRect().height });
  return {
    nav: { ...vertical(nav), scrollTop: nav.scrollTop, scrollHeight: nav.scrollHeight },
    links: [...nav.querySelectorAll('a')].map(link => ({ path: link.pathname, ...vertical(link) })),
    footer: vertical(footer),
    footerButtonsFit: [...footer.querySelectorAll('button')].every(button => {
      const bounds = button.getBoundingClientRect(), outer = footer.getBoundingClientRect();
      return bounds.top >= outer.top && bounds.bottom <= outer.bottom && bounds.left >= outer.left && bounds.right <= outer.right;
    }),
  };
});

for (const viewport of [{ width: 1440, height: 1000 }, { width: 1366, height: 768 }]) {
  test(`mantém posições verticais ao expandir, inclusive com rolagem: ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const sidebar = page.getByRole('complementary', { name: 'Navegação principal' });
    const slot = page.getByTestId('desktop-sidebar-slot');
    const nav = sidebar.locator('nav');
    for (const position of ['top', 'bottom']) {
      await page.mouse.move(700, 180);
      await expect.poll(async () => (await slot.boundingBox()).width).toBe(64);
      await nav.evaluate((element, next) => { element.scrollTop = next === 'top' ? 0 : element.scrollHeight; }, position);
      const collapsed = await verticalGeometry(sidebar);
      expect(collapsed.footerButtonsFit).toBe(true);
      await sidebar.hover();
      await expect.poll(async () => (await slot.boundingBox()).width).toBe(240);
      expect(await verticalGeometry(sidebar)).toEqual(collapsed);
      await page.mouse.move(700, 180);
      await expect.poll(async () => (await slot.boundingBox()).width).toBe(64);
      expect(await verticalGeometry(sidebar)).toEqual(collapsed);
    }
  });

  test(`clique no ícone recolhido de Reposição não aciona Alertas MES: ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const sidebar = page.getByRole('complementary', { name: 'Navegação principal' });
    const slot = page.getByTestId('desktop-sidebar-slot');
    await page.mouse.move(700, 180);
    await expect.poll(async () => (await slot.boundingBox()).width).toBe(64);
    const replacement = sidebar.getByRole('link', { name: 'Reposição', exact: true });
    await replacement.scrollIntoViewIfNeeded();
    const box = await replacement.boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(point.x, point.y);
    await expect.poll(async () => (await slot.boundingBox()).width).toBe(240);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.pathname, point);
    expect(hit).toMatch(/\/reposicao$/);
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(/\/reposicao$/);
  });
}

test('menu móvel mantém rolagem e fecha ao selecionar Reposição', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('complementary', { name: 'Navegação principal' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  const menu = page.getByRole('complementary', { name: 'Menu móvel' });
  await expect(menu).toBeVisible();
  const nav = menu.locator('nav');
  expect(await nav.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await menu.getByRole('link', { name: 'Reposição', exact: true }).click();
  await expect(page).toHaveURL(/\/reposicao$/);
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
