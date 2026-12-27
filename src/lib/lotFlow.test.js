import { describe, expect, it } from 'vitest';
import { buildLotFlow, buildLotFlows, buildShiftSummary, buildStageCards, buildStageHistory, lotAttentionItems, orderFlowState, separationQueue, stageStatus } from './lotFlow';

const stage = (code, required, completed, replacement = 0) => ({ stage_code: code, required_pieces: required, completed_pieces: completed, replacement_pending_pieces: replacement });
const NOW = Date.parse('2026-12-16T13:40:00Z');

describe('orderFlowState', () => {
  it('libera para a separação só com todas as etapas produtivas concluídas', () => {
    expect(orderFlowState([stage('cut', 10, 10), stage('edge', 6, 6), stage('separation', 10, 0)]).state).toBe('ready');
    expect(orderFlowState([stage('cut', 10, 10), stage('edge', 6, 5), stage('separation', 10, 0)]).state).toBe('production');
  });
  it('peça em reposição trava o pedido mesmo com as demais concluídas', () => {
    const flow = orderFlowState([stage('cut', 10, 10), stage('drill', 8, 6, 2), stage('separation', 10, 0)]);
    expect(flow.state).toBe('replacement');
    expect(flow.replacement).toBe(2);
    expect(flow.missing).toBe(2);
  });
  it('separação e embalagem avançam o estado e não contam como produção', () => {
    expect(orderFlowState([stage('cut', 4, 4), stage('separation', 4, 2), stage('packaging', 4, 0)]).state).toBe('separating');
    expect(orderFlowState([stage('cut', 4, 4), stage('separation', 4, 4), stage('packaging', 4, 1)]).state).toBe('packing');
    const packed = orderFlowState([stage('cut', 4, 4), stage('separation', 4, 4), stage('packaging', 4, 4)]);
    expect(packed.state).toBe('packed');
    expect(packed.production.percent).toBe(100);
  });
  it('sem etapas obrigatórias devolve nulo', () => {
    expect(orderFlowState([stage('cut', 0, 0)])).toBeNull();
  });
});

describe('buildLotFlow', () => {
  const lot = { batch_id: 'b1', code: '16141', total_parts: 20, customers_count: 2, created_at: '2026-12-12T10:00:00Z' };
  const route = {
    batch_stages: [stage('cut', 20, 20), stage('edge', 12, 10), stage('drill', 16, 12, 2), stage('separation', 20, 6), stage('packaging', 20, 0)],
    lot_stages: {
      o1: [stage('cut', 10, 10), stage('edge', 6, 6), stage('drill', 8, 8), stage('separation', 10, 6), stage('packaging', 10, 0)],
      o2: [stage('cut', 10, 10), stage('edge', 6, 4), stage('drill', 8, 4, 2), stage('separation', 10, 0), stage('packaging', 10, 0)],
    },
  };
  const orders = [{ id: 'o1', order: '88401', customer: 'A' }, { id: 'o2', order: '88402', customer: 'B' }];
  const entries = [
    { pcp_import_batch_id: 'b1', cell: 'Furação', created_at: '2026-12-16T13:30:00Z' },
    { pcp_import_batch_id: 'b1', cell: 'Corte', created_at: '2026-12-16T09:00:00Z' },
    { pcp_import_batch_id: 'outro', cell: 'Bordo', created_at: '2026-12-16T13:39:00Z' },
  ];
  const flow = buildLotFlow({ lot, route, orders, entries, now: NOW });

  it('soma produção em peças-etapa e libera só pedidos completos', () => {
    expect(flow.production).toEqual({ required: 48, completed: 42, percent: 87.5 });
    expect(flow.released).toEqual({ pieces: 10, orders: 1, percent: 50 });
    expect(flow.separated).toEqual({ pieces: 6, percent: 30 });
    expect(flow.packed).toEqual({ pieces: 0, percent: 0 });
    expect(flow.replacement).toEqual({ pieces: 2, orders: 1 });
    expect(flow.status).toBe('separating');
  });
  it('mostra as etapas com bipagem do próprio lote nos últimos 30 min', () => {
    expect(flow.active).toEqual(['Furação']);
    expect(flow.heaviest).toEqual({ code: 'drill', label: 'Furação', pending: 4 });
  });
  it('sem roteiro carregado não inventa percentuais', () => {
    const pending = buildLotFlow({ lot, route: null, now: NOW });
    expect(pending.loaded).toBe(false);
    expect(pending.released.percent).toBeNull();
    expect(pending.status).toBe('loading');
  });
  it('ordena os lotes do mais antigo para o mais novo e anexa peças paradas', () => {
    const flows = buildLotFlows({ lots: [{ ...lot, batch_id: 'b2', code: '16150', created_at: '2026-12-15T10:00:00Z' }, lot], routes: { b1: route },
      orders: orders.map(order => ({ ...order, batchId: 'b1' })), stalled: { byLot: [{ batchId: 'b1', count: 7 }] }, now: NOW });
    expect(flows.map(row => row.code)).toEqual(['16141', '16150']);
    expect(flows[0].stalled).toBe(7);
    expect(flows[0].orders.map(row => row.order)).toEqual(['88401', '88402']);
  });
  it('fila de separação e itens de atenção vêm dos pedidos', () => {
    const queue = separationQueue([flow]);
    expect(queue.ready).toHaveLength(1);
    expect(queue.ready[0].order.state).toBe('separating');
    expect(queue.near.map(row => row.order.order)).toEqual(['88402']);
    const items = lotAttentionItems([flow], { now: NOW, replacementAgeByLot: new Map([['16141', NOW - 30 * 3_600_000]]) });
    expect(items[0]).toMatchObject({ severity: 'high', kind: 'replacement' });
    expect(items[0].title).toContain('travam 1 pedido(s) do lote 16141');
  });
});

