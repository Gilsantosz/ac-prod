import { describe, expect, it } from 'vitest';
import { buildDashboardGoalAnalysis as analyze, normalizeDashboardProduction } from './dashboardGoalAnalysis';
import { createProductionAnalysisReport } from './reports/productionAnalysisReport';

const day = '2026-09-21';
const opts = { period: { from: day, to: day }, validCells: ['Corte', 'Bordo', 'Embalagem', 'Furação'] };
const goal = (patch = {}) => ({ id: 'goal', date: '2026-07-29', cell_name: 'Bordo', shift: '1º Turno', metric_unit: 'meters', target: 3000, capacity: 9999, ...patch });
const entry = (patch = {}) => ({ id: 'entry', date: day, cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 875, target: 0, scrap: 0, downtime: 0, ...patch });
const meters = (analysis) => analysis.units.find((u) => u.key === 'meters');

 describe('reconciliação das metas vigentes do painel', () => {
  it('recupera a meta antiga vigente embora a escrita possua target zero', () => {
    const a = analyze([entry()], [goal()], opts);
    expect(meters(a).target).toBe(3000);
    expect(meters(a).attainment).toBeCloseTo(29.1666667);
    expect(a.goalBuckets[0]).toMatchObject({ goal_date: '2026-07-29', is_inherited: true });
    expect(a.insights.some((i) => i.id === 'missing-target')).toBe(false);
  });
  it('compara a meta em volumes com as capas fechadas em volumes, sem somar com capas ou peças', () => {
    const row = (patch) => entry({ cell: 'Capas Fechadas', produced: 0, ...patch });
    const covers = goal({ cell_name: 'Capas Fechadas', metric_unit: 'volumes', target: 20 });
    const a = analyze([row({ id: 'v', metric_unit: 'volumes', covers_quantity: 15, realized_quantity: 15 }), row({ id: 'p', metric_unit: 'pieces', produced: 40 })],
      [covers], { ...opts, validCells: ['Capas Fechadas'] });
    expect(a.units.find((u) => u.key === 'volumes')).toMatchObject({ produced: 15, target: 20, attainment: 75 });
    expect(a.units.find((u) => u.key === 'pieces').produced).toBe(40);
  });
  it('conta a meta do turno uma única vez para muitas leituras e máquinas', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => entry({ id: `${i}`, machine_id: `${i % 20}`, produced: 1, target: 3000 }));
    const a = analyze(rows, [goal()], opts);
    expect(meters(a)).toMatchObject({ produced: 1000, target: 3000 });
    expect(a.goalBuckets).toHaveLength(1);
  });
  it('substitui pela meta da data e ignora metas futuras', () => {
    const a = analyze([entry()], [goal(), goal({ id: 'today', date: day, target: 1000 }), goal({ id: 'future', date: '2026-09-22', target: 99999 })], opts);
    expect(meters(a).target).toBe(1000);
    expect(a.goalBuckets[0].is_inherited).toBe(false);
  });
  it('reconstrói cada vigência no período, sem aplicar a meta mais nova retroativamente', () => {
    const a = analyze([entry({ date: '2026-09-18' }), entry()], [goal({ target: 1000 }), goal({ id: 'new', date: day, target: 2000 })], { ...opts, period: { from: '2026-09-18', to: day } });
    expect(meters(a).target).toBe(3000); // Fri + Mon; no fabricated weekend plan.
    expect(a.goalBuckets.map((b) => b.target)).toEqual([1000, 2000]);
  });
  it('respeita zero explícito e não substitui por capacidade ou meta anterior', () => {
    const a = analyze([entry()], [goal(), goal({ id: 'zero', date: day, target: 0 })], opts);
    expect(meters(a).target).toBe(0);
    expect(meters(a).attainment).toBeNull();
    expect(a.goalBuckets[0].status).toBe('zero');
  });
  it.each([null, -10, 'texto'])('sinaliza meta inválida: %s', (target) => {
    const a = analyze([entry()], [goal({ target })], opts);
    expect(meters(a).target).toBeNull(); expect(meters(a).attainment).toBeNull();
  });
  it('normaliza acentos, espaços, caixa e unidades sem cruzar células numeradas', () => {
    const a = analyze([entry({ cell: 'Furação ', metric_unit: 'pieces' })], [goal({ cell_name: 'FURACAO', metric_unit: 'Peças' }), goal({ id: 'another', cell_name: 'Furação 2', metric_unit: 'pieces', target: 99999 })], opts);
    expect(a.units[0].target).toBe(3000);
  });
  it('mantém unidades, células, turnos e setores independentes', () => {
    const a = analyze([entry({ sector_id: 'LSM' })], [goal({ sector_id: 'LSM' }), goal({ id: 'cs', sector_id: 'CS', target: 6000 }), goal({ id: 'shift2', shift: '2º Turno', target: 1000, sector_id: 'LSM' })], { ...opts, filters: { shift: '1º Turno', sector_id: 'LSM' } });
    expect(meters(a).target).toBe(3000);
  });
  it('não expõe metas de células fora do escopo nem quando a lista autorizada está vazia', () => {
    expect(analyze([entry()], [goal()], { ...opts, validCells: ['Corte'] }).units).toEqual([]);
    expect(analyze([entry()], [goal()], { ...opts, validCells: [] }).units).toEqual([]);
  });
  it('soma metas de turnos diferentes uma vez e aplica o filtro do turno', () => {
    const goals = [goal(), goal({ id: 'shift2', shift: '2º Turno', target: 2000 })];
    expect(meters(analyze([entry()], goals, opts)).target).toBe(5000);
    expect(meters(analyze([entry()], goals, { ...opts, filters: { shift: '1º Turno' } })).target).toBe(3000);
  });
  it('mantém meta de célula sem produção visível sem dizer que houve parada', () => {
    const a = analyze([], [goal()], opts);
    expect(meters(a)).toMatchObject({ target: 3000, count: 0, attainment: null });
    expect(a.insights.some((i) => i.id === 'no-production-plan')).toBe(true);
  });
  it('não calcula atingimento agregado quando uma produção está sem meta compatível', () => {
    const a = analyze([entry(), entry({ cell: 'Embalagem', metric_unit: 'meters' })], [goal()], opts);
    expect(meters(a).attainment).toBeNull();
  });
  it('exclui estornos e não altera os objetos recebidos', () => {
    const source = [entry(), entry({ id: 'reversed', produced: 500, approval_status: 'reversed' })];
    const original = JSON.stringify(source);
    const a = analyze(source, [goal()], opts);
    expect(meters(a).produced).toBe(875); expect(a.excludedCount).toBe(1);
    expect(JSON.stringify(source)).toBe(original);
  });
  it.each(['loading', 'error'])('falha de consulta não vira ausência de meta: %s', (status) => {
    const a = analyze([entry()], [goal()], { ...opts, status });
    expect(meters(a).attainment).toBeNull(); expect(meters(a).target).toBeNull();
    expect(a.insights[0].id).toBe('goal-source-unavailable');
    expect(a.insights.some((i) => i.id === 'target-gap')).toBe(false);
  });
  it('respeita folga e sábado produtivo cadastrados', () => {
    const a = analyze([], [goal()], { ...opts, period: { from: '2026-09-18', to: day }, calendar: [{ date: '2026-09-18', is_workday: false }, { date: '2026-09-19', is_workday: true }] });
    expect(a.goalBuckets.map((b) => b.date)).toEqual(['2026-09-19', day]);
  });
  it('calendário de célula/turno prevalece sobre o global', () => {
    const a = analyze([entry()], [goal()], { ...opts, calendar: [{ date: day, is_workday: false }, { date: day, cell: 'Bordo', shift: '1º Turno', is_workday: true }] });
    expect(meters(a).target).toBe(3000);
  });
  it('preserva produção fora do calendário e pede conferência, sem inventar meta', () => {
    const a = analyze([entry()], [goal()], { ...opts, calendar: [{ date: day, is_workday: false }] });
    expect(meters(a).produced).toBe(875); expect(a.goalBuckets[0].status).toBe('non_workday');
  });
  it('aceita ano bissexto sem multiplicar meta por apontamento', () => {
    const a = analyze([], [goal({ date: '2024-01-01' })], { ...opts, period: { from: '2024-01-01', to: '2024-12-31' } });
    expect(a.goalBuckets).toHaveLength(262); expect(meters(a).target).toBe(786000);
  });
  it('não permite período invertido ou maior que um ano', () => {
    expect(() => analyze([], [], { period: { from: day, to: '2026-01-01' } })).toThrow();
    expect(() => analyze([], [], { period: { from: '2024-01-01', to: '2026-01-01' } })).toThrow();
  });
  it('mostra meta atingida somente para grupos com base comparável', () => {
    const a = analyze([entry({ produced: 3300 })], [goal()], opts);
    expect(meters(a).attainment).toBeCloseTo(110); expect(meters(a).gap).toBe(0);
    expect(a.insights.some((i) => i.id === 'target-met')).toBe(true);
  });
});

 describe('a contagem de peças não pode se transformar em metas físicas', () => {
  it.each([['Bordo', 'meters', 875], ['Corte', 'sheets', 995]])('corrige apenas a apresentação de %s sem alterar a produção', (cell, unit, quantity) => {
    const row = entry({ cell, metric_unit: unit, produced: quantity, pieces_quantity: quantity, edge_meters: 0, sheet_count: 0, entry_mode: 'manual_volume' });
    const a = analyze([row], [goal({ cell_name: cell, metric_unit: unit, target: 150 })], opts);
    expect(a.entries[0]).toMatchObject({ produced: quantity, metric_unit: 'pieces', _reportedUnit: unit });
    expect(a.units.find((u) => u.key === unit).attainment).toBeNull();
    expect(a.insights.some((i) => i.id === 'measurement-unit')).toBe(true);
    expect(row.metric_unit).toBe(unit);
  });
  it('usa medição física explícita quando fornecida pelo protocolo', () => {
    const rows = normalizeDashboardProduction([entry({ source: 'collection_fabric_v3', pieces_quantity: 10, produced: 10, edge_meters: 24.7 })]);
    expect(rows[0]).toMatchObject({ metric_unit: 'meters', produced: 24.7 });
  });
  it('preserva metros decimais na medição física mesmo fora do protocolo de peças', () => {
    const rows = normalizeDashboardProduction([entry({ source: 'manual', produced: 24, edge_meters: 24.7 })]);
    expect(rows[0]).toMatchObject({ metric_unit: 'meters', produced: 24.7, _recordedProduced: 24 });
  });
  it('mantém capacidade separada da meta para OEE nominal', () => {
    const a = analyze([entry()], [goal({ capacity: 5000, target: 3000 })], opts);
    expect(a.goalBuckets[0]).toMatchObject({ target: 3000, capacity: 5000 });
  });
  it('não converte um apontamento manual em metros que já é válido', () => {
    expect(normalizeDashboardProduction([entry()])[0]).toMatchObject({ produced: 875, metric_unit: 'meters' });
  });
  it('normalização é idempotente e conserva a origem da divergência', () => {
    const rows = normalizeDashboardProduction([entry({ entry_mode: 'manual_volume', pieces_quantity: 875 })]);
    expect(normalizeDashboardProduction(rows)).toEqual(rows);
  });
  it('preserva aviso de medição ao filtrar especificamente metros', () => {
    const a = analyze([entry({ entry_mode: 'manual_volume', pieces_quantity: 875 })], [goal()], { ...opts, filters: { metric_unit: 'meters' } });
    expect(a.entries).toEqual([]); expect(meters(a).measurementPending).toBe(875);
    expect(a.insights[0].id).toBe('measurement-unit');
  });
});

 describe('mesma análise no painel e nos relatórios', () => {
  it('PDF/Excel usam o mesmo resumo e mantêm lançamentos sem meta duplicada', () => {
    const rows = [entry(), entry({ id: '2', produced: 125 })];
    const goals = [goal()];
    const expected = analyze(rows, goals, opts);
    const report = createProductionAnalysisReport({ entries: rows, period: opts.period, goalContext: { goals, validCells: opts.validCells } });
    expect(report.metadata.analysis.units).toEqual(expected.units);
    expect(report.metadata.insights).toEqual(expected.insights);
    expect(report.tables.find((t) => t.id === 'production-data').rows.map((r) => r.target)).toEqual([0, 0]);
    expect(report.tables.find((t) => t.id === 'goal-reconciliation').rows).toHaveLength(1);
    expect(report.metadata.monthlyRows[0].target).toBe(3000);
  });
  it('preserva a API sem contexto de metas das outras páginas', () => {
    const report = createProductionAnalysisReport({ entries: [entry({ target: 1000 })], period: opts.period });
    expect(report.metadata.analysis.units[0].target).toBe(1000);
    expect(report.metadata.analysis.goalBuckets).toBeUndefined();
  });
});

