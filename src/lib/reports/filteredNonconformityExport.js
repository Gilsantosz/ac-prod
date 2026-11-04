import { getNonconformities, NC_DISPOSITION_LABELS, NC_STATUS_LABELS } from '@/lib/qualityService';
import { createReportDefinition } from './reportDefinition';
import { createNonconformitiesTable } from './qualityReportDefinition';
import { buildReportFilename, REPORT_ROW_LIMITS } from './reportDataUtils';
import { downloadBlob } from '@/lib/reportBranding';

const changed = () => new Error('A lista de NCs mudou durante a consulta. Atualize a lista e exporte novamente.');
const severityLabel = { low: 'Baixa', medium: 'Média', high: 'Alta', critical: 'Crítica' };
const mime = { csv: 'text/csv;charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };

export async function prepareFilteredNcExport({ filters, period, expectedCount, visibleRows, visibleOffset, generatedBy, assertCurrent }, format) {
  assertCurrent();
  const limit = REPORT_ROW_LIMITS[format];
  if (!limit || !Number.isInteger(expectedCount) || expectedCount < 1) throw new Error('Sem dados disponíveis para exportar.');
  if (expectedCount > limit) throw new Error(`O recorte possui ${expectedCount.toLocaleString('pt-BR')} NCs. Este formato comporta até ${limit.toLocaleString('pt-BR')}; reduza os filtros ou escolha outro formato.`);
  const rows = [], ids = new Set();
  while (rows.length < expectedCount) {
    assertCurrent();
    const result = await getNonconformities({ ...filters, limit: Math.min(500, expectedCount - rows.length), offset: rows.length, includeActions: false });
    assertCurrent();
    if (result.count !== expectedCount || !result.nonconformities?.length || rows.length + result.nonconformities.length > expectedCount) throw changed();
    for (const nc of result.nonconformities) {
      if (!nc.id || ids.has(nc.id)) throw changed();
      ids.add(nc.id);
      rows.push(nc);
    }
  }
  if (visibleRows.some((row, i) => rows[visibleOffset + i]?.id !== row.id || (row.updated_at && rows[visibleOffset + i]?.updated_at !== row.updated_at))) throw changed();
  const report = createReportDefinition({
    id:'lista-nao-conformidades', title:'Não conformidades — lista filtrada',
    subtitle:'Registros de todas as páginas do recorte selecionado', generatedBy, period,
    filters: {
      Busca: filters.search || 'Todas', Situação: NC_STATUS_LABELS[filters.status]?.label || 'Todas',
      Disposição: NC_DISPOSITION_LABELS[filters.disposition]?.label || 'Todas',
      Severidade: severityLabel[filters.severity] || 'Todas', Posto: filters.cellName || 'Todos',
    },
    summary:[{key:'count',label:'Não conformidades',value:rows.length,format:'integer'}],
    tables:[createNonconformitiesTable(rows)],
  });
  return { report, assertCurrent };
}

export async function downloadFilteredNcExport({ report, assertCurrent }, format) {
  assertCurrent();
  let result;
  if (format === 'csv') {
    const { createReportCsv } = await import('./reportCsvRenderer');
    assertCurrent(); result = createReportCsv(report);
  } else if (format === 'xlsx') {
    const { createReportXlsxBuffer } = await import('./reportExcelRenderer');
    assertCurrent(); result = await createReportXlsxBuffer(report);
  } else if (format === 'pdf') {
    const { createReportPdfBuffer } = await import('./reportPdfRenderer');
    assertCurrent(); result = await createReportPdfBuffer(report);
  } else throw new Error('Formato não disponível.');
  assertCurrent();
  const filename = buildReportFilename(report, format);
  downloadBlob(new Blob([result], { type: mime[format] }), filename);
  return { filename };
}
