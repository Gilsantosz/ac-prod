import { expect, test } from 'playwright/test';
import { COLLECTION_USER, installCollectionBackend as install } from './collection-focus-fixture';

test.use({ serviceWorkers: 'block' });
test.setTimeout(90_000);

async function loginSystem(page) {
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(COLLECTION_USER.email);
  await page.getByLabel('Senha', { exact: true }).fill('credencial-sintetica');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page).not.toHaveURL(/login/);
}
async function loginOperator(page) {
  await page.goto('coleta');
  await page.getByLabel('Nome/Login do operador').fill('ana');
  await page.getByLabel('Matrícula').fill('0001');
  await page.getByRole('button', { name: 'Entrar na Produção' }).click();
  await expect(page.getByLabel('Identificação produtiva')).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByTestId('collection-lot-banner').first()).toContainText('26072640');
}
const shot = (page, testInfo, name) => page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: 'disabled' });

for (const theme of ['light', 'dark']) test(`Coleta sem menu lateral, consulta de peças e Modo Foco (${theme})`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const state = await install(page);
  await loginSystem(page);
  await loginOperator(page);
  const scanner = page.getByLabel('Identificação produtiva');

  // A Coleta cobre o menu lateral: fica a logomarca, que abre o menu.
  await expect(page.getByTestId('desktop-sidebar-slot')).toHaveCount(0);
  expect((await page.getByTestId('app-content').boundingBox()).width).toBe(1440);
  // Lote, pedido e carga na mesma faixa, com a carga vinda do vínculo do PCP.
  await expect(page.getByTestId('collection-lot-banner').first()).toContainText('Carga158204');
  await shot(page, testInfo, `01-coleta-${theme}`);
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Páginas do sistema' })).toBeVisible();
  await shot(page, testInfo, `02-coleta-menu-${theme}`);
  await page.keyboard.press('Escape');

  // Consulta por medidas, com vários resultados.
  await page.getByRole('button', { name: 'Consultar peça', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Consultar peça', exact: true });
  await search.getByRole('button', { name: 'Modelo', exact: true }).click();
  await search.getByRole('textbox').fill('lateral');
  await search.getByRole('textbox').press('Enter');
  await expect(search.getByRole('listitem')).toHaveCount(2);
  await search.getByRole('button', { name: 'Medidas', exact: true }).click();
  await search.getByRole('textbox').fill('700 x 350');
  await search.getByRole('button', { name: 'Buscar', exact: true }).click();
  await expect(search.getByRole('listitem')).toHaveCount(2);
  await search.getByRole('button', { name: 'Lote', exact: true }).click();
  await search.getByRole('textbox').fill('26072640');
  await search.getByRole('textbox').press('Enter');
  await expect(search.getByRole('listitem')).toHaveCount(6);
  await shot(page, testInfo, `03-consulta-${theme}`);
  // O resultado abre o mesmo detalhamento de Lotes e Pedidos, por cima da consulta.
  await search.getByRole('button', { name: /Abrir detalhes de Lateral direita/ }).click();
  const detail = page.getByRole('dialog', { name: 'Detalhes da peça' });
  await expect(detail).toContainText('58024176');
  await page.waitForTimeout(600);
  await shot(page, testInfo, `04-detalhamento-${theme}`);
  await page.keyboard.press('Escape');
  await expect(search).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();
  await expect(scanner).toBeFocused();
  expect(state.searches.map(item => Object.keys(item.filters)[0])).toEqual(['name', 'measure_search', 'lot']);

  // Modo Foco: histórico e indicadores sob demanda.
  await page.getByRole('button', { name: 'Modo Foco', exact: true }).click();
  const focus = page.getByTestId('collection-fullscreen-kiosk');
  await expect(focus.locator('.lf-production-input')).toBeFocused();
  const identity = focus.getByRole('region', { name: 'Lote, pedido e carga em coleta' });
  await expect(identity.getByRole('group', { name: 'Lote geral', exact: true })).toContainText('26072640');
  await expect(identity.getByRole('group', { name: 'Pedido', exact: true })).toContainText('143352Casa Modelo');
  await expect(identity.getByRole('group', { name: 'Carga', exact: true })).toContainText('158204');
  await shot(page, testInfo, `05-foco-${theme}`);
  await focus.getByRole('button', { name: 'Histórico', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Histórico da coleta', exact: true });
  await expect(history.getByText('Mostrando 34 de 34 leituras')).toBeVisible();
  await shot(page, testInfo, `06-historico-${theme}`);
  await history.getByRole('button', { name: 'Reprovadas', exact: true }).click();
  await expect(history.locator('.lf-history-row')).toHaveCount(5);
  await history.getByRole('button', { name: /^Abrir detalhes da peça/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Detalhes da peça' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(history).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();
  await focus.getByRole('button', { name: 'Indicadores', exact: true }).click();
  const indicators = page.getByRole('dialog', { name: 'Indicadores da coleta', exact: true });
  await expect(indicators.getByText('1.476 de 2.113 peças aprovadas · faltam 625')).toBeVisible();
  await expect(indicators.getByText('191 de 420 peças')).toBeVisible();
  await shot(page, testInfo, `07-indicadores-${theme}`);

  // "Manter na tela" deixa os dois ao lado da bipagem, e o leitor continua recebendo.
  await indicators.getByRole('button', { name: 'Manter na tela', exact: true }).click();
  await expect(indicators).toBeHidden();
  const aside = focus.getByRole('complementary', { name: 'Indicadores e últimas leituras' });
  await expect(aside.getByRole('table', { name: 'Leituras recentes da célula' })).toBeVisible();
  await expect(focus.locator('.lf-production-input')).toBeFocused();
  await aside.getByLabel('Status das leituras', { exact: true }).selectOption('approved');
  await expect(focus.locator('.lf-production-input')).toBeFocused();
  await aside.getByLabel('Status das leituras', { exact: true }).selectOption('all');
  await page.waitForTimeout(300);
  await shot(page, testInfo, `08-foco-painel-fixo-${theme}`);
  await focus.getByRole('button', { name: 'Consultar peça', exact: true }).click();
  // Leitor físico: código completo e Enter abrem o detalhamento direto; a leitura seguinte substitui a anterior.
  for (const [code, name] of [['58024174', 'Base inferior'], ['58024173', 'Prateleira fixa']]) {
    await expect(search.getByRole('textbox')).toBeFocused();
    await page.keyboard.type(code);
    await page.keyboard.press('Enter');
    const opened = page.getByRole('dialog', { name: 'Detalhes da peça' });
    await expect(opened).toContainText(name);
    await expect(page.locator('.lf-piece-search input[type="text"]')).toHaveValue(code);
    await page.keyboard.press('Escape');
    await expect(opened).toBeHidden();
  }
  await page.keyboard.press('Escape');
  await expect(focus.locator('.lf-production-input')).toBeFocused();
  // Detalhamento aberto pelo painel fixo também devolve o leitor ao fechar.
  await aside.getByRole('button', { name: 'Abrir detalhes da peça 58024176' }).click();
  await expect(page.getByRole('dialog', { name: 'Detalhes da peça' })).toContainText('Lateral direita');
  await page.keyboard.press('Escape');
  await expect(focus.locator('.lf-production-input')).toBeFocused();
  await focus.getByRole('button', { name: 'Tirar da tela', exact: true }).click();
  await expect(aside).toBeHidden();
  expect(errors).toEqual([]);
});

test('sair da Coleta para outra tela e voltar não pede novo login; setas voltam e avançam', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await install(page);
  await loginSystem(page);
  await loginOperator(page);
  const back = page.getByRole('button', { name: 'Ir para a tela anterior', exact: true });
  const forward = page.getByRole('button', { name: 'Ir para a tela seguinte', exact: true });
  await expect(forward).toBeDisabled();
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar no menu' }).fill('lotes e pedidos');
  await page.getByRole('link', { name: 'Consulta de Lotes e Pedidos', exact: true }).click();
  await expect(page).toHaveURL(/consulta-pedidos/);
  await expect(page.getByTestId('desktop-sidebar-slot')).toBeVisible();
  await expect(back).toBeEnabled();
  await expect(forward).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Consulta de Lotes e Pedidos' }).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await shot(page, testInfo, '09-setas-outra-tela');
  await back.click();
  await expect(page).toHaveURL(/coleta$/);
  await expect(page.getByText('Coleta retomada com Ana Souza')).toBeVisible();
  await expect(page.getByLabel('Identificação produtiva')).toBeEnabled();
  expect(state.logins).toBe(1);
  expect(state.logouts).toBe(0);
  await expect(forward).toBeEnabled();
  await forward.click();
  await expect(page).toHaveURL(/consulta-pedidos/);
  await expect(forward).toBeDisabled();
});

test('com prazo 0 a Coleta encerra o operador assim que sai da tela', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await install(page, { settings: { exitMinutes: 0 } });
  await loginSystem(page);
  await loginOperator(page);
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar no menu' }).fill('lotes e pedidos');
  await page.getByRole('link', { name: 'Consulta de Lotes e Pedidos', exact: true }).click();
  await expect.poll(() => state.logouts).toBe(1);
  await page.getByRole('button', { name: 'Ir para a tela anterior', exact: true }).click();
  await expect(page.getByLabel('Nome/Login do operador')).toBeVisible();
});

test('Configurações define o tempo fora da Coleta', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await install(page, { settings: { role: 'admin' } });
  await loginSystem(page);
  await page.goto('configuracoes');
  const exit = page.getByLabel('Tempo fora da Coleta em minutos');
  await expect(exit).toHaveValue('30');
  await exit.fill('45');
  await shot(page, testInfo, '10-configuracao-saida');
  await page.getByRole('button', { name: 'Salvar configurações', exact: true }).click();
  await expect.poll(() => state.saved?.collection_exit_minutes).toBe(45);
});

test('o prazo de saída é só da Coleta: o Apontamento continua pedindo identificação', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await install(page);
  await loginSystem(page);
  await loginOperator(page);
  const visit = async path => { await page.evaluate(to => { window.history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, `/ac-prod/${path}`); };
  const identification = page.getByLabel('Matrícula');

  // Olhar o Apontamento não entra em nome da operadora da Coleta nem a encerra.
  await visit('entrada');
  await expect(identification).toBeVisible();
  await visit('coleta');
  await expect(page.getByLabel('Identificação produtiva')).toBeEnabled({ timeout: 15_000 });
  expect(state.logins).toBe(1);

  // Quem se identifica no Apontamento sai dele ao trocar de tela, e a Coleta pede novo login.
  await visit('entrada');
  await page.getByLabel('Nome/Login do operador').fill('ana');
  await identification.fill('0001');
  await page.getByRole('button', { name: 'Entrar na Produção' }).click();
  await expect(identification).toBeHidden({ timeout: 15_000 });
  await visit('coleta');
  await expect(identification).toBeVisible();
  await visit('entrada');
  await expect(identification).toBeVisible();
  expect(state.logins).toBe(2);
});

test('no celular o campo, o Modo Foco e o painel cabem sem rolagem lateral', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page);
  await loginSystem(page);
  await loginOperator(page);
  const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('[data-app-scroll]').scrollWidth <= innerWidth);
  expect(await noSideScroll()).toBe(true);
  await shot(page, testInfo, '11-celular-coleta');
  await page.getByRole('button', { name: 'Consultar peça', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Consultar peça', exact: true });
  await search.getByRole('textbox').fill('lateral');
  await search.getByRole('textbox').press('Enter');
  await expect(search.getByRole('listitem')).toHaveCount(2);
  await shot(page, testInfo, '12-celular-consulta');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Modo Foco', exact: true }).click();
  const focus = page.getByTestId('collection-fullscreen-kiosk');
  await focus.getByRole('button', { name: 'Histórico', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Histórico da coleta', exact: true });
  expect(await history.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await shot(page, testInfo, '13-celular-historico');
  await page.keyboard.press('Escape');
  await focus.getByRole('button', { name: 'Manter na tela', exact: true }).click();
  await expect(focus.getByRole('complementary')).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, testInfo, '14-celular-foco');
  await focus.getByRole('complementary').screenshot({ path: testInfo.outputPath('15-celular-painel.png') });
  expect(await focus.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});