describe('conclusões oficiais de CSV em volumes e metas', () => {
  const csv = (patch = {}) => entry({ source: 'official_missing_csv', entry_mode: 'external_completion',
    shift: 'Não informado no arquivo', produced: 100, pieces_quantity: 100, measurement_complete: true, ...patch });
  it('compara a baixa sem turno pelo total do dia da célula, sem atribuí-la a um turno', () => {
    const a = analyze([entry(), csv()], [goal()], opts);
    expect(meters(a)).toMatchObject({ produced: 975, target: 3000, externalProduced: 100, unassignedShiftCount: 0, attainment: 975 / 3000 * 100 });
    expect(a.goalBuckets.find((bucket) => bucket.shift === '1º Turno').produced).toBe(875);
    expect(a.goalBuckets.find((bucket) => bucket.shift === 'Não informado no arquivo')).toMatchObject({ produced: 100, target: null, status: 'day_goal' });
  });
  it('soma as metas de todos os turnos da célula no dia para a baixa sem turno', () => {
    const goals = [goal(), goal({ id: 'goal-2', shift: '2º Turno', target: 2000 })];
    const a = analyze([csv({ produced: 2500 })], goals, opts);
    expect(meters(a)).toMatchObject({ produced: 2500, target: 5000, attainment: 50, gap: 2500 });
  });
  it('não compara a baixa sem turno num dia fora do calendário de trabalho', () => {
    const saturday = '2026-11-14';
    const a = analyze([csv({ date: saturday })], [goal()], { ...opts, period: { from: saturday, to: saturday } });
    expect(meters(a)).toMatchObject({ target: null, attainment: null, unassignedShiftCount: 1 });
  });
  it('peças do Bordo, cuja meta é em metros B1, aparecem na célula e ficam fora do total e do atingimento em peças', () => {
    const embalagem = goal({ id: 'goal-emb', cell_name: 'Embalagem', metric_unit: 'pieces', target: 1000 });
    const a = analyze([csv({ metric_unit: 'meters', edge_meters: 400, produced: 400 }), csv({ id: 'p1', metric_unit: 'pieces', produced: 384, pieces_quantity: 384 }),
      csv({ id: 'p2', cell: 'Embalagem', metric_unit: 'pieces', produced: 411, pieces_quantity: 411 })], [goal(), embalagem], opts);
    const pieces = a.units.find((u) => u.key === 'pieces');
    expect(pieces).toMatchObject({ produced: 411, target: 1000, totalStage: 'Embalagem' });
    expect(a.cells.find((c) => c.cell === 'Bordo' && c.metric_unit === 'pieces')).toMatchObject({ produced: 384 });
    expect(pieces.attainment).toBeCloseTo(41.1, 6);
    expect(meters(a)).toMatchObject({ produced: 400, target: 3000, attainment: 400 / 3000 * 100 });
    expect(a.goalBuckets.find((bucket) => bucket.cell === 'Bordo' && bucket.metric_unit === 'pieces')).toMatchObject({ status: 'other_unit_goal' });
  });
  it('mantém sem base uma célula com produção e nenhuma meta em nenhuma unidade', () => {
    const embalagem = goal({ id: 'goal-emb', cell_name: 'Embalagem', metric_unit: 'pieces', target: 1000 });
    const a = analyze([csv({ cell: 'Embalagem', metric_unit: 'pieces', produced: 411 }), csv({ id: 'f', cell: 'Embalagem 2', metric_unit: 'pieces', produced: 213 })], [embalagem], { ...opts, validCells: undefined });
    expect(a.units.find((u) => u.key === 'pieces')).toMatchObject({ target: 1000, attainment: null });
  });
  it('mantém os filtros por turno sem distribuir CSV entre turnos conhecidos', () => {
    const a = analyze([entry(), csv()], [goal()], { ...opts, filters: { shift: '1º Turno' } });
    expect(meters(a)).toMatchObject({ produced: 875, attainment: 875 / 3000 * 100, externalProduced: 0 });
  });
  it('Bordo: peça sem desenho ou sem B1 conta 0 m e não suspende o percentual', () => {
    const a = analyze([csv({ edge_meters: 75.25, produced: 75.25, pieces_quantity: 100, unmeasured_pieces: 20, measurement_complete: false })], [goal()], opts);
    expect(meters(a)).toMatchObject({ produced: 75.25, measurementPending: 0, attainment: 75.25 / 3000 * 100, scrapRate: null });
    expect(a.goalBuckets.find((bucket) => bucket.count)).toMatchObject({ status: 'day_goal' });
  });
  it('chapas equivalentes sem área conhecida continuam com medição pendente', () => {
    const corte = goal({ id: 'goal-corte', cell_name: 'Corte', metric_unit: 'sheets', target: 150 });
    const a = analyze([csv({ cell: 'Corte', metric_unit: 'sheets', produced: 12.4, sheet_count: 12.4, unmeasured_pieces: 3, measurement_complete: false })], [corte], opts);
    expect(a.units.find((u) => u.key === 'sheets')).toMatchObject({ produced: 12.4, measurementPending: 3, attainment: null });
  });
  it('não vincula diretamente uma meta cujo nome de turno imite o rótulo sem turno do CSV', () => {
    const a = analyze([csv()], [goal({ shift: 'Não informado no arquivo' })], opts);
    expect(a.goalBuckets.find((bucket) => bucket.count)).toMatchObject({ target: null, status: 'day_goal' });
    expect(meters(a).attainment).toBe(100 / 3000 * 100);
  });
  it('exporta a proveniência e mantém refugo e parada do CSV desconhecidos', () => {
    const report = createProductionAnalysisReport({ entries: [csv()], period: opts.period, goalContext: { goals: [goal()], validCells: opts.validCells } });
    const table = report.tables.find((item) => item.id === 'production-data');
    expect(table.columns.some((column) => column.key === 'source_label')).toBe(true);
    expect(table.rows[0]).toMatchObject({ source_label: 'Conclusão por CSV oficial (hora da conciliação)', scrap: null, downtime: null, scrapRate: null });
    expect(report.metadata.source).toContain('official_missing_csv');
    expect(report.metadata.methodology.some((message) => message.includes('não o momento físico'))).toBe(true);
  });
  it('o volume CSV não dilui a taxa de refugo descrita pelos apontamentos', () => {
    const a = analyze([entry({ produced: 90, scrap: 10 }), csv({ produced: 900 })], [goal()], opts);
    expect(a.insights.find((insight) => insight.id === 'scrap').evidence).toContain('10% de refugo');
    expect(meters(a).scrapRate).toBeNull();
  });
});


