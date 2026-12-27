import { test, expect } from '@playwright/test';
import { block3AdminFixture } from './block3-admin-reference-fixture.js';

// Nome comprido e sem espaços não pode empurrar o texto nem os botões para fora da janela.
const NAME = 'POSTO_20260902_161216_22D6E66B_NOME_COMPRIDO_SEM_ESPACOS';
const outside = (dialog) => dialog.evaluate((box) => {
  const edge = box.getBoundingClientRect();
  return [...box.querySelectorAll('*')].filter((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width > 1 && (rect.right > edge.right + 1 || rect.left < edge.left - 1);
  }).map((node) => node.textContent.slice(0, 40));
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`janelas de máquina cabem na tela em ${viewport.width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    await block3AdminFixture(page, baseURL, 'light');
    const machine = { id: '30000000-0000-4000-8000-000000000777', name: NAME, cell_name: 'Corte LSM', metric_unit: 'peças', station_name: '', active: true };
    await page.route('**/rest/v1/production_machines?**', (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'content-range': '0-0/1' }, body: JSON.stringify([machine]) })
      : route.fallback());
    await page.goto('celulas-metas');
    const actions = page.getByLabel(`Ações da máquina ${NAME}`, { exact: true });
    await actions.click();
    const menu = await page.locator('.b3-row-menu[open] > div').boundingBox();
    expect(menu.width).toBeLessThanOrEqual(260);

    await page.getByRole('button', { name: `Excluir máquina ${NAME} em Corte LSM`, exact: true }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText(NAME);
    expect(await outside(confirm)).toEqual([]);
    const box = await confirm.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(8);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width - 8);
    await confirm.getByRole('button', { name: 'Cancelar' }).click();
    await expect(confirm).toHaveCount(0);

    const edit = page.getByRole('button', { name: `Editar máquina ${NAME} em Corte LSM`, exact: true });
    if (!(await edit.isVisible())) await actions.click();
    await edit.click();
    await expect(page.getByRole('dialog')).toContainText(NAME);
    expect(await outside(page.getByRole('dialog'))).toEqual([]);
    // Letra mais larga (aparelho com fonte aumentada ou sem a fonte do sistema): a tabela de turnos também tem de caber.
    await page.addStyleTag({ content: '*{font-family:"DejaVu Sans",Verdana,sans-serif !important}' });
    expect(await outside(page.getByRole('dialog'))).toEqual([]);
  });
}
