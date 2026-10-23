import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { buildOperationalAnalysis } from '@/lib/operationalAnalysis';
import { buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';
import { summaryFromGoalProgress, goalProgressRanking } from '@/lib/goalProgress';
import { computeOEE } from '@/lib/oeeMetrics';
import { createProductionAnalysisReport } from './productionAnalysisReport';
import { createOeeReportDefinition } from './oeeReportDefinition';
import { createReportXlsxBuffer } from './reportExcelRenderer';
import { createReportCsv } from './reportCsvRenderer';

const date = '2026-10-21';
const period = { from: date, to: date };
const scan = { date, cell: 'Embalagem', shift: '1º Turno', metric_unit: 'pieces', produced: 80,
  target: 100, scrap: 10, downtime: 30, source: 'collection_fabric_v3', pieces_quantity: 80 };
const manual = { ...scan, id: 'manual', produced: 120, pieces_quantity: 120, scrap: 0, downtime: 0,
  source: 'manual_daily_report', is_manual: true, entry_mode: 'manual' };
const goals = [{ id: 'goal', date, cell_name: 'Embalagem', shift: '1º Turno', metric_unit: 'pieces', target: 200, capacity: 400 }];
const snapshot = (entries, extra = {}) => ({ entries, period, filters: { origin: 'all' }, generatedAt: '2026-10-23T12:00:00Z', ...extra });

describe('cobertura dos fatos de produção por origem', () => {
  it('preserva o volume misto e suspende refugo e paradas totais sem apagar os fatos da coleta', () => {
    const rows = [scan, manual];
    const before = JSON.stringify(rows);
    const analysis = buildOperationalAnalysis(rows);
    expect(analysis.units[0]).toMatchObject({ produced: 200, target: 200, attainment: 100, scrap: null, downtime: null, scrapRate: null });
    expect(analysis.downtime).toBeNull();
    expect(analysis.entries[0]).toMatchObject({ scrap: 10, downtime: 30 });
    expect(analysis.entries[1]).toMatchObject({ scrap: null, downtime: null });
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('propaga a cobertura aos turnos, células, mês, resumo diário e bônus sem alterar a meta vigente', () => {
    const analysis = buildDashboardGoalAnalysis([scan, manual], goals, { period });
    expect(analysis.goalBuckets[0]).toMatchObject({ produced: 200, target: 200, scrap: null, downtime: null });
    expect(analysis.units[0]).toMatchObject({ produced: 200, target: 200, attainment: 100, scrapRate: null });
    expect(summaryFromGoalProgress(analysis).total).toMatchObject({ realized: 200, target: 200, efficiencyTarget: 100, scrap: null, good: null, downtime: null, scrapRate: null });
    expect(goalProgressRanking(analysis)[0]).toMatchObject({ points: 100, qualityAvailable: false });
    const report = createProductionAnalysisReport(snapshot([scan, manual], { goalContext: { goals, calendar: [] } }));
    for (const id of ['production-by-cell', 'production-by-month']) {
      expect(report.tables.find(table => table.id === id).rows[0]).toMatchObject({ produced: 200, target: 200, attainment: 1, scrap: null, scrapRate: null, downtime: null });
    }
  });

  it('mantém indicadores físicos de um grupo independente e não calcula a taxa do conjunto incompleto', () => {
    const analysis = buildOperationalAnalysis([scan, { ...manual, cell: 'Marcenaria' }]);
    expect(analysis.cells.find(row => row.cell === scan.cell)).toMatchObject({ scrap: 10, downtime: 30, scrapRate: 10 / 90 * 100 });
    expect(analysis.cells.find(row => row.cell === 'Marcenaria').scrapRate).toBeNull();
    expect(analysis.units[0].produced).toBe(200);
    expect(analysis.units[0].scrapRate).toBeNull();
  });

  it('não apresenta zero na comparação anterior incompleta nem no detalhe manual', () => {
    const report = createProductionAnalysisReport(snapshot([scan], { comparisonPeriod: { from: '2026-10-20', to: '2026-10-20' }, comparisonEntries: [manual] }));
    expect(report.summary.find(row => row.key === 'downtime')).toMatchObject({ value: 30, previous: null });
    expect(report.summary.find(row => row.key === 'scrapRate-pieces').previous).toBeNull();
    const mixed = createProductionAnalysisReport(snapshot([scan, manual]));
    expect(mixed.tables[0].rows[1]).toMatchObject({ source_label: 'Relatórios manuais', scrapRate: null, scrap: null, downtime: null });
    expect(mixed.summary.find(row => row.key === 'downtime').value).toBeNull();
    expect(mixed.summary.find(row => row.key === 'attainment-pieces').value).toBe(1);
  });

  it('não transforma campos vazios em refugo zero na planilha e mantém fórmulas físicas e a fonte no CSV', async () => {
    const report = createProductionAnalysisReport(snapshot([scan, manual]));
    const buffer = await createReportXlsxBuffer(report, { includeCharts: false, includeLogo: false });
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet('DADOS');
    const headers = sheet.getRow(1).values;
    const value = (row, label) => sheet.getCell(row, headers.indexOf(label)).value;
    expect(value(2, 'Taxa de refugo').formula).toContain('IF(');
    expect(value(3, 'Taxa de refugo')).toBeNull();
    expect(value(3, 'Refugo')).toBeNull();
    expect(value(3, 'Parada (min)')).toBeNull();
    expect(value(3, 'Atingimento')).toMatchObject({ result: 1.2 });
    expect(value(3, 'Origem')).toBe('Relatórios manuais');
    expect(createReportCsv(report)).toContain('Relatórios manuais');
  });

  it('OEE e exportação conservam valores desconhecidos e identificam a origem do recorte', () => {
    const overall = computeOEE([scan, manual], () => ({ name: 'Embalagem', shift_hours: { shift1: 8 } }), { goals, calendar: [], period });
    expect(overall).toMatchObject({ produced: 200, target: 400, oee: null, quality: null, scrap: null, downtimeMin: null });
    const report = createOeeReportDefinition({ overall, byCell: [{ cell: 'Embalagem', ...overall }], filters: { date, origin: 'manual_reports' } });
    expect(report.filters.Origem).toBe('Relatórios manuais');
    expect(report.summary.find(row => row.key === 'downtime').value).toBeNull();
    expect(report.tables[0].rows[0]).toMatchObject({ scrap: null, downtimeMin: null, quality: null });
    expect(createReportCsv(report)).toContain('Relatórios manuais');
  });
});
