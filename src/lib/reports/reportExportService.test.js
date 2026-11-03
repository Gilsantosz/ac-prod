import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  csvImportEntered: false,
  excelImportEntered: false,
  releaseCsvImport: null,
  releaseExcelImport: null,
  csvExport: vi.fn(),
  excelExport: vi.fn(),
  download: vi.fn(),
  pdf: null,
}));

vi.mock('@/lib/reports/reportCsvRenderer', async () => {
  state.csvImportEntered = true;
  await new Promise(resolve => { state.releaseCsvImport = resolve; });
  return { exportReportCsv: state.csvExport };
});
vi.mock('@/lib/reports/reportExcelRenderer', async () => {
  state.excelImportEntered = true;
  await new Promise(resolve => { state.releaseExcelImport = resolve; });
  return { exportReportExcel: state.excelExport };
});
vi.mock('@/lib/reportBranding', () => ({
  downloadBlob: state.download,
  drawBrandedPdfFooter: vi.fn(),
  drawBrandedPdfHeader: vi.fn(async () => 15),
  loadLeoLogoDataUrl: vi.fn(async () => ''),
  REPORT_BRAND: { primary: [0, 82, 45], ink: [15, 23, 42] },
}));
vi.mock('jspdf', () => ({ jsPDF: function () { return state.pdf; } }));

import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { buildReportHtml, exportOperationalReport, toOperationalReportDefinition } from './reportExportService';

const firstSector = { id: '11111111-1111-4111-8111-111111111111', active: true, cells: [] };
const nextSector = { id: '22222222-2222-4222-8222-222222222222', active: true, cells: [] };
const makeReport = (count = 2) => ({
  title: 'Produção e eficiência', reportType: 'production-efficiency',
  generatedAt: '2026-11-02T12:00:00.000Z', generatedBy: 'Pessoa de teste', traceId: 'RPO-TEST',
  filters: { startDate: '2026-10-01', endDate: '2026-10-31' },
  analysis: { kpis: { produced: count * 10, target: count * 20, efficiency: 50, scrap: 2, scrapRate: 1, downtime: 5 }, recommendations: ['Conferir os registros do período.'] },
  context: {
    occurrences: [],
    entries: Array.from({ length: count }, (_, index) => ({
      date: '2026-10-31', shift: 'T1', cell: 'Corte', hour: '10:00',
      lot_code: `LOT-${index + 1}`, order_number: `PED-${index + 1}`,
      customer_name: 'Cliente', produced: 10, target: 20, scrap: 1,
    })),
  },
});

beforeEach(() => {
  sectorRuntime.reset();
  sectorRuntime.enable();
  sectorRuntime.activate(firstSector);
  state.pdf = {
    internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
    setFontSize: vi.fn(), setFont: vi.fn(), setFillColor: vi.fn(), setTextColor: vi.fn(),
    text: vi.fn(), rect: vi.fn(), addPage: vi.fn(), save: vi.fn(),
    splitTextToSize: value => String(value).split('\n'),
  };
});
afterEach(() => sectorRuntime.reset());

describe('exportação do relatório operacional', () => {
  it.each([
    ['csv', 'csvImportEntered', 'releaseCsvImport', 'csvExport'],
    ['xlsx', 'excelImportEntered', 'releaseExcelImport', 'excelExport'],
  ])('descarta %s quando o setor muda durante o carregamento do formato', async (format, entered, release, exporter) => {
    const result = exportOperationalReport(makeReport(), format);
    const rejection = expect(result).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    await vi.waitFor(() => expect(state[entered]).toBe(true));
    sectorRuntime.activate(nextSector);
    state[release]();
    await rejection;
    expect(state[exporter]).not.toHaveBeenCalled();
    expect(state.download).not.toHaveBeenCalled();
  });

  it('conserva a última linha e os campos de rastreabilidade além de 250 registros', async () => {
    const report = makeReport(601);
    report.context.entries[600].customer_trade_name = '=SUM(A1:A2)';
    report.context.entries[600].product_name = 'Peça; "especial"\nsegunda linha';
    const definition = toOperationalReportDefinition(report);
    expect(definition.tables[0].rows).toHaveLength(601);
    expect(definition.tables[0].rows[600]).toMatchObject({ lot_code: 'LOT-601', approved_quantity: 9, rejected_quantity: 1, pending_quantity: 10 });
    expect(definition.summary.find(item => item.key === 'efficiency').value).toBe(0.5);
    const { createReportCsv } = await vi.importActual('@/lib/reports/reportCsvRenderer');
    const csv = createReportCsv(definition);
    expect(csv).toContain('LOT-601');
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain('"Peça; ""especial""\nsegunda linha"');
  });

  it('inclui linhas além de 1000 no PDF e divide textos longos entre páginas', async () => {
    const report = makeReport(1201);
    report.context.entries[1200].product_name = Array.from({ length: 100 }, (_, index) => `Trecho ${index + 1}`).join('\n');
    await exportOperationalReport(report, 'pdf');
    const printed = state.pdf.text.mock.calls.flatMap(([value]) => Array.isArray(value) ? value : [value]);
    expect(printed).toContain('LOT-1201');
    expect(printed).toContain('Trecho 100');
    expect(state.pdf.addPage).toHaveBeenCalled();
    expect(state.pdf.save).toHaveBeenCalledOnce();
  });

  it('recusa PDF acima do limite em vez de baixar dados cortados', async () => {
    await expect(exportOperationalReport(makeReport(5001), 'pdf')).rejects.toMatchObject({ code: 'REPORT_ROW_LIMIT_EXCEEDED' });
    expect(state.pdf.save).not.toHaveBeenCalled();
  });

  it('mantém todas as linhas no HTML e escapa conteúdo textual', () => {
    const report = makeReport(601);
    report.context.entries[600].customer_trade_name = '<script>alert("teste")</script>';
    const html = buildReportHtml(report);
    expect(html).toContain('LOT-601');
    expect(html).toContain('&lt;script&gt;alert(&quot;teste&quot;)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });
});