describe('encerramento administrativo nos indicadores', () => {
  const confirmation = (patch = {}) => entry({ source: 'admin_production_confirmation', source_kind: 'admin_confirmation', entry_mode: 'external_completion',
    shift: 'Não informado na confirmação', produced: 100, pieces_quantity: 100, measurement_complete: true, ...patch });
  it('soma volume e mantém metas e qualidade desconhecidas mesmo com meta de turno homônimo', () => {
    const a = analyze([entry({ produced: 90, scrap: 10 }), confirmation({ produced: 900 })], [goal({ shift: 'Não informado na confirmação' })], opts);
    // A coleta do 1º turno não tem meta; o encerramento usa a meta do dia da célula.
    expect(meters(a)).toMatchObject({ produced: 990, externalProduced: 900, externalCount: 1, unassignedShiftCount: 0, attainment: null, scrapRate: null });
    expect(a.goalBuckets.find(b => b.shift === 'Não informado na confirmação' && b.count)).toMatchObject({ target: null });
    expect(a.insights.find(insight => insight.id === 'scrap').evidence).toContain('10% de refugo');
  });
  it('não distribui o encerramento administrativo por turnos de coleta', () => {
    const a = analyze([entry(), confirmation()], [goal()], { ...opts, filters: { shift: '1º Turno' } });
    expect(meters(a)).toMatchObject({ produced: 875, externalProduced: 0 });
  });
  it('exporta a origem administrativa distinta do CSV e da coleta', () => {
    const report = createProductionAnalysisReport({ entries: [confirmation()], period: opts.period, goalContext: { goals: [goal()], validCells: opts.validCells } });
    const rows = report.tables.find(table => table.id === 'production-data').rows;
    expect(rows[0]).toMatchObject({ source_label: 'Encerramento administrativo (hora da confirmação)', scrap: null, downtime: null, scrapRate: null });
    expect(report.metadata.source).toContain('admin_production_confirmation');
    expect(report.metadata.source).not.toContain('official_missing_csv');
  });
});
