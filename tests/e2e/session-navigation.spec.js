import { test, expect } from 'playwright/test';
import { pageInteractivityFixture } from './page-interactivity-fixture';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test('reabrir o app pela raiz restaura a página da sessão ativa', async ({ page, baseURL }) => {
  const state = await pageInteractivityFixture(page, baseURL);
  const path = 'pcp/historico?consulta=16001#arquivos';
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  // Mobile OS may discard the document and relaunch the manifest start_url.
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(baseURL);
  await expect(page).toHaveURL(new URL(path, baseURL).href);
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  await page.goto('login');
  await expect(page).toHaveURL(new URL(path, baseURL).href);
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  expect(state.businessWrites).toEqual([]);
});

test('suspensão, foco e renovação da sessão preservam a consulta montada', async ({ page, baseURL, context }) => {
  const state = await pageInteractivityFixture(page, baseURL);
  await page.goto('consulta-mobile');
  const input = page.locator('#lf-locate-query');
  await input.fill('Lateral 16001');
  await input.evaluate(element => { element.dataset.navigationProbe = 'same-element'; });
  const requestsBefore = state.requests.filter(item => item.path === '/auth/v1/user').length;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => state.requests.filter(item => item.path === '/auth/v1/user').length).toBeGreaterThan(requestsBefore);
  await expect(input).toHaveValue('Lateral 16001');
  await expect(input).toHaveAttribute('data-navigation-probe', 'same-element');
  await expect(page).toHaveURL(new URL('consulta-mobile', baseURL).href);
  expect(state.businessWrites).toEqual([]);
});

test('recarga, link direto e comando de início respeitam a navegação escolhida', async ({ page, baseURL }) => {
  await pageInteractivityFixture(page, baseURL);
  const path = 'pcp/historico?consulta=16001#arquivos';
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new URL(path, baseURL).href);
  await page.goto('consulta-mobile');
  await expect(page.getByRole('heading', { name: 'Localizar peça', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Leo Flow', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Painéis de Produtividade', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Localizar peça', exact: true })).toBeVisible();
});

test('logout elimina o destino anterior e novo login abre a página padrão', async ({ page, baseURL }) => {
  await pageInteractivityFixture(page, baseURL);
  await page.goto('pcp/historico');
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  await page.getByRole('button', { name: 'Perfil de Administrador de teste', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sair do sistema', exact: true }).click();
  await expect(page.getByLabel('E-mail Corporativo')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('leoflow:session-navigation:v1'))).toBeNull();
  await page.getByLabel('E-mail Corporativo').fill('admin.fixture@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('SyntheticFixture123!');
  await page.getByRole('button', { name: 'Entrar no Leo Flow', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Painéis de Produtividade', exact: true })).toBeVisible();
  await expect(page).toHaveURL(url => url.pathname.replace(/\/$/, '') === new URL(baseURL).pathname.replace(/\/$/, '') && !url.search && !url.hash);
});

test('falha temporária ao recuperar a sessão conserva a URL até a conexão voltar', async ({ page, baseURL }) => {
  await pageInteractivityFixture(page, baseURL);
  const path = 'pcp/historico?consulta=16001#arquivos';
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  let unavailable = true;
  await page.route('**/auth/v1/user', route => unavailable
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic wake-up network failure' }) })
    : route.fallback());
  await page.reload();
  await expect(page.getByRole('button', { name: 'Tentar novamente', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new URL(path, baseURL).href);
  unavailable = false;
  await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new URL(path, baseURL).href);
});

test('endereço legado preserva os parâmetros ao abrir no domínio raiz', async ({ page, baseURL }) => {
  test.skip(new URL(baseURL).pathname !== '/', 'O redirecionamento legado só existe na publicação pela raiz.');
  await pageInteractivityFixture(page, baseURL);
  const path = 'pcp/historico?consulta=16001#arquivos';
  await page.goto(`ac-prod/${path}`);
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new URL(path, baseURL).href);
});
