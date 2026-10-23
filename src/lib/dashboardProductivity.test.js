import { describe, expect, it } from 'vitest';
import { buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';
import { buildDashboardProductivity, summarizeDashboardNonconformities } from '@/lib/dashboardProductivity';

const day = '2026-09-21';
const entry = (patch = {}) => ({ date: day, cell: 'Embalagem', shift: '1º Turno', metric_unit: 'pieces', produced: 72, scrap: 8, downtime: 60, ...patch });
const goal = (patch = {}) => ({ date: day, cell_name: 'Embalagem', shift: '1º Turno', metric_unit: 'pieces', target: 90, capacity: 100, ...patch });
const cells = [{ name: 'Embalagem', shift_hours: { shift1: 8 } }];
function run(entries = [entry()], goals = [goal()], options = {}) {
  const analysis = buildDashboardGoalAnalysis(entries, goals, { period: { from: day, to: day }, ...options });
  return buildDashboardProductivity(analysis, { cells: options.cells || cells, status: options.status });
}

describe('OEE produtivo baseado na capacidade nominal', () => {
  it('recompõe A × P × Q sem descontar refugo ou parada duas vezes', () => {
    const { overall } = run();
    expect(overall.available).toBe(true);
    expect(overall.plannedMinutes).toBe(480);
    expect(overall.operatingMinutes).toBe(420);
    expect(overall.availability).toBeCloseTo(87.5);
    expect(overall.performance).toBeCloseTo(384 / 420 * 100);
    expect(overall.quality).toBeCloseTo(90);
    expect(overall.oee).toBeCloseTo(72);
    expect(overall.availability * overall.performance * overall.quality / 10000).toBeCloseTo(overall.oee);
  });
  it('relatórios manuais informam volume mas não fabricam paradas, qualidade ou OEE', () => {
    const model = run([entry({ source: 'manual_daily_report', scrap: 0, downtime: 0 })]);
    expect(model.overall.oee).toBeNull();
    expect(model.cells[0].quality).toBeNull();
    expect(model.overall.reasons.join(' ')).toContain('relatório manual');
  });
  it('alterar só a meta não altera OEE', () => {
    expect(run([entry()], [goal({ target: 500 })]).overall.oee).toBe(run().overall.oee);
  });
  it('conta horas e capacidade uma vez por turno, mesmo com muitas leituras', () => {
    const model = run(Array.from({ length: 72 }, (_, id) => entry({ id, produced: 1, scrap: 0, downtime: 0 })));
    expect(model.overall.plannedMinutes).toBe(480);
    expect(model.overall.oee).toBeCloseTo(72);
  });
  it('agrega células com velocidades diferentes pelo tempo ideal', () => {
    const model = run([entry(), entry({ cell: 'Usinagem', produced: 30, scrap: 0, downtime: 0 })], [goal(), goal({ cell_name: 'Usinagem', capacity: 50 })], {
      cells: [...cells, { name: 'Usinagem', shift_hours: { shift1: 4 } }],
    });
    expect(model.overall.oee).toBeCloseTo((345.6 + 144) / 720 * 100);
    expect(model.overall.availability * model.overall.performance * model.overall.quality / 10000).toBeCloseTo(model.overall.oee);
  });
  it.each([null, 0, -10])('não substitui capacidade ausente ou inválida (%s) pela meta', (capacity) => {
    const model = run([entry()], [goal({ capacity, target: 100 })]);
    expect(model.overall.oee).toBeNull();
    expect(model.overall.reasons.join(' ')).toContain('capacidade nominal');
  });
  it('não transforma horas de fallback em horas cadastradas', () => {
    const model = run([entry()], [goal()], { cells: [{ name: 'Embalagem', shift_hours: {}, hoursShift1: 8 }] });
    expect(model.overall.oee).toBeNull();
    expect(model.overall.reasons.join(' ')).toContain('horas deste turno');
  });
  it('explica ausência de turno no calendário sem pedir recadastro da capacidade existente', () => {
    const model = run([entry()], [goal({ capacity: 1200 })], { calendar: [{ date: day, is_workday: false }] });
    expect(model.groups[0]).toMatchObject({ status: 'non_workday', capacity: null });
    expect(model.overall.oee).toBeNull();
    expect(model.overall.reasons[0]).toContain('Sem turno planejado');
    expect(model.overall.reasons.join(' ')).not.toContain('Cadastre a capacidade');
  });
  it('calendário explícito permite OEE num domingo com capacidade já cadastrada', () => {
    const sunday = '2026-09-27';
    const options = { period: { from: sunday, to: sunday }, calendar: [{ date: sunday, is_workday: true }] };
    const model = run([entry({ date: sunday })], [goal({ capacity: 1200 })], options);
    expect(model.overall.oee).toBeCloseTo(6);
    expect(model.overall.reasons).toEqual([]);
  });
  it('suspende OEE com parada além do turno ou ritmo superior ao nominal', () => {
    expect(run([entry({ downtime: 500 })]).overall.oee).toBeNull();
    expect(run([entry({ produced: 110 })]).overall.oee).toBeNull();
    expect(run([entry({ produced: 110 })]).overall.reasons.join(' ')).toContain('excede a capacidade');
  });
  it('não declara OEE parcial como OEE consolidado quando um turno está sem base', () => {
    const model = run([entry()], [goal(), goal({ shift: '2º Turno' })]);
    expect(model.overall).toMatchObject({ oee: null, comparableGroups: 1, totalGroups: 2 });
  });
  it.each(['loading', 'error'])('falha de consulta preserva indicadores indisponíveis: %s', (status) => {
    const model = run([entry()], [goal()], { status });
    expect(model.overall.oee).toBeNull();
    expect(model.cells[0].quality).toBeNull();
  });
  it('não soma metros com refugos em peças', () => {
    const model = run([entry({ metric_unit: 'meters', edge_meters: 72 })], [goal({ metric_unit: 'meters' })]);
    expect(model.overall.oee).toBeNull();
    expect(model.cells[0].quality).toBeNull();
  });
});

describe('qualidade apontada por célula', () => {
  it('respeita a regra de produzido bom mais refugo separado', () => {
    expect(run().cells[0]).toMatchObject({ good: 72, scrap: 8, quality: 90 });
  });
  it('usa contagem explícita de peças junto a medição física, sem somá-las', () => {
    const model = run([entry({ metric_unit: 'meters', edge_meters: 250.5, pieces_quantity: 72 })], [goal({ metric_unit: 'meters' })]);
    expect(model.cells[0]).toMatchObject({ good: 72, scrap: 8, quality: 90 });
    expect(model.overall.oee).toBeNull();
  });
  it('expõe base incompleta em vez de calcular só sobre leituras convenientes', () => {
    const model = run([entry(), entry({ metric_unit: 'meters', edge_meters: 120 })]);
    expect(model.cells[0]).toMatchObject({ quality: null, count: 2, comparableReadings: 1 });
  });
  it('sem quantidade ou sem apontamento não vira 100%', () => {
    expect(run([entry({ produced: 0, scrap: 0 })]).cells[0].quality).toBeNull();
    expect(run([]).cells[0].quality).toBeNull();
    expect(buildDashboardProductivity().overall.oee).toBeNull();
  });
  it('exclui estornos e não mistura células de setores diferentes', () => {
    const model = run([entry({ sector_id: 'A' }), entry({ sector_id: 'B', produced: 2, scrap: 8 }), entry({ approval_status: 'reversed' })], []);
    expect(model.cells).toHaveLength(2);
    expect(model.cells.find((cell) => cell.sector_id === 'A').quality).toBe(90);
    expect(model.cells.find((cell) => cell.sector_id === 'B').quality).toBe(20);
  });
});

describe('não conformidades por célula, sem mistura com os apontamentos', () => {
  it('conta abertas e encerradas, exclui canceladas e preserva ocorrências da mesma peça', () => {
    const records = [
      { id: '1', piece_id: 'piece', cell_name: 'Furação ', status: 'open', quantity: 1 },
      { id: '2', piece_id: 'piece', cell_name: 'Furação', status: 'closed', quantity: 1 },
      { id: '3', cell_name: 'Furação', status: 'verification', quantity: 2 },
      { id: '4', cell_name: 'Furação', status: 'cancelled', quantity: 50 },
    ];
    const model = summarizeDashboardNonconformities(records);
    expect(model).toMatchObject({ available: true, count: 3, quantity: 4, open: 2 });
    expect(model.cells).toHaveLength(1);
    expect(model.cells[0]).toMatchObject({ cell: 'Furação', cancelled: 1, quantity: 4 });
  });
  it('não inventa quantidade quando o cadastro não a informa', () => {
    const model = summarizeDashboardNonconformities([{ cell_name: 'Corte', quantity: null, status: 'open' }]);
    expect(model.count).toBe(1);
    expect(model.quantity).toBeNull();
    expect(model.cells[0].quantity).toBeNull();
  });
  it.each(['loading', 'error', 'unavailable'])('não traduz falta de acesso ou erro em zero NCs: %s', (status) => {
    expect(summarizeDashboardNonconformities([], status)).toMatchObject({ available: false, count: null, quantity: null, open: null });
  });
  it('zero confirmado só é apresentado depois de consulta pronta', () => {
    expect(summarizeDashboardNonconformities([], 'ready')).toMatchObject({ available: true, count: 0, quantity: 0, open: 0 });
  });
});