describe('buildStageCards', () => {
  const clock = { started: true, ended: false, projectable: true, elapsedHours: 4, remainingHours: 4, totalHours: 8, endLabel: '14:00' };
  const cells = [{ cell: 'Bordo', metric_unit: 'meters', unitLabel: 'metros', produced: 1000, target: 2600, attainment: 38.5 },
    { cell: 'Corte', metric_unit: 'sheets', unitLabel: 'chapas', produced: 60, target: 120, attainment: 50 }];
  const entries = [
    { cell: 'Bordo', metric_unit: 'meters', produced: 600, pieces_quantity: 300, hour: '08:00', pcp_import_batch_id: 'b2', created_at: '2026-12-16T13:35:00Z' },
    { cell: 'Bordo', metric_unit: 'meters', produced: 400, pieces_quantity: 210, hour: '09:10', pcp_import_batch_id: 'b1', created_at: '2026-12-16T12:10:00Z' },
    { cell: 'Corte', metric_unit: 'sheets', produced: 60, pieces_quantity: 800, hour: '07:00', pcp_import_batch_id: 'b1', created_at: '2026-12-16T10:00:00Z' },
  ];
  const cards = buildStageCards({ cells, entries, clock, lotCodes: new Map([['b1', '16141'], ['b2', '16147']]), now: NOW });
  it('ordena pelo roteiro e divide a produção por lote na unidade da etapa', () => {
    expect(cards.map(card => card.cell)).toEqual(['Corte', 'Bordo']);
    const edge = cards[1];
    expect(edge.pieces).toBe(510);
    expect(edge.byLot).toEqual([{ id: 'b2', code: '16147', value: 600 }, { id: 'b1', code: '16141', value: 400 }]);
    expect(edge.hourly).toEqual([{ hour: 8, value: 600 }, { hour: 9, value: 400 }]);
    expect(edge.nowLot).toBe('16147');
    expect(edge.status).toBe('off_track');
    expect(cards[0].nowLot).toBeNull();
  });
  it('em dia não útil diz "Dia não útil" em vez de "Sem meta"', () => {
    const sunday = buildStageCards({ cells: [{ cell: 'Corte', metric_unit: 'sheets', unitLabel: 'chapas', produced: 30, target: null, buckets: 1, nonWorkday: 1 }],
      entries: [], clock, now: NOW });
    expect(sunday[0].outsideCalendar).toBe(true);
    expect(stageStatus(sunday[0])[1]).toBe('Dia não útil');
    const noGoal = buildStageCards({ cells: [{ cell: 'Corte', metric_unit: 'sheets', unitLabel: 'chapas', produced: 30, target: null, buckets: 1, nonWorkday: 0 }],
      entries: [], clock, now: NOW });
    expect(stageStatus(noGoal[0])[1]).toBe('Sem meta');
  });
  it('usa o atingimento oficial e suspende o percentual sem base completa ou com fonte em falha', () => {
    const base = { metric_unit: 'pieces', unitLabel: 'peças', target: 100, count: 2 };
    const [comparable, partial, unassigned, waiting, toMeasure] = buildStageCards({ clock, now: NOW, cells: [
      { ...base, cell: 'Embalagem', produced: 90, comparableProduced: 60, attainment: 60 },
      { ...base, cell: 'Furação', produced: 40, attainment: null, measurementPending: 3 },
      { ...base, cell: 'Usinagem', produced: 70, attainment: null, unassignedShiftCount: 1 },
      { ...base, cell: 'Montagem', produced: 0, count: 0, attainment: null },
      { ...base, cell: 'Corte', metric_unit: 'sheets', unitLabel: 'chapas', produced: 0, count: 0, attainment: null, measurementPending: 4 },
    ] }).sort((a, b) => ['Embalagem', 'Furação', 'Usinagem', 'Montagem', 'Corte'].indexOf(a.cell) - ['Embalagem', 'Furação', 'Usinagem', 'Montagem', 'Corte'].indexOf(b.cell));
    // Volume de outra unidade aparece no total, mas a meta compara só o volume comparável.
    expect(comparable).toMatchObject({ produced: 90, share: 60, reason: null });
    expect(comparable.pace.projected).toBe(120);
    expect(partial).toMatchObject({ share: null, reason: 'measurement', status: 'suspended' });
    expect(partial.pace.projected).toBeNull();
    expect(unassigned).toMatchObject({ share: null, reason: 'unassigned', status: 'suspended' });
    expect(waiting).toMatchObject({ share: 0, reason: null, status: 'off_track' });
    expect(toMeasure).toMatchObject({ share: null, reason: 'measurement', measurementPending: 4 });
    const failed = buildStageCards({ clock, now: NOW, available: false, cells: [{ ...base, cell: 'Embalagem', produced: 90, attainment: 90 }] })[0];
    expect(failed).toMatchObject({ produced: 90, share: null, reason: 'unavailable', status: 'suspended' });
    expect(buildShiftSummary({ cards: [failed, partial, comparable] }).onTrack).toEqual({ value: 1, of: 1 });
  });
  it('resumo conta etapas no ritmo e soma reposições e paradas', () => {
    const summary = buildShiftSummary({ cards, flows: [], stalled: { total: 4, truncated: false },
      downtime: { occurrences: 2, occurrence_minutes: 30, entries_with_downtime: 1, entry_minutes: 16 } });
    expect(summary.onTrack).toEqual({ value: 1, of: 2 }); // Corte projeta 100%; Bordo, 77%.
    expect(summary.downtime).toEqual({ minutes: 46, occurrences: 3 });
    expect(summary.stalled).toEqual({ pieces: 4, truncated: false });
  });
});

