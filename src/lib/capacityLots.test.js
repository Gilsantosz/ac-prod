import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), release: vi.fn() }));
vi.mock('@/lib/capacityEngineService', () => ({ capacityLotRpc: mocks.rpc, fetchCapacityRelease: mocks.release }));

import { CUT_PLAN_VERSION } from './cutPlanEngine.mjs';
import { chosenLots, cutRows, lineGoal, lineSummary, needsPlan, prepareImportedLot, prepareLotPlan, routeKey, saveLotScope, simulateFinish, stageNeeds, stagesWithoutCapacity, unstaffedStages } from './capacityLots';

// 10 peças: todas cortadas (100 chapas para 1.500), 80% com borda, 5% na Marcenaria.
const lot = { batch_id: 'b1', code: '16191', chosen: true, open: true, pieces: 1000, pending: 1000, planned: true, sheets: 67, cut_version: CUT_PLAN_VERSION,
  route_load: { all: 1000, cut: 1000, edge: 800, joinery: 50, separation: 1000, packaging: 1000 } };
const stage = (stage_code, unit, target, available, per_piece) => ({ stage_code, unit, target, available, nominal: target, per_piece });
const board = (changes = {}) => ({ by_lot: true, lots: { mode: 'auto', lots: [lot] }, stages: [
  stage('corte', 'chapas', 150, 75, 0.0667), stage('colagem', 'metros', 2315, 2315, 1.52), stage('marcenaria', 'pecas', 77.5, 0, 0.05), stage('embalagem', 'pecas', 1500, 1500, 1)], ...changes });
const of = (code, value = board()) => stageNeeds(value).find((s) => s.stage_code === code);

beforeEach(() => { mocks.rpc.mockReset(); mocks.release.mockReset(); });

describe('necessidade por etapa', () => {
  it('a meta da linha é a da Embalagem e cada etapa responde só pelas peças que passam nela', () => {
    expect(lineGoal(board())).toBe(1500);
    expect(of('corte')).toMatchObject({ need: 1500 * 0.0667, needPieces: 1500, state: 'staff_short' });
    expect(of('colagem')).toMatchObject({ need: 2280, needPieces: 1200, state: 'ok' });
    expect(of('marcenaria')).toMatchObject({ need: 75, needPieces: 75, state: 'staff_short' });
    expect(of('marcenaria').load).toBeCloseTo(75 / 77.5, 6);
  });

  it('máquina que não alcança o necessário nem com a equipe completa avisa, e a meta nunca muda', () => {
    const value = board({ stages: board().stages.map((s) => (s.stage_code === 'colagem' ? { ...s, per_piece: 1.6 } : s)) });
    expect(of('colagem', value)).toMatchObject({ target: 2315, nominal: 2315, need: 2400, state: 'machine_short' });
    expect(lineSummary(value)).toMatchObject({ byMachines: 2315 / 1.6, short: ['colagem'] });
  });

  it('capacidade e meta são números diferentes: a etapa responde pelos dois', () => {
    const slow = board({ stages: board().stages.map((s) => (s.stage_code === 'colagem' ? { ...s, target: 3000, nominal: 2000, available: 2000 } : s)) });
    expect(of('colagem', slow)).toMatchObject({ target: 3000, nominal: 2000, need: 2280, state: 'machine_short' });
    expect(of('colagem', slow).use).toBeCloseTo(2280 / 2000, 6);
    const lowGoal = board({ stages: board().stages.map((s) => (s.stage_code === 'colagem' ? { ...s, target: 1000, nominal: 3000, available: 3000 } : s)) });
    expect(of('colagem', lowGoal)).toMatchObject({ state: 'goal_short' });
    const noCapacity = board({ stages: board().stages.map((s) => (s.stage_code === 'colagem' ? { ...s, nominal: null, available: null } : s)) });
    expect(of('colagem', noCapacity).state).toBe('no_rate');
    expect(lineSummary(noCapacity).noCapacity).toEqual(['colagem']);
  });

  it('separa o que as máquinas passam de quem está sem escala', () => {
    const summary = lineSummary(board());
    expect(summary).toMatchObject({ goal: 1500, byMachines: 1500, short: [], unstaffed: ['marcenaria'] });
    expect(summary.tight.stage_code).toBe('colagem');
  });

  it('sem lote, ou etapa sem dado, não inventa necessidade', () => {
    expect(stageNeeds(board({ by_lot: false })).every((s) => s.need == null && s.state === 'unknown')).toBe(true);
    const value = board({ stages: [stage('corte', 'chapas', 150, 150, null), stage('usinagem', 'pecas', 600, 600, 0), stage('embalagem', 'pecas', 1500, 1500, 1)] });
    expect(of('corte', value).state).toBe('unknown');
    expect(of('usinagem', value)).toMatchObject({ need: 0, state: 'none' });
    expect(lineSummary(value)).toMatchObject({ byMachines: 1500, unstaffed: [], tight: null });
  });

  it('Montagem recebe todas as peças; célula fora do roteiro não ganha necessidade', () => {
    expect([routeKey('montagem_de_modulo'), routeKey('corte'), routeKey('expedicao')]).toEqual(['all', 'cut', 'other']);
  });

  it('lote com mais peças pendentes pesa mais na conta', () => {
    const small = { ...lot, batch_id: 'b2', code: '16100', pieces: 1000, pending: 0, route_load: { ...lot.route_load, edge: 0 } };
    expect(of('colagem', board({ lots: { lots: [lot, small] } })).share).toBeCloseTo(0.8, 6);
    expect(chosenLots(board({ lots: { lots: [lot, { ...small, chosen: false }] } }))).toHaveLength(1);
  });
});

