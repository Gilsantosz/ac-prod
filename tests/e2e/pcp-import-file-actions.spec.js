import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { peopleAdminDesignFixture } from './people-admin-design-fixture';
import { pcpTsv } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 1440, height: 1000, theme: 'dark' }, { width: 390, height: 844, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`PCP botões abaixo de seus campos ${config.width} ${config.theme}`, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: config.width, height: config.height });
    const { writes, state } = await peopleAdminDesignFixture(page, config.theme);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('pcp');
    const fileButton = page.getByRole('button', { name: 'Selecionar arquivos', exact: true });
    const folderButton = page.getByRole('button', { name: 'Selecionar pasta', exact: true });
    await expect(fileButton).toBeEnabled();
    await expect(folderButton).toBeEnabled();
    await expect(page.locator('.pcp-upload-dropzone').getByRole('button')).toHaveCount(0);
    const planPanel = page.locator('.pcp-cutting-plan-panel');
    await expect(planPanel.getByRole('button', { name: 'Selecionar arquivos', exact: true })).toBeVisible();
    const planField = await planPanel.locator('.pcp-cutting-plan-files').boundingBox();
    const fileAction = await fileButton.boundingBox();
    const imageField = await page.locator('input[aria-label="Selecionar pasta de imagens"] + div').boundingBox();
    const folderAction = await folderButton.boundingBox();
    expect(fileAction.y).toBeGreaterThanOrEqual(planField.y + planField.height);
    expect(folderAction.y).toBeGreaterThanOrEqual(imageField.y + imageField.height);
    const fileColor = await fileButton.evaluate(element => getComputedStyle(element).backgroundColor);
    const folderColor = await folderButton.evaluate(element => getComputedStyle(element).backgroundColor);
    expect(fileColor).toBe(folderColor);
    const [red, green, blue] = fileColor.match(/\d+/g).map(Number);
    expect(blue).toBeGreaterThan(red);
    expect(blue).toBeGreaterThan(green);
    await page.screenshot({ path: testInfo.outputPath(`pcp-file-actions-${config.width}-${config.theme}.png`), fullPage: true });

    const chooseFile = page.waitForEvent('filechooser');
    await fileButton.click();
    const files = await chooseFile;
    expect(files.isMultiple()).toBe(true);
    expect(await files.element().getAttribute('aria-label')).toBe('Selecionar plano e imagens');
    await files.setFiles({ name: 'Plano_botoes_sintetico.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(pcpTsv(1)) });
    await expect(page.getByText('Plano reconhecido', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Importar 1 Arquivo(s) (1 Peças) para Produção', exact: true })).toBeEnabled();

    const folder = testInfo.outputPath('pasta-imagens-sinteticas');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'desenho-sintetico.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvK0AAAAASUVORK5CYII=', 'base64'));
    const chooseFolder = page.waitForEvent('filechooser');
    await folderButton.click();
    const images = await chooseFolder;
    expect(await images.element().getAttribute('aria-label')).toBe('Selecionar pasta de imagens');
    expect(await images.element().getAttribute('webkitdirectory')).not.toBeNull();
    await images.setFiles(folder);
    await expect(page.getByText('desenho-sintetico.png', { exact: true })).toBeVisible();
    await expect(planPanel.getByText('Plano_botoes_sintetico.tsv', { exact: true })).toBeVisible();
    expect(writes).toEqual([]);
    expect(state.mutations).toEqual([]);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
