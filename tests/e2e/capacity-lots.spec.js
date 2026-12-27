import { expect, test } from '@playwright/test';
import { block3AdminFixture } from './block3-admin-reference-fixture.js';
import { LSM } from './pcp-fixture.js';
import { CUT_PLAN_VERSION } from '../../src/lib/cutPlanEngine.mjs';

// Capacidade pelos lotes do PCP: necessidade por etapa, escolha de lotes e plano de corte. Dados fictícios.
const uuid = (n) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lot = (n, code, pieces, sheets) => ({ batch_id: uuid(n), code, open: true, chosen: true, stale: false, planned: true, pieces, pending: pieces, sheets, cut_version: CUT_PLAN_VERSION, imported_on: '2026-12-20',
  route_load: { all: pieces, cut: pieces, edge: pieces * 0.8, drill: pieces * 0.6, machining: pieces * 0.3, joinery: pieces * 0.05, separation: pieces, packaging: pieces } });
const lots = [lot(1, '90001', 2000, 140), lot(2, '90002', 1000, 60)];
const STAGES = [['corte', 'chapas', 150, 150, 0.0667], ['colagem', 'metros', 2315, 1100, 1.5], ['furacao', 'pecas', 1000, 1000, 0.6], ['usinagem', 'pecas', 600, 600, 0.3], ['marcenaria', 'pecas', 77.5, 0, 0.05],
  ['separacao', 'pecas', 1500, 1500, 1], ['montagem_de_modulo', 'pecas', 1500, 1500, 1], ['embalagem', 'pecas', 1500, 1500, 1]];
const board = (batches) => ({ date: '2026-12-28', shift_code: 'T1', pieces_per_cover: 380, by_lot: true, bottleneck: 'marcenaria', line_capacity: 0, line_covers: 0,
  stages: STAGES.map(([stage_code, unit, target, available, per_piece]) => ({ stage_code, unit, target, nominal: target, available, per_piece, fraction: per_piece, machines: 1, comparable: true, missing_rate: false })),
  machines: [{ machine_id: uuid(500), machine_name: 'Seccionadora fictícia', stage_code: 'corte', coverage: 1, scheduled_minutes: 465, rate_per_hour: 20, rate_source: 'meta_turno', available_capacity: 150, nominal_capacity: 150, efficiency: 1 }], lots: { mode: batches ? 'preview' : 'auto', cut_settings: {}, lots: lots.map((l) => ({ ...l, chosen: !batches || batches.includes(l.batch_id) })) } });
const shifts = ['2026-12-28', '2026-12-29'].flatMap((date) => ['T1', 'T2'].map((shift_code) => ({ date, shift_code, available: { embalagem: 1500 }, full: { embalagem: 1500 } })));
const plans = lots.map((l) => ({ batch_id: l.batch_id, code: l.code, computed_at: '2026-12-20T12:00:00Z', route_load: l.route_load,
  cut: { version: CUT_PLAN_VERSION, materials: [{ material: 'MDF BRANCO TX 2F 2750X1850X15MM', thickness: 15, pieces: l.pieces, sheets: l.sheets, sheet_m2: 5.0875, area_m2: l.sheets * 4, offcut_m2: l.sheets * 0.5, scrap_m2: l.sheets * 0.5875, grain: false, from_offcut: false }] } }));
const setup = { sector_id: LSM, configured: true, permissions: { view: true, manage: true, approve: true, configure: true }, settings: { pieces_per_cover: 380, default_efficiency: 0.85, revision: 1 },
  shift_templates: ['T1', 'T2'].map((code, i) => ({ id: uuid(700 + i), code, name: `${i + 1}º turno`, starts: i ? '14:15:00' : '06:00:00', ends: i ? '23:00:00' : '14:45:00', breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 1 })),
  machine_types: [], machines: [], operators: [], skills: [], staffing: [], proposal: { shift_templates: [], staffing: [] } };

for (const [device, viewport] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) {
  test(`Capacidade pelos lotes: necessidade, escolha e plano de corte · ${device}`, async ({ page, baseURL }) => {
    const calls = [];
    await page.setViewportSize(viewport);
    await block3AdminFixture(page, baseURL, 'light');
    const rpc = (name, reply) => page.route(`**/rest/v1/rpc/${name}`, (route) => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      const params = route.request().postDataJSON() ?? {};
      calls.push([name, params]);
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(reply(params)) });
    });
    await rpc('get_capacity_engine_release_state', () => ({ schema_ready: true, release_version: '20261224_capacity_engine_lots_v6', migration_version: '20261224213000' }));
    await rpc('cap_setup_state_v1', () => setup);
    await rpc('cap_board_v2', (p) => board(p.p_batches));
    await rpc('cap_board_suggestions_v1', () => []);
    await rpc('cap_lot_forecast_v1', () => ({ days: 14, stages: [{ stage_code: 'embalagem', unit: 'pecas', required: 3000, pending: 3000 }], shifts }));
    await rpc('cap_lot_plans_v1', (p) => plans.filter((plan) => !p.p_batches || p.p_batches.includes(plan.batch_id)));
    await rpc('cap_lot_pieces_v1', () => ({ cut_settings: {}, materials: [{ material: 'MDF BRANCO TX 2F 2750X1850X15MM', thickness: 15, pieces: [[1200, 600, 12], [800, 450, 20]] }] }));
    await rpc('cap_lot_scope_save_v1', () => ({ mode: 'manual' }));
    await page.goto(new URL('capacidade-turno', baseURL).href);

    await expect(page.getByText(/Para passar/)).toHaveText('Para passar 1.500 peças na Embalagem neste turno com os lotes 90001 e 90002. A capacidade vem de cada máquina; a meta é o alvo.', { timeout: 20_000 });
    const metric = (label) => page.locator('.capacity-metric').filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric('Linha pelas máquinas')).toContainText('1.500 peças');
    await expect(metric('Linha com a escala')).toContainText('Ninguém na escala: Marcenaria.');
    await expect(metric('Prazo dos lotes')).toContainText('28/12');
    const bordo = page.getByRole('article', { name: /Colagem de borda/ });
    await expect(bordo).toContainText('2.250 metros');
    await expect(bordo).toContainText('1.200 peças');
    await expect(bordo).toContainText('As máquinas alcançam, falta equipe: 1.150 metros a menos.');
    await expect(page.getByRole('article', { name: 'Marcenaria' })).toContainText('77,5 peças');
    // Lote já preparado: abrir a página só lê.
    expect(calls.filter(([name]) => /_save_|cap_lot_pieces/.test(name))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: /Automático · 2 lotes · 3\.000 peças/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Lotes no cálculo' });
    await dialog.getByRole('radio', { name: /Escolher lotes/ }).check();
    await dialog.getByRole('checkbox', { name: /90001/ }).uncheck();
    const box = await dialog.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await dialog.getByRole('button', { name: 'Só simular' }).click();
    await expect(page.getByRole('button', { name: /Simulação · 1 lote · 1\.000 peças/ })).toBeVisible();
    expect(calls.filter(([name]) => name === 'cap_board_v2').at(-1)[1].p_batches).toEqual([uuid(2)]);
    expect(calls.some(([name]) => name === 'cap_lot_scope_save_v1')).toBe(false);

    await page.getByRole('button', { name: /Plano de corte/ }).click();
    await expect(page.getByRole('row', { name: /90002/ })).toContainText('60');
    await page.getByRole('button', { name: 'Ver chapas' }).click();
    await expect(page.getByRole('dialog', { name: 'Chapas do lote 90002' }).getByRole('img').first()).toBeVisible();
  });
}
