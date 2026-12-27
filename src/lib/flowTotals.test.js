import { describe, it, expect } from 'vitest';
import { aggregateFlowTotals, buildDashboardGoalAnalysis } from './dashboardGoalAnalysis';
import { analyzeGoalProgress, summaryFromGoalProgress } from './goalProgress';
import { createGoalSummaryReport } from './goalSummaryReport';
import { buildShiftCenterGoalAnalysis } from './shiftCenterGoals';
import { buildHandoverText } from './shiftCenterAttention';
import { finalPiecesStage, flowStageRank, unitTotalLabel } from './flowTotals';
import { ROUTE_STAGES, stageRankForCell } from './shiftCenter';
import { productionGoalsPreview, recipientMessagePreview } from '../../supabase/functions/_shared/productionReports/recipientMessagePreview.mjs';

// Um dia real de fluxo: a mesma peça passa por separação, montagem e embalagem.
const DAY = '2026-12-21', NEXT = '2026-12-22', T1 = '1º Turno', T2 = '2º Turno', T3 = '3º Turno';
const GOALS = [['Corte', 'sheets', 90], ['Bordo', 'meters', 7000], ['Furação', 'pieces', 1100], ['Usinagem CNC', 'pieces', 1000],
  ['Separação', 'pieces', 1500], ['Montagem de módulo', 'pieces', 1500], ['Embalagem', 'pieces', 1500]];
const MADE = { Corte: 80, Bordo: 6500, 'Furação': 900, 'Usinagem CNC': 700, 'Separação': 1440, 'Montagem de módulo': 1415, Embalagem: 1385 };
const goals = GOALS.flatMap(([cell_name, metric_unit, target], index) => [T1, T2].map(shift => ({ id: `g${index}${shift}`, date: '2026-12-01', cell_name, metric_unit, target, shift })));
const entry = (cell, shift, produced, extra = {}) => ({ id: `${cell}${shift}${extra.date || DAY}`, date: DAY, cell, shift, produced, scrap: 0, downtime: 0, source: 'manual_entry',
  metric_unit: GOALS.find(goal => goal[0] === cell)[1], ...extra });
const entries = GOALS.flatMap(([cell]) => [T1, T2].map(shift => entry(cell, shift, MADE[cell])));
const period = { from: DAY, to: DAY };
const summaryOf = (rows, options = {}) => summaryFromGoalProgress(analyzeGoalProgress(rows, { goals, calendar: [] }, { period, status: 'ready', ...options }));
const unit = (summary, key) => summary.totalsByUnit.find(row => row.metric_unit === key);