describe('prazo dos lotes', () => {
  const shift = (date, shift_code, corte, embalagem, full = { corte: 100, embalagem: 1500 }) => ({ date, shift_code, available: { corte, embalagem }, full });
  const forecast = (shifts, pending = 3000) => ({ days: 14, stages: [{ stage_code: 'corte', required: 200, pending: pending / 15 }, { stage_code: 'embalagem', required: 3000, pending }], shifts });

  it('nenhuma etapa passa da anterior: a peça que não foi cortada não é embalada', () => {
    const slow = forecast([shift('2026-12-28', 'T1', 50, 1500), shift('2026-12-28', 'T2', 50, 1500), shift('2026-12-29', 'T1', 100, 1500)]);
    const result = simulateFinish(slow);
    expect(result.done).toBe(true);
    expect(result.finish).toEqual({ date: '2026-12-29', shift_code: 'T1' });
    expect(simulateFinish(slow, 'full').finish).toEqual({ date: '2026-12-28', shift_code: 'T2' });
  });

  it('sem ninguém na escala não promete data e diz qual etapa falta', () => {
    const value = forecast([shift('2026-12-28', 'T1', 0, 1500), shift('2026-12-28', 'T2', 0, 1500)]);
    expect(simulateFinish(value)).toMatchObject({ done: false, finish: null });
    expect(unstaffedStages(value)).toEqual(['corte']);
    expect(stagesWithoutCapacity(value)).toEqual([]);
    // Sem capacidade nem com a equipe completa: a etapa é de cadastro de máquina, não de escala.
    const noCapacity = forecast([shift('2026-12-28', 'T1', 0, 1500, { corte: 0, embalagem: 1500 })]);
    expect([stagesWithoutCapacity(noCapacity), unstaffedStages(noCapacity)]).toEqual([['corte'], []]);
  });

  it('lote já embalado aparece concluído', () => expect(simulateFinish(forecast([shift('2026-12-28', 'T1', 0, 0)], 0))).toMatchObject({ done: true, finish: 'done' }));
});

describe('preparo do lote', () => {
  const source = { cut_settings: {}, materials: [{ material: 'MDF BRANCO TX 2F 2750X1850X15MM', thickness: 15, pieces: [[1200, 600, 10], [900, 500, 4]] }] };

  it('só prepara lote da conta sem plano, desatualizado ou de versão antiga', () => {
    expect(needsPlan(lot)).toBe(false);
    for (const change of [{ planned: false }, { stale: true }, { sheets: null }, { cut_version: 0 }]) expect(needsPlan({ ...lot, ...change })).toBe(true);
    expect(needsPlan({ ...lot, planned: false, chosen: false })).toBe(false);
  });

  it('lê as peças agrupadas, monta o corte e guarda só o resumo', async () => {
    mocks.rpc.mockImplementation(async (name) => (name === 'cap_lot_pieces_v1' ? source : { sheets: 2 }));
    expect(cutRows(source)).toHaveLength(2);
    await prepareLotPlan('b1');
    const [name, params] = mocks.rpc.mock.calls.at(-1);
    expect(name).toBe('cap_lot_plan_save_v1');
    expect(params.p_batch).toBe('b1');
    expect(params.p_cut.materials[0]).toMatchObject({ pieces: 14, from_offcut: false });
    expect(JSON.stringify(params)).not.toMatch(/placed|layouts/);
  });

  it('plano de corte recusado pelo banco: guarda ao menos o roteiro', async () => {
    mocks.rpc.mockImplementation(async (name, params) => {
      if (name === 'cap_lot_pieces_v1') return source;
      if (params.p_cut) throw new Error('O plano de corte não bate com as peças do lote.');
      return { sheets: null };
    });
    await expect(prepareLotPlan('b1')).resolves.toEqual({ sheets: null });
  });

  it('a importação nunca falha por causa da Capacidade', async () => {
    mocks.release.mockRejectedValueOnce(new Error('fora do ar'));
    await expect(prepareImportedLot('b1')).resolves.toBeUndefined();
    mocks.release.mockResolvedValueOnce({ lotsReady: false });
    await prepareImportedLot('b1');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('salva a escolha do setor com os lotes marcados', async () => {
    await saveLotScope({ mode: 'manual', batches: ['b1', 'b2'] });
    expect(mocks.rpc).toHaveBeenCalledWith('cap_lot_scope_save_v1', { p_mode: 'manual', p_batches: ['b1', 'b2'], p_cut: null });
  });
});
