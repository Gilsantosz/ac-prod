import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { operationDesignFixture } from './design-operations-fixture';

test.use({ serviceWorkers: 'block' });
test('bloco2 mantém histórico integrado ao PCP e relatório no menu e retira a página de baixas', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const state = await operationDesignFixture(page, baseURL, 'light');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('pcp/historico');
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  const menu = page.getByRole('complementary', { name: 'Navegação principal' });
  await expect(menu.getByRole('link', { name: 'Histórico de importações', exact: true })).toHaveCount(0);
  const destinations = [
    ['Gestão', 'Relatório de produção manual', '/relatorio-producao-manual', 'Relatório de produção manual'],
  ];
  const output = process.env.LEOFLOW_BLOCK2_NAV_OUTPUT || 'docs/design-block2/navigation';
  await mkdir(output, { recursive: true });
  for (const [group, label, path, heading] of destinations) {
    await page.mouse.move(700, 180); await menu.hover();
    const toggle = menu.getByRole('button', { name: group, exact: true });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    const link = menu.getByRole('link', { name: label, exact: true });
    await expect(link).toBeVisible(); await link.click();
    await expect(page).toHaveURL(url => url.pathname.endsWith(path));
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await page.mouse.move(700, 180); await menu.hover();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: `${output}/${path.split('/').at(-1)}-visible.png`, fullPage: true, animations: 'disabled' });
  }
  await page.goto('baixa-manual');
  const home = new URL(baseURL).pathname.replace(/\/$/, '');
  await expect(page).toHaveURL(url => url.pathname.replace(/\/$/, '') === home);
  await expect(page.getByRole('heading', { name: 'Baixas Manuais de Produção', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]); expect(state.businessWrites).toEqual([]);
  await writeFile(`${output}/receipt.json`, JSON.stringify({ passed: true, synthetic_transport: true, pages: ['/pcp/historico', ...destinations.map(([, , path]) => path)], history_integrated_in_pcp: true, history_sidebar_removed: true, page_errors: errors, business_writes: state.businessWrites }, null, 2));
});

test('abre as áreas internas e o posto de reposição pela navegação operacional', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const state = await operationDesignFixture(page, baseURL, 'light');
  const menu = page.getByRole('complementary', { name: 'Navegação principal' });

  await page.goto('qualidade');
  await page.getByRole('button', { name: /^Não Conformidades & 5W2H/ }).click();
  await expect(page.getByRole('heading', { name: 'Não Conformidades & 5W2H', exact: true })).toBeVisible();
  await page.goto('qualidade/controle-estatistico');
  const quality = page.getByRole('navigation', { name: 'Controle da qualidade' });
  await expect(quality.getByRole('button', { name: 'Não conformidades', exact: true })).toBeVisible();
  await quality.getByRole('link', { name: 'OEE', exact: true }).click();
  await expect(page).toHaveURL(/\/qualidade\/controle-estatistico\/oee$/);
  await expect(page.getByRole('heading', { name: 'OEE — Eficiência Global' })).toBeVisible();
  await menu.hover();
  await expect(menu.getByRole('link', { name: 'Controle Estatístico', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'OEE', exact: true })).toHaveCount(0);

  await page.goto('integridade-lote');
  const integrity = page.getByRole('navigation', { name: 'Áreas de Integridade do lote' });
  await integrity.getByRole('link', { name: 'Acompanhamento', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Acompanhamento e Previsão de Lotes', exact: true })).toBeVisible();
  await integrity.getByRole('link', { name: 'Integridade do lote', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Painel de Integridade de Lote', exact: true })).toBeVisible();

  await page.goto('reposicao');
  const shortcuts = page.getByRole('group', { name: 'Posto de reposição' });
  await expect(shortcuts.getByRole('button', { name: 'Gerenciar acessos' })).toBeVisible();
  await expect(shortcuts.getByRole('button', { name: 'Abrir posto' })).toBeVisible();
  await menu.hover();
  await menu.getByRole('link', { name: 'Posto de Reposição', exact: true }).click();
  await expect(page).toHaveURL(/\/reposicao\/posto$/);
  await expect(page.getByRole('heading', { name: 'Posto de Reposição', exact: true })).toBeVisible();
  expect(state.businessWrites).toEqual([]);
});