describe('total de peças: só a última etapa do fluxo', () => {
  it('conhece a ordem da peça e usa a mesma ordem da Central', () => {
    const ranks = [...ROUTE_STAGES.map(stage => stage.label)].map(flowStageRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBe(ROUTE_STAGES.length);
    expect(flowStageRank('Montagem de módulo')).toBeGreaterThan(flowStageRank('SEPARAÇÃO '));
    expect(flowStageRank('Montagem de módulo')).toBeLessThan(flowStageRank('Embalagem'));
    expect(flowStageRank('Embalagem 2')).toBe(flowStageRank('embalagem'));
    expect(flowStageRank('Expedição')).toBe(99);
    expect(stageRankForCell('Furação ')).toBe(flowStageRank('Furação'));
  });

  it('não multiplica a meta: 1.500 por turno em três etapas continua 3.000 no dia', () => {
    const summary = summaryOf(entries);
    expect(unit(summary, 'pieces')).toMatchObject({ target: 3000, realized: 2770, totalStage: 'Embalagem' });
    expect(unit(summary, 'pieces').efficiencyTarget).toBeCloseTo(92.33, 2);
    // Chapas e metros têm uma etapa só e não mudam.
    expect(unit(summary, 'sheets')).toMatchObject({ target: 180, realized: 160 });
    expect(unit(summary, 'meters')).toMatchObject({ target: 14000, realized: 13000 });
    expect(unit(summary, 'meters').totalStage).toBeUndefined();
    // Cada etapa segue com o próprio número.
    expect(summary.byCell.find(row => row.cell === 'Separação')).toMatchObject({ target: 3000, realized: 2880 });
    expect(summary.byCell.find(row => row.cell === 'Montagem de módulo')).toMatchObject({ target: 3000, realized: 2830 });
    // Por turno vale a mesma regra, e os turnos fecham com o dia.
    const shifts = summary.byShift.filter(row => row.metric_unit === 'pieces');
    expect(shifts.map(row => row.realized)).toEqual([1385, 1385]);
    expect(shifts.reduce((sum, row) => sum + row.target, 0)).toBe(3000);
  });

  it('refugo e parada continuam somando todas as etapas', () => {
    const rows = entries.map(row => row.cell === 'Furação' ? { ...row, scrap: 10, downtime: 15 } : row.cell === 'Embalagem' ? { ...row, scrap: 1, downtime: 5 } : row);
    const total = unit(summaryOf(rows), 'pieces');
    expect(total).toMatchObject({ scrap: 22, downtime: 40, good: 2768 });
    expect(total.scrapRate).toBeCloseTo(22 / 2770 * 100, 6);
  });

  it('a última etapa não muda no dia, no turno ou no sábado em que ela não produziu', () => {
    const rows = [...entries, entry('Furação', T1, 500, { date: NEXT })];
    const analysis = analyzeGoalProgress(rows, { goals, calendar: [] }, { period: { from: DAY, to: NEXT }, status: 'ready' });
    const byDay = aggregateFlowTotals(analysis.goalBuckets.filter(bucket => bucket.metric_unit === 'pieces'), bucket => bucket.date);
    expect(byDay.find(row => row.key === NEXT)).toMatchObject({ produced: 0, target: 3000, count: 0 });
    // A soma dos dias fecha com o período.
    expect(byDay.reduce((sum, row) => sum + row.produced, 0)).toBe(analysis.units.find(row => row.key === 'pieces').produced);
    // Só o 3º turno, sem meta de embalagem nele: a furação não vira "total de peças".
    const night = summaryOf([entry('Furação', T3, 300)], { shifts: [T3] });
    expect(unit(night, 'pieces')).toMatchObject({ realized: 0, target: null, entries: 0, totalStage: 'Embalagem' });
    const saturday = '2026-12-19';
    const extra = summaryFromGoalProgress(analyzeGoalProgress([entry('Usinagem CNC', T1, 80, { date: saturday })], { goals, calendar: [] }, { period: { from: saturday, to: saturday }, status: 'ready' }));
    expect(unit(extra, 'pieces')).toMatchObject({ realized: 0, totalStage: 'Embalagem' });
  });

  it('respeita o recorte: uma célula mostra o número dela e duas mostram a última delas', () => {
    const one = summaryOf(entries, { cellNames: ['Furação'] });
    expect(unit(one, 'pieces')).toMatchObject({ realized: 1800, target: 2200 });
    expect(unit(one, 'pieces').totalStage).toBeUndefined();
    expect(unit(summaryOf(entries, { cellNames: ['Furação', 'Usinagem CNC'] }), 'pieces')).toMatchObject({ realized: 1400, totalStage: 'Usinagem CNC' });
    const panel = buildDashboardGoalAnalysis(entries, goals, { period, filters: { cell: 'Separação' }, validCells: GOALS.map(goal => goal[0]), status: 'ready' });
    expect(panel.units.find(row => row.key === 'pieces')).toMatchObject({ produced: 2880, target: 3000 });
  });

  it('células da mesma etapa trabalham em paralelo e somam; sem etapa conhecida, a soma continua', () => {
    const parallel = finalPiecesStage(['Embalagem', 'Embalagem 2', 'Separação'].map(cell => ({ cell, metric_unit: 'pieces' })));
    expect(parallel).toMatchObject({ label: 'Embalagem + Embalagem 2', leavesOut: true });
    expect(finalPiecesStage([{ cell: 'Linha A', metric_unit: 'pieces' }, { cell: 'Linha B', metric_unit: 'pieces' }])).toBeNull();
    const plain = buildDashboardGoalAnalysis([{ id: 1, date: DAY, cell: 'Linha A', shift: T1, produced: 10, metric_unit: 'pieces' }, { id: 2, date: DAY, cell: 'Linha B', shift: T1, produced: 5, metric_unit: 'pieces' }], [], { period });
    expect(plain.units[0]).toMatchObject({ produced: 15 });
    expect(unitTotalLabel(plain.units[0])).toBe('peças');
  });

  it('a Central e o texto da passagem de turno usam o mesmo total', () => {
    const options = { period, filters: { cell: 'all', shift: T1 }, validCells: GOALS.map(goal => goal[0]), status: 'ready' };
    const center = buildShiftCenterGoalAnalysis(entries, { goals, calendar: [] }, options);
    const pieces = center.displayUnits.find(row => row.unit === 'pieces');
    expect(pieces).toMatchObject({ produced: 1385, target: 1500, totalStage: 'Embalagem' });
    const text = buildHandoverText({ sectorName: 'LSM', date: DAY, units: center.displayUnits });
    expect(text).toContain('Peças (última etapa: Embalagem): 1.385 de 1.500');
    const cell = buildShiftCenterGoalAnalysis(entries, { goals, calendar: [] }, { ...options, displayCell: 'Separação' }).displayUnits.find(row => row.unit === 'pieces');
    expect(cell).toMatchObject({ produced: 1440, target: 1500 });
    expect(cell.totalStage).toBeUndefined();
  });

  it('o relatório exportado diz de qual etapa é o total', () => {
    const report = createGoalSummaryReport({ date: DAY, summary: summaryOf(entries) });
    expect(report.summary.find(item => item.key === 'production-pieces')).toMatchObject({ label: 'Realizado (peças · última etapa: Embalagem)', value: 2770 });
    expect(report.summary.find(item => item.key === 'goal-meters')).toMatchObject({ label: 'Meta (metros)', value: 14000 });
  });
});

describe('mensagem de produção e metas por célula', () => {
  const cells = GOALS.map(([name]) => ({ name, active: true }));
  const snapshot = (rows, selected = []) => ({ coverage: { complete: true }, sector: { name: 'LSM' }, productiveDate: DAY,
    filters: { shifts: [T1, T2], cells: selected }, summary: summaryOf(rows) });

  it('fecha peças com a última etapa e diz qual é', () => {
    const { text } = recipientMessagePreview(snapshot(entries), null, cells, 'production_goals');
    expect(text).toContain('*peças*\nÚltima etapa: Embalagem\nProduzido: 2.770 peças\nMeta: 3.000 peças\nAtingimento: 92,33%');
    expect(text).toContain('*metros*\nProduzido: 13.000 metros');
    for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(60);
  });
  it('sem produção na última etapa informa "sem apontamento", nunca o número de outra etapa', () => {
    const { text } = recipientMessagePreview(snapshot(entries.filter(row => row.cell !== 'Embalagem')), null, cells, 'production_goals');
    expect(text).toContain('*peças*\nÚltima etapa: Embalagem\nProduzido: sem apontamento\nMeta: 3.000 peças\nAtingimento: —');
  });
  it('destinatário sem a Embalagem recebe a última das células dele, sem o nome das outras', () => {
    const preview = productionGoalsPreview(snapshot(entries, ['Furação', 'Usinagem CNC']), cells);
    expect(preview.totalsByUnit).toEqual([expect.objectContaining({ produced: 1400, target: 2000, totalStage: 'Usinagem CNC' })]);
    expect(JSON.stringify(preview)).not.toContain('Embalagem');
  });
});
