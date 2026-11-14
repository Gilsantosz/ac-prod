import { describe, expect, it } from 'vitest';
import {
  ageLabel, applyShiftFilters, buildCellBoard, buildDataHealth, buildProductionTrend, consolidateRoute, groupAlertsByCause, isOlderThan,
  orderRouteRows, rankLots, shiftPeriod, stageCodeForCell, alertServerSearch,
} from './shiftCenter';

const cell = (name, produced, target, attainment, extra = {}) => ({ cell: name, metric_unit: 'pieces', unitLabel: 'peças', produced, target, attainment, count: 1, ...extra });

describe('Central do Turno', () => {
  it('meta x realizado: gargalo é a menor célula confirmada abaixo da meta e o total não deixa uma célula acima esconder outra', () => {
    const board = buildCellBoard([
      cell('Corte', 120, 100, 120), cell('Borda', 40, 100, 40), cell('Usinagem', 90, 100, 90),
      cell('Marcenaria', 30, 100, null), cell('Embalagem', 0, 50, null, { count: 0 }), cell('Expedição', 12, null, null),
    ], [{ cell: 'corte', readings: 374, blocked: 37, last_at: '2026-11-09T00:27:23Z' }]);
    expect(board.bottleneck.cell).toBe('Borda');
    expect(board.onTarget).toBe(1);
    expect(board.comparable).toBe(3);
    // (100 + 40 + 90) / 300 → Corte limitado a 100%.
    expect(board.attainment).toBe(76.7);
    expect(board.rows.map(row => [row.cell, row.state])).toEqual([
      ['Borda', 'confirmed'], ['Usinagem', 'confirmed'], ['Corte', 'confirmed'],
      ['Marcenaria', 'partial'], ['Embalagem', 'no_production'], ['Expedição', 'no_target'],
    ]);
    expect(board.rows.find(row => row.cell === 'Corte')).toEqual(expect.objectContaining({ readings: 374, gap: 0 }));
    expect(board.rows.find(row => row.cell === 'Marcenaria')).toEqual(expect.objectContaining({ attainment: null, progress: 30 }));
  });

  it('lotes: mais adiantados primeiro e concluídos à parte, pelo andamento das operações', () => {
    const lots = rankLots([
      { batch_id: 'a', code: '16012', total_operations: 100, completed_operations: 0, progress_percent: 0 },
      { batch_id: 'b', code: '16002', total_operations: 200, completed_operations: 190 },
      { batch_id: 'c', code: '15988', total_operations: 10, completed_operations: 10 },
      { batch_id: 'd', code: '15815', total_operations: 0, progress_percent: 55.44 },
    ]);
    expect(lots.active.map(lot => lot.code)).toEqual(['16002', '15815', '16012']);
    expect(lots.done.map(lot => lot.code)).toEqual(['15988']);
    expect(lots.average).toBe(62.6);
  });

  it('alertas agrupados por causa, com a maior gravidade e os lotes envolvidos', () => {
    const result = groupAlertsByCause([
      { metadata: { type: 'stuck_pieces_group', general_lot_code: '16002', piece_count: 27 }, severity: 'warning', _count: 27 },
      { metadata: { type: 'stuck_pieces_group', general_lot_code: '15995', piece_count: 6 }, severity: 'warning', _count: 6 },
      { signature: 'pending_replacement:x', severity: 'high', _count: 70 },
      { signature: 'pending_replacement:y', severity: 'high', _count: 61 },
      { metadata: { type: 'collection_error' }, severity: 'warning', _count: 33, resolved: true },
    ]);
    expect(result.causes.map(cause => [cause.label, cause.count, cause.severity])).toEqual([['Reposição pendente', 131, 'high'], ['Peças retidas', 33, 'warning']]);
    expect(result.causes[1]).toEqual(expect.objectContaining({ lots: ['15995', '16002'], pieces: 33 }));
    expect(result).toEqual(expect.objectContaining({ total: 164, critical: 131 }));
  });

  it('idade das reposições', () => {
    const now = new Date('2026-11-09T12:00:00Z');
    expect(ageLabel('2026-11-09T11:35:00Z', now)).toBe('25 min');
    expect(ageLabel('2026-11-09T07:00:00Z', now)).toBe('5 h');
    expect(ageLabel('2026-11-02T06:00:00Z', now)).toBe('7 d 6 h');
    expect(ageLabel(null, now)).toBe('—');
    expect(isOlderThan('2026-11-08T11:00:00Z', 24, now)).toBe(true);
    expect(isOlderThan('2026-11-08T13:00:00Z', 24, now)).toBe(false);
  });

  it('confiabilidade: paradas, células sem bipagem, bloqueios e prazo de entrega', () => {
    const items = buildDataHealth({
      summary: { downtime: { occurrences: 0, entries_with_downtime: 0 }, collection: [{ cell: 'Corte', readings: 374, blocked: 37 }] },
      board: { rows: [] }, cellNames: ['Corte', 'Borda', 'Usinagem'], missingTargets: 2,
    });
    expect(items.map(item => item.id)).toEqual(['downtime', 'collection', 'blocked', 'targets', 'deadline']);
    expect(items.find(item => item.id === 'collection').title).toBe('2 de 3 células sem bipagem hoje');
    expect(items.find(item => item.id === 'blocked').title).toBe('37 bipagens bloqueadas hoje (9%)');
    expect(buildDataHealth({ summary: { downtime: { occurrences: 2 }, collection: [{ cell: 'Corte', readings: 10 }] }, cellNames: ['Corte'] }).map(item => item.id)).toEqual(['deadline']);
  });
});

