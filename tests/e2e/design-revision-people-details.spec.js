import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { peopleAdminDesignFixture, PEOPLE_DESIGN_RANGE } from './people-admin-design-fixture';

test.use({ serviceWorkers: 'block' });
for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`people detail evidence ${config.width} ${config.theme}`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize(config);
    const { writes } = await peopleAdminDesignFixture(page, config.theme);
    const phase = process.env.DESIGN_REVIEW_PHASE || 'after';
    const directory = `docs/design-revision/evidence/${phase}`;
    await mkdir(directory, { recursive: true });
    const capture = async id => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id).toBe(true);
      await page.screenshot({ path: `${directory}/${id}-${config.width}-${config.theme}.png`, fullPage: true });
    };
    await page.goto('operadores');
    await page.getByRole('button', { name: 'Cartões', exact: true }).click();
    await capture('operators-cards');
    await page.getByRole('button', { name: 'Editar', exact: true }).first().click();
    const operator = page.getByRole('dialog', { name: 'Editar Operador', exact: true });
    await expect(operator.getByLabel('Máquina Principal', { exact: true })).toBeVisible();
    await capture('operator-editor');
    await operator.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.goto('usuarios');
    if (phase === 'before') await page.getByTitle('Editar colaborador', { exact: true }).nth(1).click();
    else {
      await page.getByRole('button', { name: /Ana Sintética qa1@example.test/ }).click();
      await page.getByTitle('Editar colaborador', { exact: true }).click();
    }
    await expect(page.getByLabel('Celular de contato / Telegram (opcional)', { exact: true })).toBeVisible();
    await capture('user-permissions-editor');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.goto(`ferias?${PEOPLE_DESIGN_RANGE}&tab=planning`);
    await page.getByText('Gerador automático de férias', { exact: true }).click();
    await page.getByLabel('Dias por colaborador', { exact: true }).fill('15');
    await page.getByRole('button', { name: 'Gerar melhores datas', exact: true }).click();
    await expect(page.getByText(/sugestões geradas/)).toBeVisible();
    await page.getByText(/sugestões geradas/).scrollIntoViewIfNeeded();
    await capture('vacation-auto-planner');
    await page.goto('calendario-pessoas?year=2026');
    for (const [id, name] of [['annual', 'Ano completo'], ['rolling', 'Próximos 12 meses'], ['people', 'Faixa por colaborador']]) {
      await page.getByRole('tab', { name, exact: true }).click();
      await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
      await capture(`calendar-${id}`);
    }
    expect(writes).toEqual([]);
  });
}
