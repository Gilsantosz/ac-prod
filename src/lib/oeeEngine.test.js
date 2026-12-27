import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { oeeModel } from './oeeMetrics';
import { OEE_NOTES, OEE_REASONS, isOpenStop, shiftOfInstant } from './oeeEngine';

const day = '2026-12-14', period = { from: day, to: day }, T1 = '1º Turno';
const cells = [{ name: 'Furação', goal_mode: 'machines', shift_hours: { shift1: 8, shift2: 8, shift3: 0 } }, { name: 'Corte', goal_mode: 'cell', shift_hours: { shift1: 8, shift2: 8 } }];
const entry = (patch = {}) => ({ id: Math.random(), date: day, cell: 'Furação', shift: T1, metric_unit: 'pieces', produced: 720, scrap: 0, downtime: 0, ...patch });
const machineGoal = (id, patch = {}) => ({ id: `g-${id}`, date: '2026-12-01', shift: T1, machine_id: id, cell_name: 'Furação', metric_unit: 'pieces', target: 400, capacity: 450, nominal_capacity: 500, machine: { name: id, active: true }, ...patch });
const facts = (patch = {}) => ({ stops: [], rejects: [], machines: [{ id: 'f1', cell_name: 'Furação' }, { id: 'f2', cell_name: 'Furação' }], machineGoals: [machineGoal('f1'), machineGoal('f2')], ...patch });
const stop = (patch = {}) => ({ id: 's', date: day, shift: T1, cell: 'Furação', reason: 'Setup', duration_minutes: 48, status: 'resolved', ...patch });
const reject = (n, patch = {}) => ({ id: `r${n}`, created_at: `${day}T13:00:00Z`, origin_cell_name: 'Furação', status: 'released', original_piece_id: `p${n}`, ...patch });
const run = (entries, patch = {}, context = {}) => oeeModel(entries, cells, { goals: [], calendar: [], period, facts: facts(patch), ...context });

