import {
  CATEGORY_LABELS, KIND_LABELS, STATE_LABELS, CONSULTATION_CATEGORIES,
  filterConsultationRows, formatConsultationMeasure,
} from '@/lib/orderConsultationModel.mjs';
import { drawBrandedPdfHeader, drawBrandedPdfFooter, REPORT_BRAND } from '@/lib/reportBranding';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { assertReportRowLimit } from '@/lib/reports/reportDataUtils';

const POPULATIONS = { original: 'Peças originais', replacement: 'Reposições' };
const CATEGORIES = { all: 'Todas', special: 'Especiais', ...Object.fromEntries(CONSULTATION_CATEGORIES) };
const STATUSES = { all: 'Todas', pending: 'Não concluídas', completed: 'Concluídas', blocked: 'Bloqueadas', review: 'Dados a revisar' };
const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const number = value => Number(value || 0).toLocaleString('pt-BR');

// Copy the selected snapshot into report values before any async font/logo work.
export function buildOrderConsultationReport({ snapshot, sector, filters = {}, generatedAt = new Date() }) {
  if (!snapshot?.found || !Array.isArray(snapshot.rows) || !KIND_LABELS[snapshot.target?.kind] ||
      !sector?.id || snapshot.sector_id !== sector.id) {
    throw new Error('Atualize a consulta no setor atual antes de gerar o PDF.');
  }
  const { category = 'all', status = 'all', population = 'original' } = filters;
  if (!Object.hasOwn(CATEGORIES, category) || !Object.hasOwn(STATUSES, status) || !Object.hasOwn(POPULATIONS, population)) {
    throw new Error('Filtros inválidos. Atualize a consulta antes de gerar o PDF.');
  }
  const selected = filterConsultationRows(snapshot, { category, status, population });
  assertReportRowLimit({ tables: [{ rows: selected }] }, 'pdf');
  const rows = selected.map(piece => ({
    order: text(piece.order_number) || 'Não informado',
    traceability: text(piece.traceability_code) || 'Sem código',
    name: text(piece.piece_name || piece.description) || 'Sem descrição',
    environment: text(piece.environment) || 'Ambiente não informado',
    measures: `${formatConsultationMeasure(piece.length)} × ${formatConsultationMeasure(piece.width)} × ${formatConsultationMeasure(piece.thickness)} mm`,
    quantity: piece.quantity == null ? 'Não informada' : text(piece.quantity),
    highlights: [
      ...piece.classification.categories.map(tag => CATEGORY_LABELS[tag] || tag),
      piece.classification.packaging?.label,
      piece.needs_review && 'A revisar', piece.is_rework && 'Retrabalho',
    ].filter(Boolean).map(text).join('\n') || 'Sem destaque especial',
    state: STATE_LABELS[piece.progress.state] || 'Roteiro a revisar',
  }));
  return {
    generatedAt: new Date(generatedAt), asOf: new Date(snapshot.as_of),
    target: `${KIND_LABELS[snapshot.target.kind]} ${text(snapshot.target.code)}`,
    description: text(snapshot.target.description), sector: text(sector.name) || 'Setor selecionado',
    filters: { composition: POPULATIONS[population], category: CATEGORIES[category], status: STATUSES[status] },
    quantity: selected.reduce((total, piece) => total + piece.counted_quantity, 0),
    invalidQuantities: selected.filter(piece => !(Number(piece.quantity) > 0)).length,
    archived: snapshot.target.archived === true, rows,
    filename: `consulta-${snapshot.target.kind}-${text(snapshot.target.code).replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'resultado'}-${population}-${category}-${status}.pdf`,
  };
}

