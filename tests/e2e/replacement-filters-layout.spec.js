import { expect, test } from 'playwright/test';
import { operationDesignFixture } from './design-operations-fixture';
import { choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });

// O texto do rótulo inclui as opções do seletor, então a busca é pelo início.
const boxes = (page, labels) => Promise.all(labels.map(label => page.locator('.lf-replacement-filters').getByLabel(new RegExp('^\\s*' + label)).boundingBox()));
const rows = bounds => new Set(bounds.map(box => Math.round(box.y))).size;

async function expectInsidePage(page, bounds) {
  const main = await page.getByTestId('app-content').boundingBox();
  for (const box of bounds) {
    expect(box.x).toBeGreaterThanOrEqual(main.x);
    expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width);
  }
  expect(await page.getByTestId('app-content').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
}

for (const { name, width, height, touch, activeRows, historyRows } of [
  { name: 'celular', width: 390, height: 844, touch: true, activeRows: 3, historyRows: 3 },
  { name: 'tablet pequeno', width: 640, height: 960, touch: true, activeRows: 1, historyRows: 1 },
  { name: 'tablet', width: 768, height: 1024, touch: true, activeRows: 1, historyRows: 1 },
  { name: 'tablet deitado', width: 1024, height: 768, touch: true, activeRows: 1, historyRows: 1 },
  { name: 'computador pequeno', width: 1280, height: 720, touch: false, activeRows: 1, historyRows: 1 },
  { name: 'computador', width: 1440, height: 900, touch: false, activeRows: 1, historyRows: 1 },
]) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    test('filtros da Reposição ocupam ' + activeRows + ' linha(s) e continuam funcionando', async ({ page, baseURL }) => {
      await operationDesignFixture(page, baseURL, 'light');
      await choosePcpSector(page, LSM);
      await page.goto('reposicao');
      await expect(page.getByRole('heading', { name: 'Reposição MES', exact: true })).toBeVisible();

      const active = await boxes(page, ['Status', 'Prioridade', 'Prazo da reposição']);
      expect(rows(active)).toBe(activeRows);
      await expectInsidePage(page, active);
      await page.getByLabel('Prazo da reposição', { exact: true }).selectOption('delayed');
      await expect(page.getByRole('checkbox', { name: 'Somente atrasadas' })).toBeChecked();

      await page.getByRole('button', { name: /Histórico e concluídas/ }).click();
      const history = await boxes(page, ['Status', 'Prioridade', 'Ano do histórico', 'Mês da produção']);
      expect(rows(history)).toBe(historyRows);
      await expectInsidePage(page, history);
    });
  });
}