const stage = (code, required, completed, replacement = 0) => ({ stage_code: code, required_pieces: required, completed_pieces: completed, replacement_pending_pieces: replacement });
const ROUTES = {
  b1: { batch_stages: [stage('cut', 100, 100), stage('edge', 80, 40, 5), stage('drill', 0, 0), stage('packaging', 100, 0)],
    lot_stages: { p1: [stage('cut', 60, 60), stage('edge', 50, 30), stage('packaging', 60, 0)], p2: [stage('cut', 40, 40), stage('edge', 30, 10, 5), stage('packaging', 40, 0)] } },
  b2: { batch_stages: [stage('cut', 200, 50), stage('edge', 100, 0), stage('joinery', 20, 0)], lot_stages: {} },
};
const LOTS = rankLots([
  { batch_id: 'b1', code: '16002', total_operations: 280, completed_operations: 140 },
  { batch_id: 'b2', code: '16012', total_operations: 320, completed_operations: 50 },
  { batch_id: 'b3', code: '15990', total_operations: 10, completed_operations: 10 },
]);

describe('Central do Turno — roteiro produtivo e filtros', () => {
  it('consolida o roteiro de todos os lotes por etapa, na ordem do percurso, sem contar lote ainda não carregado', () => {
    const route = consolidateRoute({ lots: [...LOTS.active, ...LOTS.done], routes: ROUTES });
    expect(route.stages.map(item => [item.label, item.required, item.completed, item.replacement, item.pending, item.progress])).toEqual([
      ['Corte', 300, 150, 0, 150, 50], ['Bordo', 180, 40, 5, 135, 22.2], ['Marcenaria', 20, 0, 0, 20, 0], ['Embalagem', 100, 0, 0, 100, 0],
    ]);
    expect(route.totals).toEqual({ required: 600, completed: 190, replacement: 5, pending: 405, progress: 31.7 });
    expect(route.heaviest.label).toBe('Corte');
    expect([route.loaded, route.missing]).toEqual([2, 1]);
  });

  it('filtra o roteiro por lote, por pedido e por célula', () => {
    const lot = consolidateRoute({ lots: LOTS.active.filter(row => row.batch_id === 'b1'), routes: ROUTES });
    expect(lot.totals).toEqual(expect.objectContaining({ required: 280, completed: 140, progress: 50 }));
    const order = consolidateRoute({ lots: LOTS.active.filter(row => row.batch_id === 'b1'), routes: ROUTES, orderId: 'p2' });
    expect(order.stages.map(item => [item.code, item.required, item.completed, item.pending])).toEqual([['cut', 40, 40, 0], ['edge', 30, 10, 15], ['packaging', 40, 0, 40]]);
    // "Borda" e "Bordo" são a mesma etapa; uma célula fora do roteiro não zera a tela em silêncio.
    const cell = consolidateRoute({ lots: LOTS.active, routes: ROUTES, cell: 'Borda' });
    expect(cell.stages.map(item => item.code)).toEqual(['edge']);
    expect(cell.totals.required).toBe(180);
    expect(consolidateRoute({ lots: LOTS.active, routes: ROUTES, cell: 'Almoxarifado' })).toEqual(expect.objectContaining({ stages: [], cellOutsideRoute: true }));
    expect(['Usinagem', 'Usinagem CNC', 'Furação', 'Separação', 'ADM'].map(stageCodeForCell)).toEqual(['cnc', 'cnc', 'drill', 'separation', null]);
  });

  it('andamento por pedido do lote, mais adiantado primeiro', () => {
    const rows = orderRouteRows(ROUTES.b1, [{ id: 'p2', order: '147002', customer: 'B' }, { id: 'p1', order: '147001', customer: 'A' }, { id: 'p9', order: '1', customer: 'sem peças' }]);
    expect(rows.map(row => [row.order, row.progress, row.stages.edge.progress])).toEqual([['147001', 52.9, 60], ['147002', 45.5, 33.3]]);
  });

  const source = {
    lots: LOTS,
    replacements: { open: 465, delayed: 400, oldest_at: '2026-11-02T06:14:31Z',
      by_lot: [
        { general_lot_code: '16002', lot_code: 'L-1', order_number: '147001', customer_name: 'CLIENTE A', open: 9 },
        { general_lot_code: '16002', lot_code: 'L-2', order_number: '147002', customer_name: 'CLIENTE B', open: 4 },
        { general_lot_code: '16012', lot_code: 'L-3', order_number: '150000', customer_name: 'CLIENTE C', open: 2 },
      ],
      by_cell: [{ cell: 'Corte', open: 300 }, { cell: 'Borda', open: 165 }] },
    // Mesmo formato do get_mes_dashboard_summary_v1: metadata só com type, general_lot_code e piece_count.
    alerts: [
      { cell: 'Corte', severity: 'high', _count: 3, metadata: { type: 'late_lot', general_lot_code: '16002', piece_count: 0 } },
      { cell: 'Borda', severity: 'warning', _count: 2, metadata: { type: 'stuck_pieces_group', general_lot_code: '16002', piece_count: 6 } },
      { cell: 'Corte', severity: 'warning', _count: 5, metadata: { type: 'collection_error', general_lot_code: '16012', piece_count: 0 } },
    ],
    boardRows: [{ cell: 'Corte' }, { cell: 'Borda' }],
  };
  const total = alerts => alerts.reduce((sum, alert) => sum + alert._count, 0);

  it('sem filtro mostra a consolidação completa', () => {
    const view = applyShiftFilters(source, {});
    expect(view.filtered).toBe(false);
    expect(view.lots.total).toBe(3);
    expect(view.replacements).toEqual(expect.objectContaining({ open: 465, partial: false }));
    expect(total(view.alerts)).toBe(10);
  });

  it('filtro por lote recorta lotes, reposições e alertas do lote', () => {
    const view = applyShiftFilters(source, { lot: 'b1' });
    expect(view.lotCode).toBe('16002');
    expect(view.lots.active.map(row => row.code)).toEqual(['16002']);
    expect(view.replacements.by_lot.map(row => row.order_number)).toEqual(['147001', '147002']);
    // O total passa a ser o da lista (pedidos mais antigos), e isso fica sinalizado.
    expect(view.replacements).toEqual(expect.objectContaining({ open: 13, partial: true }));
    expect(total(view.alerts)).toBe(5);
  });

  it('filtro por pedido dentro do lote: reposições aqui, alertas pelo filtro do servidor (o resumo não traz pedido)', () => {
    const order = { id: 'p2', order: '147002', lotCode: 'L-2' };
    const view = applyShiftFilters(source, { lot: 'b1', order });
    expect(view.replacements.by_lot.map(row => row.order_number)).toEqual(['147002']);
    // Os grupos já chegam filtrados pelo pedido no servidor; o filtro local não pode zerá-los por falta do campo.
    expect(total(view.alerts)).toBe(5);
    expect(alertServerSearch({ lots: LOTS, order, search: 'ignorado' })).toBe('147002');
  });

  it('busca de alertas vai ao servidor, exceto quando o texto é código de lote', () => {
    expect(alertServerSearch({ lots: LOTS, search: ' Cliente A ' })).toBe('Cliente A');
    expect(alertServerSearch({ lots: LOTS, search: '1601' })).toBe('');
    expect(alertServerSearch({ lots: LOTS, search: '' })).toBe('');
  });

  it('célula junto com lote, pedido ou busca: total de reposições indisponível, nunca o de todas as células', () => {
    const view = applyShiftFilters(source, { lot: 'b1', cell: 'Borda' });
    expect(view.replacements).toEqual(expect.objectContaining({ open: null, unavailable: true, partial: false }));
    expect(applyShiftFilters(source, { search: 'cliente a', cell: 'Corte' }).replacements.unavailable).toBe(true);
    expect(applyShiftFilters(source, { cell: 'Borda' }).replacements).toEqual(expect.objectContaining({ open: 165, unavailable: false }));
  });

  it('filtro por célula recorta alertas, origem das reposições e linhas de meta, tratando acento e caixa', () => {
    const view = applyShiftFilters(source, { cell: 'borda' });
    expect(total(view.alerts)).toBe(2);
    expect(view.replacements).toEqual(expect.objectContaining({ open: 165, partial: false, filtered: true }));
    expect(view.boardRows).toEqual([{ cell: 'Borda' }]);
    expect(view.lots.total).toBe(3);
  });

  it('busca: código de lote recorta os lotes; pedido ou cliente recorta reposições e alertas; situação separa concluídos', () => {
    expect(applyShiftFilters(source, { search: '1601' }).lots.active.map(row => row.code)).toEqual(['16012']);
    const byCustomer = applyShiftFilters(source, { search: 'cliente a' });
    expect(byCustomer.lots.total).toBe(3);
    expect(byCustomer.replacements.by_lot.map(row => row.order_number)).toEqual(['147001']);
    expect(total(byCustomer.alerts)).toBe(10);
    expect(applyShiftFilters(source, { status: 'done' }).lots.done.map(row => row.code)).toEqual(['15990']);
    expect(applyShiftFilters(source, { status: 'active' }).lots.total).toBe(2);
  });

  it('evolução: por hora em um dia e por dia em um intervalo, sem somar peças com metros', () => {
    const entries = [
      { date: '2026-11-13', hour: '07:00', cell: 'Corte', metric_unit: 'sheets', produced: 10 },
      { date: '2026-11-13', hour: '07:30', cell: 'Borda', metric_unit: 'meters', produced: 120.5 },
      { date: '2026-11-13', hour: 9, cell: 'Usinagem', metric_unit: 'pieces', produced: 40 },
      { date: '2026-11-13', hour: null, cell: 'Usinagem', metric_unit: 'pieces', produced: 99 },
      { date: '2026-11-12', hour: '10', cell: 'Usinagem', metric_unit: 'pieces', produced: 70 },
    ];
    const day = buildProductionTrend(entries.filter(entry => entry.date === '2026-11-13'), { from: '2026-11-13', to: '2026-11-13' });
    expect(day.hourly).toBe(true);
    expect(day.withoutHour).toBe(1);
    expect(day.series.map(item => item.key)).toEqual(['pieces', 'meters', 'sheets']);
    expect(day.data).toEqual([{ key: '07', name: '07h', pieces: 0, meters: 120.5, sheets: 10 }, { key: '09', name: '09h', pieces: 40, meters: 0, sheets: 0 }]);
    const week = buildProductionTrend(entries, { ...shiftPeriod('7d', '2026-11-13'), cell: 'usinagem' });
    expect(week.data).toHaveLength(7);
    expect(week.data.slice(-2)).toEqual([{ key: '2026-11-12', name: '12/11', pieces: 70 }, { key: '2026-11-13', name: '13/11', pieces: 139 }]);
    expect(shiftPeriod('today', '2026-11-13')).toEqual({ value: 'today', days: 1, from: '2026-11-13', to: '2026-11-13' });
    expect(shiftPeriod('14d', '2026-11-13').from).toBe('2026-10-31');
  });
});