describe('OEE com os registros do sistema', () => {
  it('fecha A × P × Q pela capacidade das máquinas, paradas e reprovas', () => {
    // 480 min, 48 parados: A 90%. Fez 720 boas + 80 reprovadas = 800 de 1.000: 384 min ideais em 432: P 88,9%. Q 90%.
    const model = run([entry()], { stops: [stop()], rejects: Array.from({ length: 80 }, (_, n) => reject(n)) });
    expect(model.overall.availability).toBeCloseTo(90);
    expect(model.overall.performance).toBeCloseTo(384 / 432 * 100);
    expect(model.overall.quality).toBeCloseTo(90);
    expect(model.overall.oee).toBeCloseTo(72);
    expect(model.overall).toMatchObject({ complete: true, estimated: false, notes: [] });
    // as perdas mais o tempo bom fecham o tempo planejado
    expect(model.overall.losses.reduce((sum, row) => sum + row.minutes, 0) + model.overall.idealGoodMinutes).toBeCloseTo(480);
    expect(model.groups[0]).toMatchObject({ capacity: 1000, capacitySource: 'machines', rejected: 80 });
  });
  it('sem parada nem reprova registrada calcula, mas avisa que presumiu', () => {
    const { overall } = run([entry()]);
    expect(overall).toMatchObject({ availability: 100, quality: 100, estimated: true });
    expect(overall.oee).toBeCloseTo(72);
    expect(overall.notes).toEqual([OEE_NOTES.no_stops, OEE_NOTES.no_rejects]);
  });
  it('registro que não pôde ser lido deixa a conta estimada, com o aviso, na célula e no total', () => {
    const model = run([entry()], { stops: [stop()], unavailable: ['rejects'] });
    for (const row of [model.overall, model.cells[0]]) {
      expect(row.estimated).toBe(true);
      expect(row.notes[0]).toBe('Não foi possível ler as peças reprovadas: a conta saiu sem esses registros.');
    }
  });
  it('usa o dia do relatório manual com as paradas e reprovas do sistema', () => {
    const { overall } = run([entry({ source: 'manual_daily_report' })], { stops: [stop()] });
    expect(overall.availability).toBeCloseTo(90);
    expect(overall.notes).toContain(OEE_NOTES.manual_report);
  });
  it('parada de uma máquina pesa a parte dela; a mesma parada no apontamento não conta duas vezes', () => {
    expect(run([entry()], { stops: [stop({ machine_id: 'f1' })] }).overall.availability).toBeCloseTo(95);
    expect(run([entry({ downtime: 48 })], { stops: [stop()] }).overall.availability).toBeCloseTo(90);
    expect(run([entry({ downtime: 96 })], { stops: [stop()] }).overall.availability).toBeCloseTo(80);
  });
  it('parada aberta e reprova da Coleta não derrubam a disponibilidade', () => {
    const open = stop({ duration_minutes: 0, downtime: 0, status: 'open' });
    const model = run([entry()], { stops: [open, { ...open, id: 'x', piece_id: 'p1', reason: 'Peça lascada' }] });
    expect(model.overall.availability).toBe(100);
    expect(model.openStops).toBe(1);
    expect(isOpenStop({ ...open, stage_reading_id: 'l1' })).toBe(false);
  });
  it('em sequência vale a capacidade da célula; sem ela, a da máquina mais lenta', () => {
    const goals = [{ id: 'c', date: '2026-12-01', cell_name: 'Corte', shift: T1, metric_unit: 'sheets', target: 100, capacity: 200 }];
    const rows = [entry({ cell: 'Corte', metric_unit: 'sheets', sheet_count: 100, produced: 100 })];
    expect(run(rows, {}, { goals }).groups.find((group) => group.cell === 'Corte')).toMatchObject({ capacity: 200, capacitySource: 'cell', oee: 50 });
    const slow = [machineGoal('c1', { cell_name: 'Corte', metric_unit: 'sheets', nominal_capacity: 160 }), machineGoal('c2', { cell_name: 'Corte', metric_unit: 'sheets', nominal_capacity: 125, capacity: 120 })];
    expect(run(rows, { machineGoals: slow }, { goals: [{ ...goals[0], capacity: 0 }] }).groups.find((group) => group.cell === 'Corte')).toMatchObject({ capacity: 125, capacitySource: 'machines', oee: 80 });
  });
  it('duas máquinas lançando a própria produção somam, mesmo com a célula em sequência, e a que não rodou fica de fora', () => {
    const goals = [{ id: 'c', date: '2026-12-01', cell_name: 'Corte', shift: T1, metric_unit: 'pieces', target: 100, capacity: 0 }];
    const three = ['c1', 'c2', 'c3'].map((id) => machineGoal(id, { cell_name: 'Corte', nominal_capacity: 100 }));
    const rows = [entry({ cell: 'Corte', produced: 80, machine_id: 'c1' }), entry({ cell: 'Corte', produced: 60, machine_id: 'c2' })];
    expect(run(rows, { machineGoals: three }, { goals }).groups.find((group) => group.cell === 'Corte')).toMatchObject({ capacity: 200, oee: 70 });
  });
  it('chapas e metros têm OEE; com reprova em peças, só se a contagem de peças existir', () => {
    const goals = [{ id: 'c', date: '2026-12-01', cell_name: 'Corte', shift: T1, metric_unit: 'sheets', target: 100, capacity: 200 }];
    const rejects = [reject(1, { origin_cell_name: 'Corte' })];
    const rows = (patch) => [entry({ cell: 'Corte', metric_unit: 'sheets', sheet_count: 100, produced: 100, ...patch })];
    const corte = (model) => model.groups.find((group) => group.cell === 'Corte');
    expect(corte(run(rows({ pieces_quantity: 99 }), { rejects }, { goals })).quality).toBeCloseTo(99);
    expect(corte(run(rows(), { rejects }, { goals }))).toMatchObject({ available: false, reasons: [OEE_REASONS.unit] });
  });
  it('produção acima da nominal fica em 100% com aviso, em vez de sumir com o OEE', () => {
    const { overall } = run([entry({ produced: 1200 })]);
    expect(overall).toMatchObject({ performance: 100, oee: 100, estimated: true });
    expect(overall.notes).toContain(OEE_NOTES.over_capacity);
  });
  it('sem capacidade nominal usa a real, avisando; a meta nunca entra', () => {
    const real = [machineGoal('f1', { nominal_capacity: null }), machineGoal('f2', { nominal_capacity: null })];
    expect(run([entry({ produced: 450 })], { machineGoals: real }).groups[0]).toMatchObject({ capacity: 900, capacitySource: 'real', oee: 50 });
    const none = [machineGoal('f1', { nominal_capacity: null, capacity: null }), machineGoal('f2', { nominal_capacity: null, capacity: null })];
    expect(run([entry()], { machineGoals: none }).groups[0]).toMatchObject({ available: false, reasons: [OEE_REASONS.capacity] });
  });
  it('um turno sem base não apaga os outros: o total diz quantos entraram', () => {
    const goals = [{ id: 'c', date: '2026-12-01', cell_name: 'Corte', shift: T1, metric_unit: 'pieces', target: 100, capacity: 200 }];
    const { overall } = run([entry()], {}, { goals });
    expect(overall).toMatchObject({ comparableGroups: 1, totalGroups: 2, complete: false, available: true });
    expect(overall.reasons).toEqual([OEE_REASONS.no_production]);
  });
  it('dia sem trabalho não conta como falta de base', () => {
    const { overall } = run([], {}, { period: { from: '2026-12-13', to: '2026-12-13' } });
    expect(overall).toMatchObject({ available: false, totalGroups: 0 });
  });
  it('por máquina: ritmo pela nominal dela e só as paradas dela', () => {
    const rows = [entry({ produced: 400, machine_id: 'f1' }), entry({ produced: 250, machine_id: 'f2' })];
    const model = run(rows, { stops: [stop({ machine_id: 'f2', duration_minutes: 240 })] });
    expect(model.machines.map((row) => [row.name, Math.round(row.availability), Math.round(row.performance), Math.round(row.oee)])).toEqual([['f2', 50, 100, 50], ['f1', 100, 80, 80]]);
  });
  it('agrupa as paradas por motivo, da maior para a menor', () => {
    const model = run([entry()], { stops: [stop(), stop({ id: 'b', reason: 'Falta de material', duration_minutes: 60 }), stop({ id: 'c', duration_minutes: 20 })] });
    expect(model.stopsByReason.map((row) => [row.reason, row.minutes, row.count])).toEqual([['Setup', 68, 2], ['Falta de material', 60, 1]]);
  });
});

describe('turno em andamento e virada do dia', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('conta só o tempo que já passou', () => {
    vi.setSystemTime(new Date('2026-12-14T13:00:00Z')); // 10h em Brasília: 4 h do 1º turno
    const { overall, groups } = run([entry({ produced: 250 })], {}, { now: new Date() });
    expect(overall.plannedMinutes).toBeGreaterThan(200); expect(overall.plannedMinutes).toBeLessThan(300);
    expect(groups[0].running).toBe(true);
    expect(overall.notes).toContain(OEE_NOTES.running);
  });
  it('reprova da madrugada é do 3º turno do dia anterior', () => {
    expect(shiftOfInstant('2026-12-15T05:00:00Z')).toEqual({ shift: '3º Turno', date: '2026-12-14' });
    expect(shiftOfInstant('2026-12-14T13:00:00Z')).toEqual({ shift: '1º Turno', date: '2026-12-14' });
  });
});
