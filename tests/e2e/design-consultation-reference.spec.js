import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
test.use({ serviceWorkers: 'block' });
const batch = '00000000-0000-4000-8000-000000000800';
for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
  test(`consulta referência ${width} ${theme}: organizar, cancelar e reabrir`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(value => localStorage.setItem('theme', value), theme);
    await page.routeWebSocket('**supabase.co**', socket => socket.close());
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await pcpFixture(page); await choosePcpSector(page, LSM);
    await page.route('**/rest/v1/**', async route => {
      const request = route.request(), name = new URL(request.url()).pathname.split('/').pop();
      const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      if (name === 'can_view_order_consultation') return json(true);
      if (name === 'get_external_packaging_v1') return json({ batch_id: batch, latest: null, history: [], selection: null });
      if (name === 'get_general_lot_consultation_v1') return json({ version: 1, complete: true, found: true, sector_id: LSM, batch_id: batch, as_of: '2026-11-01T12:00:00Z', record: { id: batch, general_lot_code: '16001', file_name: 'fixture.csv' }, lots: [], pieces: [], orders: [], batches: [{ id: batch, general_lot_code: '16001' }], piece_count: 0 });
      if (name === 'production_lots' || name === 'production_pieces') return json([]);
      return route.fallback();
    });
    await page.goto(`consulta-pedidos?kind=general_lot&id=${batch}`);
    const organizer = page.getByRole('button', { name: 'Organizar cards', exact: true });
    await expect(organizer).toBeVisible();
    await expect(page.locator('.leoflow-workspace')).toBeVisible();
    const order = () => page.locator('.consultation-summary-grid [data-card-id]').evaluateAll(nodes => nodes.map(node => node.dataset.cardId));
    expect(await order()).toEqual(['pieces', 'special', 'pending', 'review']);
    await organizer.click();
    const dialog = page.getByRole('dialog', { name: 'Organizar cards da consulta' });
    await dialog.getByRole('button', { name: 'Mover Dados a revisar para cima' }).click();
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect(await order()).toEqual(['pieces', 'special', 'pending', 'review']);
    await organizer.click();
    await dialog.getByRole('button', { name: 'Mover Dados a revisar para cima' }).click();
    await dialog.getByRole('button', { name: 'Salvar organização', exact: true }).click();
    expect(await order()).toEqual(['pieces', 'special', 'review', 'pending']);
    await page.reload(); await expect(organizer).toBeVisible();
    expect(await order()).toEqual(['pieces', 'special', 'review', 'pending']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
    if (process.env.LEOFLOW_DESIGN_OUTPUT) {
      await mkdir(process.env.LEOFLOW_DESIGN_OUTPUT, { recursive: true });
      await page.screenshot({ path: `${process.env.LEOFLOW_DESIGN_OUTPUT}/consultation-${width}-${theme}.png`, fullPage: true });
      await page.locator('.consultation-summary-grid').screenshot({ path: `${process.env.LEOFLOW_DESIGN_OUTPUT}/cards-${width}-${theme}.png` });
      await organizer.click(); await page.screenshot({ path: `${process.env.LEOFLOW_DESIGN_OUTPUT}/organizer-${width}-${theme}.png`, fullPage: true });
    }
  });
}
