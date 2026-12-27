import { expect, test } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { choosePcpSector, LSM, pcpFixture, BACKEND_HOSTS, BACKEND_WEBSOCKET } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });

const groupNames = ['Operação', 'Consultas', 'Gestão', 'Pessoas e capacidade', 'Administração'];
const desktopSidebar = page => page.getByRole('complementary', { name: 'Navegação principal' });
const sidebarSlot = page => page.getByTestId('desktop-sidebar-slot');

async function expandSidebar(page) {
  await page.mouse.move(700, 180);
  await desktopSidebar(page).hover();
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
}

async function setGroup(sidebar, name, open) {
  const button = sidebar.getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== String(open)) await button.click();
  await expect(button).toHaveAttribute('aria-expanded', String(open));
}

async function capture(page, name) {
  if (!process.env.SIDEBAR_QA_SHOTS) return;
  await mkdir('task-evidence/sidebar-qa', { recursive: true });
  await page.locator('aside:visible nav').evaluateAll(elements => elements.forEach(element => { element.scrollTop = 0; }));
  await page.screenshot({ path: 'task-evidence/sidebar-qa/' + name + '.png', animations: 'disabled' });
}

async function expectThemeThumb(theme, dark) {
  await expect.poll(async () => {
    const track = await theme.locator('span[aria-hidden="true"]').boundingBox();
    const thumb = await theme.locator('span[aria-hidden="true"] > span').boundingBox();
    if (!track || !thumb) return false;
    const inside = thumb.x >= track.x && thumb.x + thumb.width <= track.x + track.width
      && thumb.y >= track.y && thumb.y + thumb.height <= track.y + track.height;
    return inside && (dark ? thumb.x >= track.x + track.width / 2 : thumb.x + thumb.width <= track.x + track.width / 2);
  }).toBe(true);
}

async function expectDashboardFiltersInsideMain(page) {
  const main = await page.getByTestId('app-content').boundingBox();
  const viewport = page.viewportSize();
  for (const label of ['Período do painel', 'Data do painel', 'Turno do painel', 'Célula do painel']) {
    const control = page.getByLabel(label, { exact: true });
    await expect(control).toBeVisible();
    // The date capsule includes its calendar icon and padding around the input.
    const bounds = await (label === 'Data do painel' ? control.locator('..') : control).boundingBox();
    expect(bounds.x, label + ' deve começar dentro do conteúdo').toBeGreaterThanOrEqual(main.x - 1);
    expect(bounds.x + bounds.width, label + ' deve terminar antes da borda direita').toBeLessThanOrEqual(Math.min(main.x + main.width, viewport.width) + 1);
    expect(bounds.y, label + ' deve começar dentro da altura visível').toBeGreaterThanOrEqual(main.y - 1);
    expect(bounds.y + bounds.height, label + ' deve terminar dentro da altura visível').toBeLessThanOrEqual(Math.min(main.y + main.height, viewport.height) + 1);
  }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    return ['127.0.0.1', 'localhost', 'leoflow.net', ...BACKEND_HOSTS].includes(host)
      ? route.continue() : route.abort();
  });
  await page.routeWebSocket(BACKEND_WEBSOCKET, socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  await page.goto('operadores');
  await expect(page.getByRole('heading', { name: 'Gestão de Operadores', exact: true })).toBeVisible();
});

