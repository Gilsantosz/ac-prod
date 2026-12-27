import { test, expect } from 'playwright/test';
import { readFile } from 'node:fs/promises';
import { capacityReferenceFixture, CAPACITY_REFERENCE_QUERY } from './people-capacity-reference-fixture';

test.use({ serviceWorkers: 'block' });
for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 1440, height: 1000, theme: 'dark' }, { width: 390, height: 844, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`período integrado ao cabeçalho e fechamento externo ${config.width} ${config.theme}`, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: config.width, height: config.height });
    const { writes, state } = await capacityReferenceFixture(page, config.theme);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // A antiga "Capacidade e cobertura" virou a página Capacidade (sem filtro de período próprio);
    // o período integrado ao cabeçalho continua na Visão geral de Pessoas.
    await page.goto(`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=coverage`);
    await expect(page).toHaveURL(/\/capacidade-turno$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Capacidade', exact: true })).toBeVisible();
    await page.goto(`pessoas-capacidade?${CAPACITY_REFERENCE_QUERY}`);
    const heading = page.getByRole('heading', { level: 1, name: 'Pessoas e capacidade', exact: true });
    await expect(heading).toBeVisible();
    await expect(page.getByText('Carregando a base autorizada do setor...', { exact: true })).toHaveCount(0);

    // Reproduce the stylesheet retained after visiting vacations/absences.
    // The old shared class made this date row position:absolute even closed.
    await page.addStyleTag({ content: await readFile('src/components/people/peopleVacationReferences.css', 'utf8') });
    const period = page.locator('.people-capacity-period');
    const row = period.locator(':scope > div');
    await expect(row).toHaveCSS('display', 'flex');
    await expect(row).not.toHaveCSS('position', 'absolute');
    for (const label of ['De', 'Até']) {
      const field = page.getByLabel(label, { exact: true });
      await expect(field).toBeAttached();
      const inner = await field.boundingBox();
      const outer = await period.boundingBox();
      expect(inner.x).toBeGreaterThanOrEqual(outer.x);
      expect(inner.y).toBeGreaterThanOrEqual(outer.y);
      expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
    }

    const menu = page.locator('.people-reference-period-shortcuts');
    const trigger = page.getByLabel('Escolher período', { exact: true });
    await expect(menu).not.toHaveAttribute('open');
    await trigger.click();
    await expect(menu).toHaveAttribute('open');
    await heading.click();
    await expect(menu).not.toHaveAttribute('open');
    await trigger.click();
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('open');
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByRole('button', { name: 'Semana', exact: true }).click();
    await expect(menu).not.toHaveAttribute('open');
    await expect(page).toHaveURL(/window=week/);
    await expect(page.getByRole('tab', { name: 'Colaboradores', exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`capacity-period-${config.width}-${config.theme}.png`), fullPage: true });

    // Um cadastro aberto e já alterado também fecha ao clicar fora, sem gravar.
    await page.getByRole('tab', { name: 'Colaboradores', exact: true }).click();
    await page.getByRole('button', { name: 'Novo colaborador', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox').first().fill('Pessoa sintética de teste');
    await expect(dialog).toBeVisible();
    await page.mouse.click(2, 2);
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(writes).toEqual([]);
    expect(state.mutations).toEqual([]);
    expect(errors).toEqual([]);
  });
}
