import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { block3AdminFixture, captureAdminReference } from './block3-admin-reference-fixture';
test.use({
  serviceWorkers: 'block',
  video: 'off'
});
const phase = process.env.BLOCK3_ADMIN_PHASE || 'after';
const output = process.env.BLOCK3_ADMIN_OUTPUT || `docs/design-block3/admin-references/${phase}`;
const references = (process.env.BLOCK3_ADMIN_REFERENCES || '2,4,5,9').split(',').map(Number);
const receiptKind = process.env.BLOCK3_ADMIN_REFERENCES ? `visual-review-${references.join('-')}-receipt` : 'visual-receipt';
for (const [width, height, theme] of [[1440, 1000, 'light'], [1440, 1000, 'dark'], [1024, 1000, 'light'], [390, 844, 'light'], [390, 844, 'dark']]) {
  test(`composição administrativa ${phase} ${width} ${theme}`, async ({
    page,
    baseURL
  }) => {
    test.setTimeout(120000);
    await page.setViewportSize({
      width,
      height
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const state = await block3AdminFixture(page, baseURL, theme);
    const captures = [];
    await mkdir(output, {
      recursive: true
    });
    for (const [reference, route, heading] of [[2, 'usuarios', phase === 'before' ? 'Controle Operacional & Acessos' : 'Usuários'], [4, 'setores', 'Setores'], [5, 'celulas-metas?date=2026-11-02', phase === 'before' ? 'Células, Máquinas e Metas' : 'Capacidade'], [9, 'pessoas-capacidade?from=2026-11-01&to=2026-12-31&tab=references', 'Referências de pessoas']].filter(([reference]) => references.includes(reference))) {
      await page.goto(route);
      await expect(page.getByRole('heading', {
        name: heading,
        exact: true
      }).first()).toBeVisible();
      if (reference === 2) await expect(page.getByRole('button', {
        name: /Ana Sintética qa1@example.test/
      })).toBeVisible();
      if (reference === 5) await expect(page.locator('.cells-kpi-card').first().locator('strong')).toHaveText('3');
      if (reference === 9) await expect(page.getByText('Empregador sintético 1', {
        exact: true
      }).filter({
        visible: true
      }).first()).toBeVisible();
      if (phase === 'after' && reference === 4) {
        await expect(page.getByRole('heading', {
          name: 'Controle por setor',
          exact: true
        })).toBeVisible();
        await expect(page.getByRole('button', {
          name: 'Controle por setor ativo',
          exact: true
        })).toBeDisabled();
      }
      if (phase === 'after' && reference === 5) {
        await expect(page.locator('.b3-cells-native-date > span')).toHaveText('02/11/2026');
        await expect(page.locator('.b3-cells-table > tbody > .b3-cell-parent-row > td:nth-child(7)').first()).toHaveText(/—|\dº [\d.]+/);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const capture = await captureAdminReference(page, {
        output,
        reference,
        width,
        theme
      });
      expect(capture.metrics.contentWidth).toBeLessThanOrEqual(capture.metrics.width + 1);
      captures.push(capture);
    }
    expect(state.writes).toEqual([]);
    expect(state.unknownWrites).toEqual([]);
    expect(errors).toEqual([]);
    await writeFile(`${output}/${receiptKind}-${width}-${theme}.json`, JSON.stringify({
      phase,
      width,
      height,
      theme,
      references,
      captures,
      writes: state.writes,
      unknownWrites: state.unknownWrites,
      blocked: state.fence.blocked,
      errors,
      remoteBusinessNetworkRequestsAllowed: 0
    }, null, 2));
  });
}