test('fecha ao escolher uma página mesmo com o cursor sobre o rail, inclusive na página atual', async ({ page }) => {
  const sidebar = desktopSidebar(page);
  for (let selection = 0; selection < 2; selection++) {
    await expandSidebar(page);
    await setGroup(sidebar, 'Administração', true);
    // Keep the pointer within the collapsed 64px rail. Navigation must close
    // without requiring mouseleave or immediately reopening beneath the pointer.
    await sidebar.getByRole('link', { name: 'Setores', exact: true }).click({ position: { x: 18, y: 18 } });
    await expect(page).toHaveURL(/\/setores$/);
    await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
    await page.waitForTimeout(250);
    await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
    const topbar = page.locator('.lf-workspace-topbar');
    await expect(topbar).toBeVisible();
    await expect(topbar.getByText('Setores', { exact: true })).toBeVisible();
    const header = await topbar.boundingBox();
    const content = await page.getByTestId('app-content').boundingBox();
    expect((await sidebarSlot(page).boundingBox()).y).toBe(0);
    expect(header.y).toBe(0);
    expect(header.height).toBe(56);
    expect(content.y).toBe(header.y + header.height);
    expect(content.x).toBe(header.x);
    expect(content.width).toBe(header.width);
    await expect(sidebar.getByLabel('Trocar setor')).toBeEnabled();
    await expect(sidebar.getByLabel('Trocar setor')).toHaveValue(LSM);
  }
});

for (const width of [1440, 1024]) {
  test('abre por cima da página sem mover nem encolher o conteúdo: ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const main = page.getByTestId('app-content');
    const heading = page.getByRole('heading', { name: 'Gestão de Operadores', exact: true });
    await page.mouse.move(700, 180);
    await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
    const before = { main: await main.boundingBox(), heading: await heading.boundingBox() };
    expect(before.main.x).toBe(64);
    await expandSidebar(page);
    expect({ main: await main.boundingBox(), heading: await heading.boundingBox() }).toEqual(before);
    expect((await sidebarSlot(page).boundingBox()).width).toBe(64);
    // O menu aberto fica na frente da página em toda a sua altura.
    expect(await desktopSidebar(page).evaluate(menu => [40, 200, 450, 860].every(y => menu.contains(document.elementFromPoint(280, y))))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.mouse.move(700, 180);
    await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
  });
}

test('mantém expansão enquanto o teclado navega dentro do menu', async ({ page }) => {
  const sidebar = desktopSidebar(page);
  await page.mouse.move(700, 180);
  await page.keyboard.press('Tab');
  await expect(sidebar.locator(':focus-visible')).toHaveCount(1);
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
  await page.mouse.move(700, 180);
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
  await page.getByPlaceholder('Buscar por nome, login ou matrícula...').click();
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
});

test('alterar somente a consulta da página preserva o foco das próprias abas', async ({ page }) => {
  await page.goto('rastreabilidade');
  const search = page.getByRole('tab', { name: 'Buscar', exact: true });
  await search.click();
  await expect(page).toHaveURL(/tab=search/);
  await expect(search).toBeFocused();
  const history = page.locator('[role=tab][aria-controls$="-content-timeline"]');
  await expect(history).toHaveAccessibleName('Lotes');
  await history.click();
  await expect(page).toHaveURL(/tab=timeline/);
  await expect(history).toHaveAccessibleName('Histórico');
  await expect(history).toBeFocused();
});

