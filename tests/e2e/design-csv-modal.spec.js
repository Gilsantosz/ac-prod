import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
const batch = '00000000-0000-4000-8000-000000000800';
const declaration = 'Declaro que o CSV contém a lista completa de peças ainda não embaladas deste lote geral';
const fixtures = [{ width: 1280, height: 900, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }];

for (const config of fixtures) {
  test(`CSV modal reference ${config.width} ${config.theme}: local review without writes`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: config.width, height: config.height });
    await page.addInitScript(value => localStorage.setItem('theme', value), config.theme);
    await page.routeWebSocket('**supabase.co**', socket => socket.close());
    const errors = [], writes = [];
    page.on('pageerror', error => errors.push(error.message));
    await pcpFixture(page);
    await choosePcpSector(page, LSM);
    await page.route('**/rest/v1/**', async route => {
      const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop();
      const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      const rpc = url.pathname.includes('/rpc/');
      // Local parsing and checking the declaration cannot prepare or apply a
      // report. Unexpected mutations are recorded and rejected by this fixture.
      if ((rpc && !/^(get_|can_|list_|read_|search_|has_|is_)/.test(name)) || (!rpc && !['GET', 'HEAD'].includes(request.method()))) {
        writes.push({ name, method: request.method() });
        return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'CSV design fixture is read only.' }) });
      }
      if (name === 'can_view_order_consultation') return json(true);
      if (['get_external_packaging_v1', 'get_external_packaging_status_v2'].includes(name)) return json({ can_mutate: true, sector_id: LSM, batch_id: batch, lot_code: '16001', latest: null, active: null, history: [], rows: [], has_more: false });
      if (name === 'get_general_lot_consultation_v1') return json({ version: 1, complete: true, found: true, sector_id: LSM, batch_id: batch, as_of: '2026-11-01T12:00:00Z', record: { id: batch, general_lot_code: '16001', file_name: 'fixture.csv' }, lots: [], pieces: [], orders: [], batches: [{ id: batch, general_lot_code: '16001' }], piece_count: 0 });
      if (name === 'production_lots' || name === 'production_pieces') return json([]);
      return route.fallback();
    });
    await page.goto(`consulta-pedidos?kind=general_lot&id=${batch}`);
    const panel = page.getByRole('region', { name: 'Conciliação de embalagem por CSV', exact: true });
    await panel.getByRole('button', { name: 'Ver faltantes e histórico', exact: true }).click();
    await expect(panel.getByText('Nenhum arquivo de faltantes foi confirmado para este lote.', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Conciliar faltantes por CSV', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Conciliar faltantes por CSV', exact: true });
    const preview = dialog.getByRole('button', { name: 'Gerar prévia sem aplicar', exact: true });
    const apply = dialog.getByRole('button', { name: 'Aplicar relatório oficial', exact: true });
    await expect(preview).toBeDisabled();
    await expect(apply).toBeDisabled();
    await dialog.getByLabel('CSV de peças ainda não embaladas', { exact: true }).setInputFiles({ name: 'faltantes-16001-sintetico.csv', mimeType: 'text/csv', buffer: Buffer.from('Lote;Pedido;Rastreabilidade;Quantidade\r\n16001;2048;12345678;1\r\n') });
    await expect(dialog.getByText('Conferindo as colunas e quantidades do CSV…', { exact: true })).toHaveCount(0);
    const aside = dialog.getByRole('complementary', { name: 'Resumo e progresso do arquivo', exact: true });
    await expect(aside.getByText('faltantes-16001-sintetico.csv', { exact: true })).toBeVisible();
    await expect(aside.getByText('1 KB · 1 linhas', { exact: true })).toBeVisible();
    const steps = aside.getByRole('listitem');
    await expect(steps).toHaveCount(4);
    for (const label of ['Arquivo lido', 'Colunas conferidas']) await expect(steps.filter({ hasText: label })).toContainText('Concluído');
    for (const label of ['Prévia geral', 'Aplicação confirmada']) await expect(steps.filter({ hasText: label })).toContainText('Pendente');
    const checkbox = dialog.getByRole('checkbox', { name: declaration, exact: true });
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await expect(checkbox).toBeChecked();
    await expect(preview).toBeEnabled();
    await expect(apply).toBeEnabled();
    await aside.scrollIntoViewIfNeeded();
    await expect(aside).toBeInViewport();
    const body = dialog.locator(':scope > .csv-reference-body');
    const reviewScroll = await body.evaluate(element => ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight, scrollTop: element.scrollTop }));
    const actions = dialog.locator('.csv-reference-actions');
    await expect(actions).toHaveCount(1);
    await actions.scrollIntoViewIfNeeded();
    const geometry = await dialog.evaluate(element => {
      const body = element.querySelector(':scope > .csv-reference-body');
      const actions = element.querySelector('.csv-reference-actions');
      const rect = element.getBoundingClientRect(), actionsRect = actions.getBoundingClientRect();
      return { dialog: { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom }, actions: { x: actionsRect.x, y: actionsRect.y, right: actionsRect.right, bottom: actionsRect.bottom }, body: { clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop }, viewport: { width: innerWidth, height: innerHeight }, scrollWidth: document.documentElement.scrollWidth };
    });
    expect(geometry.dialog.x).toBeGreaterThanOrEqual(0);
    expect(geometry.dialog.y).toBeGreaterThanOrEqual(0);
    expect(geometry.dialog.right).toBeLessThanOrEqual(config.width + 1);
    expect(geometry.dialog.bottom).toBeLessThanOrEqual(config.height + 1);
    expect(geometry.actions.x).toBeGreaterThanOrEqual(geometry.dialog.x);
    expect(geometry.actions.right).toBeLessThanOrEqual(geometry.dialog.right);
    expect(geometry.actions.y).toBeGreaterThanOrEqual(geometry.dialog.y);
    expect(geometry.actions.bottom).toBeLessThanOrEqual(config.height + 1);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(config.width + 1);
    if (config.width === 390) {
      expect(geometry.body.scrollHeight).toBeGreaterThan(geometry.body.clientHeight);
      expect(reviewScroll.scrollTop).toBeGreaterThan(0);
    }
    const close = dialog.getByRole('button', { name: 'Fechar', exact: true });
    await expect(close).toBeInViewport();
    await expect(preview).toBeInViewport();
    await expect(apply).toBeInViewport();
    if (config.width === 1280) {
      await dialog.evaluate(element => { element.querySelector(':scope > .csv-reference-body').scrollTop = 0; });
      await expect(aside.getByText('faltantes-16001-sintetico.csv', { exact: true })).toBeInViewport();
    }
    await mkdir('docs/design/evidence', { recursive: true });
    await page.screenshot({ path: `docs/design/evidence/csv-${config.width}-${config.theme}.png`, fullPage: true });
    await close.click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });
}