describe('buildStageHistory', () => {
  it('calcula o atingimento por célula e dia só com metas comparáveis', () => {
    const rows = buildStageHistory([
      { date: '2026-12-15', cell: 'Bordo', metric_unit: 'meters', unitLabel: 'metros', produced: 2000, comparableProduced: 2000, target: 2500 },
      { date: '2026-12-15', cell: 'Furação', metric_unit: 'pieces', unitLabel: 'peças', produced: 10, target: 0 },
    ], { dates: ['2026-12-14', '2026-12-15'] });
    expect(rows).toHaveLength(1);
    expect(rows[0].days).toEqual([{ date: '2026-12-14', attainment: null }, { date: '2026-12-15', attainment: 80 }]);
  });
});

describe('ordem das etapas nos cartões', () => {
  it('a montagem de módulo fica entre a separação e a embalagem; célula fora do fluxo vai para o fim', () => {
    const cells = ['Almoxarifado', 'Embalagem', 'Montagem de módulo', 'Corte', 'Separação'].map(cell => ({ cell, metric_unit: 'pieces', target: 10, produced: 1 }));
    expect(buildStageCards({ cells }).map(card => card.cell)).toEqual(['Corte', 'Separação', 'Montagem de módulo', 'Embalagem', 'Almoxarifado']);
  });
});