test('grupos expandem e recolhem sem fechar, e o grupo atual abre ao carregar a página', async ({ page }) => {
  const sidebar = desktopSidebar(page);
  await expandSidebar(page);
  await expect(sidebar.getByRole('button', { name: 'Pessoas e capacidade', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar.getByRole('link', { name: 'Operadores', exact: true })).toHaveAttribute('aria-current', 'page');
  await setGroup(sidebar, 'Operação', true);
  await expect(sidebar.getByRole('link', { name: 'Kanban', exact: true })).toBeVisible();
  await setGroup(sidebar, 'Operação', false);
  await expect(sidebar.getByRole('link', { name: 'Kanban', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
});

test('lembra os grupos preferidos e reabre o grupo da página atual após recarregar', async ({ page }) => {
  const sidebar = desktopSidebar(page);
  await expandSidebar(page);
  await setGroup(sidebar, 'Gestão', true);
  await setGroup(sidebar, 'Operação', false);
  await setGroup(sidebar, 'Pessoas e capacidade', false);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Gestão de Operadores', exact: true })).toBeVisible();
  await expandSidebar(page);
  await expect(sidebar.getByRole('button', { name: 'Gestão', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar.getByRole('button', { name: 'Operação', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar.getByRole('button', { name: 'Pessoas e capacidade', exact: true })).toHaveAttribute('aria-expanded', 'true');
});

test('busca sem acentos abre resultados temporários, mantém o menu aberto e fecha ao navegar', async ({ page }) => {
  const sidebar = desktopSidebar(page);
  await expandSidebar(page);
  await setGroup(sidebar, 'Operação', false);
  const search = sidebar.getByRole('searchbox', { name: 'Buscar no menu', exact: true });
  await search.fill('reposicao');
  await expect(sidebar.locator('nav a')).toHaveCount(2);
  await expect(sidebar.getByRole('link', { name: 'Posto de Reposição', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Reposição', exact: true })).toBeVisible();
  await page.getByPlaceholder('Buscar por nome, login ou matrícula...').click();
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
  await sidebar.getByRole('button', { name: 'Limpar busca do menu', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(sidebar.getByRole('button', { name: 'Operação', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await search.fill('zzz-nao-existe');
  await expect(sidebar.locator('nav a')).toHaveCount(0);
  await expect(sidebar.getByText(/nenhum/i)).toBeVisible();
  await search.fill('reposicao');
  await sidebar.getByRole('link', { name: 'Reposição', exact: true }).click();
  await expect(page).toHaveURL(/\/reposicao$/);
  await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
  await expandSidebar(page);
  await expect(search).toHaveValue('');
});

const verticalGeometry = sidebar => sidebar.evaluate(element => {
  const nav = element.querySelector('nav');
  const footer = element.querySelector('[data-testid="sidebar-footer"]');
  const vertical = item => ({ y: item.getBoundingClientRect().y, height: item.getBoundingClientRect().height });
  return {
    nav: { ...vertical(nav), scrollTop: nav.scrollTop, scrollHeight: nav.scrollHeight },
    links: [...nav.querySelectorAll('a')].map(link => ({ path: link.pathname, ...vertical(link) })),
    groups: [...nav.querySelectorAll('button[aria-expanded]')].map(button => ({ name: button.getAttribute('aria-label'), ...vertical(button) })),
    footer: vertical(footer),
    footerButtonsFit: [...footer.querySelectorAll('button')].every(button => {
      const bounds = button.getBoundingClientRect(), outer = footer.getBoundingClientRect();
      return bounds.top >= outer.top && bounds.bottom <= outer.bottom && bounds.left >= outer.left && bounds.right <= outer.right;
    }),
  };
});

for (const viewport of [{ width: 1440, height: 1000 }, { width: 1366, height: 768 }]) {
  test('mantém posições verticais e rodapé fixo ao expandir e rolar: ' + viewport.width + '×' + viewport.height, async ({ page }) => {
    await page.setViewportSize(viewport);
    const sidebar = desktopSidebar(page);
    await expandSidebar(page);
    for (const name of groupNames) await setGroup(sidebar, name, true);
    const nav = sidebar.locator('nav');
    expect(await nav.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    for (const position of ['top', 'bottom']) {
      await page.mouse.move(700, 180);
      await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
      await nav.evaluate((element, next) => { element.scrollTop = next === 'top' ? 0 : element.scrollHeight; }, position);
      const collapsed = await verticalGeometry(sidebar);
      expect(collapsed.footerButtonsFit).toBe(true);
      await sidebar.hover();
      await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
      expect(await verticalGeometry(sidebar)).toEqual(collapsed);
      await page.mouse.move(700, 180);
      await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
      expect(await verticalGeometry(sidebar)).toEqual(collapsed);
    }
  });

  test('clique no ícone recolhido de Reposição não aciona Alertas MES: ' + viewport.width + '×' + viewport.height, async ({ page }) => {
    await page.setViewportSize(viewport);
    const sidebar = desktopSidebar(page);
    await expandSidebar(page);
    await setGroup(sidebar, 'Operação', true);
    await page.mouse.move(700, 180);
    await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(64);
    const replacement = sidebar.getByRole('link', { name: 'Reposição', exact: true });
    await replacement.scrollIntoViewIfNeeded();
    const box = await replacement.boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(point.x, point.y);
    await expect.poll(async () => (await desktopSidebar(page).boundingBox()).width).toBe(296);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.pathname, point);
    expect(hit).toMatch(/\/reposicao$/);
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(/\/reposicao$/);
  });

  test('tema e rodapé permanecem acessíveis nos dois modos: ' + viewport.width + '×' + viewport.height, async ({ page }) => {
    await page.setViewportSize(viewport);
    const sidebar = desktopSidebar(page);
    await expandSidebar(page);
    await setGroup(sidebar, 'Operação', true);
    await setGroup(sidebar, 'Consultas', true);
    await sidebar.getByRole('link', { name: 'Painéis', exact: true }).click();
    await expandSidebar(page);
    await setGroup(sidebar, 'Pessoas e capacidade', false);
    const theme = sidebar.getByRole('switch', { name: 'Modo escuro', exact: true });
    await theme.click();
    await expect(theme).toHaveAttribute('aria-checked', 'true');
    await expectThemeThumb(theme, true);
    await expect(page.locator('html')).toHaveClass(/dark/);
    expect((await verticalGeometry(sidebar)).footerButtonsFit).toBe(true);
    await expectDashboardFiltersInsideMain(page);
    await capture(page, 'desktop-' + viewport.width + '-dark');
    await theme.click();
    await expect(theme).toHaveAttribute('aria-checked', 'false');
    await expectThemeThumb(theme, false);
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expectDashboardFiltersInsideMain(page);
    await capture(page, 'desktop-' + viewport.width + '-light');
  });
}

test('menu móvel mantém setor, busca, rolagem central e fecha ao selecionar Reposição', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(desktopSidebar(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Menu móvel', exact: true });
  const menu = page.getByRole('complementary', { name: 'Menu móvel', exact: true });
  await expect(dialog).toBeVisible();
  const assistant = await page.locator('button[aria-label="Abrir Copilot Industrial"]').boundingBox();
  expect(assistant).not.toBeNull();
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'),
    { x: assistant.x + assistant.width / 2, y: assistant.y + assistant.height / 2 })).not.toBe('Abrir Copilot Industrial');
  await expect(menu.getByLabel('Trocar setor')).toHaveValue(LSM);
  for (const name of groupNames) await setGroup(menu, name, true);
  const nav = menu.locator('nav');
  expect(await nav.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  const footer = await menu.getByTestId('sidebar-footer').boundingBox();
  await nav.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(await menu.getByTestId('sidebar-footer').boundingBox()).toEqual(footer);
  await nav.evaluate(element => { element.scrollTop = 0; });
  const theme = menu.getByRole('switch', { name: 'Modo escuro', exact: true });
  await theme.click();
  await expect(theme).toHaveAttribute('aria-checked', 'true');
  await expectThemeThumb(theme, true);
  await capture(page, 'mobile-dark');
  await theme.click();
  await expect(theme).toHaveAttribute('aria-checked', 'false');
  await expectThemeThumb(theme, false);
  await capture(page, 'mobile-light');
  await menu.getByRole('button', { name: /^Perfil de / }).click();
  const logout = page.getByRole('menuitem', { name: 'Sair do sistema', exact: true });
  await expect(logout).toBeVisible();
  expect(await logout.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const target = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    return target === element || element.contains(target);
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(logout).toHaveCount(0);
  await expect(dialog).toBeVisible();
  const search = menu.getByRole('searchbox', { name: 'Buscar no menu', exact: true });
  await search.fill('reposicao');
  await expect(menu.getByRole('link', { name: 'Reposição', exact: true })).toBeVisible();
  await menu.getByRole('link', { name: 'Reposição', exact: true }).click();
  await expect(page).toHaveURL(/\/reposicao$/);
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('menu móvel fecha com Escape e devolve o foco ao botão de abertura', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const open = page.getByRole('button', { name: 'Abrir menu', exact: true });
  await open.click();
  await expect(page.getByRole('dialog', { name: 'Menu móvel', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Menu móvel', exact: true })).toHaveCount(0);
  await expect(open).toBeFocused();
});
