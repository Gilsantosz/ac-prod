import { describe, expect, it } from 'vitest';
import { newDailyReport, toggleProductionLot } from './manualDailyReport';
import { createManualDailyReportExport } from './manualDailyReportExport';
import { createReportWorkbook } from './reports/reportExcelRenderer';
import { createReportPdf } from './reports/reportPdfRenderer';

const LONG = 'Consulta marcada com antecedência, avisada ao responsável do turno, com comprovante entregue na portaria e conferido no dia seguinte pela supervisão da célula FIM-DA-JUSTIFICATIVA';
const report = () => {
  const source = newDailyReport('2026-12-29', [{ id: 'corte', name: 'Corte' }, { id: 'emb', name: 'Embalagem' }]);
  source.supervisors['1º Turno'] = 'Responsável A';
  source.rows.find(row => row.key === 'emb').values['1º Turno'] = '100';
  source.absences = [
    { id: 'a', name: 'Pessoa A', type: 'falta', cell_name: 'Corte', shift: '1º Turno', reason: 'Sem aviso' },
    { id: 'b', name: 'Pessoa B', type: 'parcial', hours: '2', cell_name: 'Embalagem', shift: '1º Turno', reason: LONG },
  ];
  return source;
};
const lot = { batch_id: 'b1', code: 'QA1', cells: [], planned: 10, completed: 4, percent: 40, status: 'in_progress' };
const stages = { b1: [{ stage_code: 'cut', required_pieces: 10, effective_completed_pieces: 4, replacement_pending_pieces: 0 }] };
const sheetText = sheet => { const found = []; sheet.eachRow(row => row.eachCell(cell => found.push(String(cell.value ?? '')))); return found.join('\n'); };
const pdfText = doc => doc.internal.pages.flat().join('\n');

describe('arquivos exportados do relatório manual', () => {
  it('leva as ausências e a identificação para o Excel, não só a produção', async () => {
    const workbook = await createReportWorkbook(createManualDailyReportExport(report(), { sectorName: 'CS', generatedBy: 'Teste' }), { includeCharts: false });
    const text = sheetText(workbook.getWorksheet('ANÁLISE'));
    for (const piece of ['Absenteísmo', 'Pessoa A', 'Pessoa B', LONG, 'Responsável A']) expect(text).toContain(piece);
    expect(sheetText(workbook.getWorksheet('DADOS'))).toContain('Peças embaladas');
  });
  it('leva as ausências para o PDF, com a justificativa inteira e o título sem emoji', async () => {
    const doc = await createReportPdf(createManualDailyReportExport(report(), { sectorName: 'CS', generatedBy: 'Teste' }), { includeCharts: false, logoDataUrl: null });
    const text = pdfText(doc);
    for (const piece of ['Pessoa A', 'Pessoa B', 'FIM-DA-JUSTIFICATIVA', 'Peças embaladas'.slice(-9)]) expect(text).toContain(piece);
    expect(text.indexOf('embaladas')).toBeLessThan(text.indexOf('Pessoa A'));
    expect(text).toMatch(/\(Absente/);
  });
  it('não cria seção vazia quando não há ausência', async () => {
    const source = report(); source.absences = [];
    const definition = createManualDailyReportExport(source, { sectorName: 'CS', generatedBy: 'Teste' });
    expect(definition.tables.map(table => table.id)).toEqual(['production', 'identification']);
    source.supervisors['1º Turno'] = '';
    const workbook = await createReportWorkbook(createManualDailyReportExport(source, { sectorName: 'CS', generatedBy: 'Teste' }), { includeCharts: false });
    expect(workbook.getWorksheet('ANÁLISE')).toBeUndefined();
  });
  it('leva o detalhe por etapa produtiva para os arquivos do relatório do lote', async () => {
    const source = { ...toggleProductionLot(report(), lot, true), lotStages: true };
    const definition = createManualDailyReportExport(source, { sectorName: 'CS', generatedBy: 'Teste', messageMode: 'lots', lots: [lot], stages });
    expect(definition.tables.map(table => [table.id, Boolean(table.primary)])).toEqual([['production_lots', true], ['lot_stages', false]]);
    const workbook = await createReportWorkbook(definition, { includeCharts: false });
    expect(sheetText(workbook.getWorksheet('ANÁLISE'))).toContain('Etapas produtivas');
    expect(pdfText(await createReportPdf(definition, { includeCharts: false, logoDataUrl: null }))).toContain('Etapas produtivas');
  });
});
