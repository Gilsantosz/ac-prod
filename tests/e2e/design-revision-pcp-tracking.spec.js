import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { peopleAdminDesignFixture } from './people-admin-design-fixture';
import { PCP_BATCH, pcpTsv } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
const batches = [1, 2, 3].map((index) => ({ id: index === 1 ? PCP_BATCH : `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`, general_lot_code: `SYNTH-${index}`, file_name: `Plano_sintetico_${index}.tsv`, status: 'processed', total_parts: 12, production_lots: [{ id: `order-${index}` }], created_at: '2026-11-01T12:00:00Z', production_archived: false }));
async function setup(page, theme) {
  const fixture = await peopleAdminDesignFixture(page, theme);
  await page.route('**/rest/v1/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const json = body => route.fulfill({ contentType: 'application/json', headers: { 'content-range': '0-2/3', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(body) });
    if (name === 'production_pieces') return json([]);
    if (name === 'promob_import_batches') {
      const id = new URL(route.request().url()).searchParams.get('id')?.replace('eq.', '');
      return json(id ? batches.find(batch => batch.id === id) : batches);
    }
    if (name === 'get_general_lot_tracking_base') {
      const batch = batches.find(item => item.id === route.request().postDataJSON().p_batch_id) || batches[0];
      return json({ general_lots: [{ batch_id: batch.id, general_lot_code: batch.general_lot_code, total_pieces: 12, client_lots_count: 1, ready_for_separation_pieces: 4, client_lots: [{ lot_id: 'order-synthetic', lot_code: '2048', customer_name: 'Cliente sintético', total_pieces: 12, ready_for_separation_pieces: 4, progress_percent: 33.3, stages: [] }], stages: [] }], stage_models: [{ stage_code: 'cut', stage_label: 'Corte', minutes_per_piece: 1.5, p80_minutes_per_piece: 2, sample_count: 42, observed_days: 7, confidence: 'medium' }] });
    }
    if (name === 'get_lot_route_metrics_bundle_v1') return json({ route_progress: { batch_id: route.request().postDataJSON().p_batch_id, batch_stages: [{ stage_code: 'cut', stage_label: 'Corte', required_pieces: 12, completed_pieces: 4 }], lot_stages: {} }, completion_metrics: { batch_summary: { total_pieces: 12, ready_for_separation_pieces: 4, total_operations: 12, completed_operations: 4 }, lot_summaries: {} } });
    return route.fallback();
  });
  return fixture;
}
for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`PCP and tracking composition ${config.width} ${config.theme}`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize(config);
    const { writes } = await setup(page, config.theme);
    const phase = process.env.DESIGN_REVIEW_PHASE || 'after';
    const directory = `docs/design-revision/evidence/${phase}`;
    await mkdir(directory, { recursive: true });
    const capture = async id => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id).toBe(true);
      await page.screenshot({ path: `${directory}/${id}-${config.width}-${config.theme}.png`, fullPage: true });
    };
    await page.goto('pcp');
    await expect(page.getByRole('heading', { name: 'PCP / Retaguarda', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Selecionar arquivos', exact: true })).toBeEnabled();
    await capture('pcp-import-empty');
    await page.getByLabel('Selecionar plano e imagens', { exact: true }).setInputFiles({ name: 'Plano_sintetico_qa.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(pcpTsv(1)) });
    await expect(page.getByText('Plano reconhecido', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Importar 1 Arquivo\(s\) \(1 Peças\) para Produção/ })).toBeEnabled();
    await capture('pcp-import-preview');
    await page.goto('pcp?tab=history');
    await expect(page.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeVisible();
    await expect(page.getByText('Plano_sintetico_1.tsv', { exact: true }).first()).toBeVisible();
    await capture('pcp-history');
    await page.goto('acompanhamento-lotes');
    await expect(page.getByText('SYNTH-3', { exact: true })).toBeVisible();
    await expect(page.getByText('Tempo aprendido por etapa', { exact: true })).toBeVisible();
    if (phase === 'after') {
      const catalog = await page.getByRole('heading', { name: 'Lotes gerais em produção', exact: true }).boundingBox();
      const chart = await page.getByRole('heading', { name: 'Tempo aprendido por etapa', exact: true }).boundingBox();
      expect(catalog.y).toBeLessThan(chart.y);
      await expect(page.getByRole('button', { name: 'Atualizar', exact: true })).toBeEnabled();
    }
    await capture('tracking-catalog');
    expect(writes).toEqual([]);
  });
}
