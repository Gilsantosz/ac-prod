import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { vacationReferencesFixture } from './block3-vacation-references-fixture';

test.use({ serviceWorkers: 'block' });

for (const [width, height, theme] of [[1440, 1000, 'light'], [390, 844, 'dark']]) {
  test(`vacation and absence portals remain clickable ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date('2026-11-02T12:00:00Z'));
    const { writes, data } = await vacationReferencesFixture(page, theme);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const directory = 'docs/design-block3/integration-validation/vacation-menus-final/after';
    await mkdir(directory, { recursive: true });
    const screenshots = [];
    const capture = async name => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      const file = `${name}-${width}-${theme}.png`;
      await page.screenshot({ path: `${directory}/${file}`, animations: 'disabled' });
      screenshots.push(file);
    };
    const assertPortal = async popup => {
      await expect(popup).toBeVisible();
      expect(await popup.evaluate(element => element.closest('.people-panel'))).toBeNull();
      await expect(popup).toHaveAttribute('data-ui-layer', 'popup');
      const bounds = await popup.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(height + 1);
    };

    await page.goto('ferias?from=2026-11-01&to=2026-12-31&tab=planning');
    await expect(page.getByRole('heading', { name: 'Férias e planejamento', exact: true })).toBeVisible();
    const person = data.employees[0];
    await capture('vacation-actions-closed');
    const trigger = page.getByRole('button', { name: `Mais ações de ${person.name}`, exact: true });
    await trigger.click();
    const menu = page.getByRole('menu', { name: `Ações de ${person.name}`, exact: true });
    await assertPortal(menu);
    await capture('vacation-actions-open');
    await menu.getByRole('menuitem', { name: 'Compartilhar calendário', exact: true }).click();
    const calendar = page.getByRole('dialog', { name: 'Compartilhar datas e calendário', exact: true });
    await expect(calendar).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(calendar).toContainText(`Matrícula: ${person.corporate_id}`);
    expect(writes).toEqual([]);
    await calendar.getByRole('button', { name: 'Fechar calendário', exact: true }).click();
    await expect(calendar).toHaveCount(0);

    await page.goto('ausencias?from=2026-11-01&to=2026-12-31');
    await expect(page.getByRole('heading', { name: 'Ausências', exact: true })).toBeVisible();
    const absence = data.absences.find(row => row.source === 'manual_daily_report');
    const absentPerson = data.employees.find(row => row.id === absence.employee_id);
    const infoTrigger = page.getByRole('button', { name: `Mais informações de ${absentPerson.name}`, exact: true });
    await infoTrigger.click();
    const info = page.getByRole('dialog', { name: `Informações de ${absentPerson.name}`, exact: true });
    await assertPortal(info);
    await expect(info).toContainText(`Relatório manual · Revisão ${absence.revision}`);
    await expect(info).toContainText(`${absence.cell_name} · ${absence.shift}`);
    await capture('absence-origin-info-open');
    await infoTrigger.click();
    await expect(info).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    await writeFile(`${directory}/results-${width}-${theme}.json`, JSON.stringify({
      width, height, theme, screenshots, synthetic_backend: true,
      normal_clicks: true, portal_outside_clipped_panels: true,
      business_writes: writes, page_errors: errors,
    }, null, 2));
  });
}