export async function createOrderConsultationPdf(report, { logoDataUrl } = {}) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `Consulta de Lotes e Pedidos - ${report.target}`, subject: 'Relação completa de peças com os filtros da consulta', author: 'Leo Flow' });
  const margin = 14, pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
  const bottom = pageH - 19, width = pageW - margin * 2;
  let y = await drawBrandedPdfHeader(doc, {
    title: 'Consulta de Lotes e Pedidos', subtitle: report.target, generatedAt: report.generatedAt, logoDataUrl,
    summary: [{ label: 'Peças no filtro', value: number(report.quantity) }, { label: 'Registros no filtro', value: number(report.rows.length) }],
  });
  const addPage = () => {
    doc.addPage(); y = 18;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...REPORT_BRAND.primary);
    doc.text('Leo Flow | Consulta de Lotes e Pedidos', margin, y); y += 7;
  };
  const paragraph = value => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...REPORT_BRAND.muted);
    for (const line of doc.splitTextToSize(value, width)) {
      if (y + 4 > bottom) { addPage(); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...REPORT_BRAND.muted); }
      doc.text(line, margin, y); y += 4;
    }
    y += 2;
  };
  paragraph(`Setor: ${report.sector} | Composição: ${report.filters.composition} | Categoria: ${report.filters.category} | Situação: ${report.filters.status}`);
  if (report.description) paragraph(`Descrição: ${report.description}`);
  paragraph(`Dados consultados em: ${Number.isNaN(report.asOf.getTime()) ? 'Data não informada' : report.asOf.toLocaleString('pt-BR')}. Todos os registros do filtro estão incluídos, independentemente da página exibida na tela.`);
  if (report.archived) paragraph('Lote com detalhes arquivados: somente peças ativas disponíveis; não representa o total histórico arquivado.');
  if (report.invalidQuantities) paragraph(`Atenção: ${number(report.invalidQuantities)} registro(s) sem quantidade válida no filtro. Essas quantidades não integram o total de peças.`);
  paragraph('Conclusão produtiva considera o roteiro anterior à embalagem/expedição, módulos fora da operação. Não significa pedido entregue. Categorias podem se sobrepor; cada registro é contado uma única vez.');

  const columns = [
    { label: 'Pedido / Rastreabilidade', width: 44 }, { label: 'Peça / Ambiente', width: 87 },
    { label: 'Medidas / Quantidade', width: 45 }, { label: 'Destaques', width: 60 }, { label: 'Situação', width: width - 236 },
  ];
  const tableHeader = () => {
    if (y + 16 > bottom) addPage();
    doc.setFillColor(...REPORT_BRAND.primary); doc.rect(margin, y, width, 9, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(255, 255, 255);
    let x = margin;
    for (const column of columns) { doc.text(column.label, x + 2, y + 5.5); x += column.width; }
    y += 9;
  };
  tableHeader();
  if (!report.rows.length) paragraph('Nenhuma peça ativa neste filtro.');
  // Variable-height cells; split unusually long rows across pages without dropping text.
  for (const [index, row] of report.rows.entries()) {
    if (index > 0 && index % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    const cells = [
      [{ value: `Pedido ${row.order}`, bold: true, size: 11, color: REPORT_BRAND.primary }, { value: 'Rastreabilidade', size: 7 }, { value: row.traceability, bold: true, size: 8.5 }],
      [{ value: row.name, bold: true }, { value: row.environment }],
      [{ value: row.measures }, { value: `Qtd.: ${row.quantity}` }],
      [{ value: row.highlights }], [{ value: row.state }],
    ].map((blocks, i) => blocks.flatMap(block => {
      doc.setFont('helvetica', block.bold ? 'bold' : 'normal'); doc.setFontSize(block.size || 8);
      return doc.splitTextToSize(block.value, columns[i].width - 4).map(value => ({ ...block, value }));
    }));
    const lineHeight = 4.3;
    let offset = 0;
    const lineCount = Math.max(...cells.map(cell => cell.length));
    const completeHeight = lineCount * lineHeight + 5;
    if (y + completeHeight > bottom && completeHeight <= bottom - 34) { addPage(); tableHeader(); }
    while (offset < lineCount) {
      const capacity = Math.floor((bottom - y - 5) / lineHeight);
      if (capacity < 1) { addPage(); tableHeader(); continue; }
      const count = Math.min(capacity, lineCount - offset), height = count * lineHeight + 5;
      doc.setFillColor(...(index % 2 ? [248, 250, 252] : [255, 255, 255]));
      doc.rect(margin, y, width, height, 'F');
      let x = margin;
      cells.forEach((cell, i) => {
        cell.slice(offset, offset + count).forEach((line, n) => {
          doc.setFont('helvetica', line.bold ? 'bold' : 'normal'); doc.setFontSize(line.size || 8);
          doc.setTextColor(...(line.color || REPORT_BRAND.ink));
          doc.text(line.value, x + 2, y + 5 + n * lineHeight);
        });
        x += columns[i].width;
      });
      doc.setDrawColor(...REPORT_BRAND.border); doc.line(margin, y + height, pageW - margin, y + height);
      y += height; offset += count;
      if (offset < lineCount) { addPage(); tableHeader(); }
    }
  }
  drawBrandedPdfFooter(doc);
  return doc;
}

export async function exportOrderConsultationPdf(input, { print = false } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const context = getWorkspaceContext();
  if (context && (context.id !== input.sector?.id || context.generation !== input.sector?.generation)) throw workspaceError();
  const report = buildOrderConsultationReport(input);
  // Reserve the viewer synchronously while the click still authorizes a popup.
  const viewer = print && typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null;
  try {
    if (viewer) {
      viewer.opener = null;
      viewer.document.title = 'Preparando relatório PDF';
      viewer.document.body.textContent = 'Preparando relatório PDF com os filtros selecionados…';
    }
    const doc = await createOrderConsultationPdf(report);
    assertWorkspace();
    if (viewer && !viewer.closed) {
      doc.autoPrint();
      const url = URL.createObjectURL(doc.output('blob'));
      try { viewer.location.replace(url); }
      catch (error) { URL.revokeObjectURL(url); throw error; }
      const cleanup = setTimeout(() => URL.revokeObjectURL(url), 60_000);
      cleanup?.unref?.();
      return { filename: report.filename, records: report.rows.length, printed: true };
    }
    doc.save(report.filename);
    return { filename: report.filename, records: report.rows.length, printed: false };
  } catch (error) {
    if (viewer && !viewer.closed) viewer.close();
    throw error;
  }
}
