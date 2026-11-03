import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { operationDesignFixture } from './design-operations-fixture';

test.use({ serviceWorkers: 'block' });
test('bloco2 mantém histórico integrado ao PCP e páginas de relatório e baixa no menu real', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const state = await operationDesignFixture(page, baseURL, 'light');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('pcp/historico');
  await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
  const menu = page.getByRole('complementary', { name: 'Navegação principal' });
  await expect(menu.getByRole('link', { name: 'Histórico de importações', exact: true })).toHaveCount(0);
  const destinations = [
    ['Gestão', 'Relatório de produção manual', '/relatorio-producao-manual', 'Relatório de produção manual'],
    ['Operação', 'Baixas Manuais de Produção', '/baixa-manual', 'Baixas Manuais de Produção'],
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
  expect(errors).toEqual([]); expect(state.businessWrites).toEqual([]);
  await writeFile(`${output}/receipt.json`, JSON.stringify({ passed: true, synthetic_transport: true, pages: ['/pcp/historico', ...destinations.map(([, , path]) => path)], history_integrated_in_pcp: true, history_sidebar_removed: true, page_errors: errors, business_writes: state.businessWrites }, null, 2));
});
