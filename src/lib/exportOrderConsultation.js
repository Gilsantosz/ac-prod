import { attachPcpOrderLoadCodes } from './pcpOrderLoadService';
import { pieceMachining } from './pieceMachining.mjs';
import {
  CATEGORY_LABELS, KIND_LABELS, STATE_LABELS, CONSULTATION_CATEGORIES,
  filterConsultationRows,
} from '@/lib/orderConsultationModel.mjs';
import { drawBrandedPdfHeader, drawBrandedPdfFooter, REPORT_BRAND } from '@/lib/reportBranding';
import { code128PrintGeometry, drawCode128Pdf } from '@/lib/barcodeGenerator';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { assertReportRowLimit } from '@/lib/reports/reportDataUtils';
import { formatConsultationMeasures } from './consultationMeasures.mjs';
import { pieceProjectSpecification } from './pieceProjectSpecification.mjs';
import { documentedReferenceDimensions } from './documentedLabelReference.mjs';
import { createConsultationReportDrawingLoader, drawConsultationReportDrawing } from './consultationReportDrawings';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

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
  const { category = 'all', status = 'all', population = 'original', measureSearch = '', descriptionSearch = '' } = filters;
  if (!Object.hasOwn(CATEGORIES, category) || !Object.hasOwn(STATUSES, status) || !Object.hasOwn(POPULATIONS, population)) {
    throw new Error('Filtros inválidos. Atualize a consulta antes de gerar o PDF.');
  }
  const selected = filterConsultationRows(snapshot, { category, status, population, measureSearch, descriptionSearch });
  assertReportRowLimit({ tables: [{ rows: selected }] }, 'pdf');
  const rows = selected.map(piece => ({
    drawingIdentity: !piece.is_documented_missing || piece.physical_identity_available ? {
      id: piece.id, pcp_import_batch_id: piece.pcp_import_batch_id, traceability_code: piece.traceability_code,
    } : null,
    drawingMeasures: piece.is_documented_missing && !piece.physical_identity_available
      ? documentedReferenceDimensions(piece) : (({ length, width, thickness }) => ({ length, width, thickness }))(pieceProjectSpecification(piece)),
    order: text(piece.order_number) || 'Não informado',
    load: text(piece.pcp_order_load_code),
    documented: piece.is_documented_missing === true,
    sourceFile: text(piece.source_file_name), sourceRow: piece.source_row, sourceItem: text(piece.source_item_code),
    customer: text(piece.source_customer || piece.customer_name), lot: text(piece.source_lot_code || piece.general_lot_code),
    traceability: text(physicalTraceabilityCode(piece)) || 'Sem código',
    machining: piece.is_documented_missing && !piece.physical_identity_available ? '' : pieceMachining(piece).machiningCode,
    machiningA: piece.is_documented_missing && !piece.physical_identity_available ? '' : pieceMachining(piece).machiningSideA,
    machiningB: piece.is_documented_missing && !piece.physical_identity_available ? '' : pieceMachining(piece).machiningSideB,
    physicalBarcode: (!piece.is_documented_missing || piece.physical_identity_available === true) && Boolean(piece.traceability_code) && !/^(MARCENARIA-|PCP-SEM-ETIQUETA-)/.test(piece.traceability_code),
    name: text(piece.piece_name || piece.description) || 'Sem descrição',
    environment: text(piece.environment) || 'Ambiente não informado',
    ...pieceMaterialAppearance(piece),
    measures: formatConsultationMeasures(piece),
    quantity: piece.quantity == null ? 'Não informada' : text(piece.quantity),
    highlights: [
      ...piece.classification.categories.map(tag => CATEGORY_LABELS[tag] || tag),
      piece.classification.packaging?.label,
      piece.needs_review && 'A revisar', piece.is_rework && 'Retrabalho',
    ].filter(Boolean).map(text).join('\n') || 'Sem destaque especial',
    state: piece.is_documented_missing ? 'Faltante informado no CSV' : STATE_LABELS[piece.progress.state] || 'Roteiro a revisar',
  }));
  return {
    generatedAt: new Date(generatedAt), asOf: new Date(snapshot.as_of),
    target: `${KIND_LABELS[snapshot.target.kind]} ${text(snapshot.target.code)}`,
    description: text(snapshot.target.description), sector: text(sector.name) || 'Setor selecionado',
    filters: { composition: POPULATIONS[population], category: CATEGORIES[category], status: STATUSES[status], measures: text(measureSearch) || 'Todas', description: text(descriptionSearch) || 'Todas' },
    quantity: selected.reduce((total, piece) => total + piece.counted_quantity, 0),
    invalidQuantities: selected.filter(piece => !(Number(piece.quantity) > 0)).length,
    archived: snapshot.target.archived === true, rows,
    filename: `consulta-${snapshot.target.kind}-${text(snapshot.target.code).replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'resultado'}-${population}-${category}-${status}.pdf`,
  };
}

export async function createOrderConsultationPdf(report, { logoDataUrl, loadDrawing = async () => null } = {}) {
  for (const row of report.rows) {
    for (const code of [row.machiningA, row.machiningB, row.machining, row.physicalBarcode && row.traceability].filter(Boolean)) {
      if (code128PrintGeometry(code).width > 174) throw new Error(`O código ${code.slice(0, 40)} é longo demais para barras legíveis em A4. Confira o cadastro.`);
    }
  }
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  doc.viewerPreferences({ PrintScaling: 'None' });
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
  if (report.archived) paragraph('Lote com detalhes arquivados: somente peças ativas disponíveis; não representa o total histórico arquivado.');
  if (report.invalidQuantities) paragraph(`Atenção: ${number(report.invalidQuantities)} registro(s) sem quantidade válida no filtro. Essas quantidades não integram o total de peças.`);

  const columns = [
    { label: 'Pedido /\nRastreabilidade', width: 26 }, { label: 'Peça / Ambiente /\nMaterial / Cor', width: 38 },
    { label: 'Medidas /\nQuantidade', width: 30 }, { label: 'Códigos de identificação', width: 50 },
    { label: 'Destaques', width: 22 }, { label: 'Situação', width: width - 166 },
  ];
  const tableHeader = () => {
    if (y + 16 > bottom) addPage();
    doc.setFillColor(...REPORT_BRAND.primary); doc.rect(margin, y, width, 12, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(6.2); doc.setTextColor(255, 255, 255);
    let x = margin;
    for (const column of columns) { doc.text(column.label, x + 2, y + 5); x += column.width; }
    y += 12;
  };
  tableHeader();
  if (!report.rows.length) paragraph('Nenhuma peça ativa neste filtro.');
  // Variable-height cells; split unusually long rows across pages without dropping text.
  for (const [index, row] of report.rows.entries()) {
    if (index > 0 && index % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    const cells = [
      [{ value: `Pedido ${row.order}`, bold: true, size: 11, color: REPORT_BRAND.primary }, ...(row.load ? [{ value: `Carga ${row.load}`, bold: true }] : []), { value: row.physicalBarcode ? 'Rastreabilidade' : 'Identificação interna', size: 6.5 }, { value: row.traceability, bold: true, size: 8.5 }],
      [{ value: row.name, bold: true }, { value: row.environment },
        ...(row.documented ? [{ value: `Cliente: ${row.customer || 'Não informado'}` }, { value: `Lote: ${row.lot || 'Não informado'} | Item no CSV: ${row.sourceItem || 'Não informado'}` }, { value: `Arquivo: ${row.sourceFile} | Linha ${row.sourceRow}` }] : []),
        { value: `Material: ${row.material}` },
        { value: `${row.colorSource === 'material' ? 'Cor/padrão (material)' : 'Cor/padrão'}: ${row.color}` },
        ...(row.cavaColor ? [{ value: `Cor da cava: ${row.cavaColor}` }] : [])],
      [{ value: row.measures }, { value: `Qtd.: ${row.quantity}` }],
      [], [{ value: row.highlights }], [{ value: row.state }],
    ].map((blocks, i) => blocks.flatMap(block => {
      doc.setFont('helvetica', block.bold ? 'bold' : 'normal'); doc.setFontSize(block.size || 7);
      return doc.splitTextToSize(block.value, columns[i].width - 4).map(value => ({ ...block, value }));
    }));
    const barcodeCards = [
      ...(row.machiningA || row.machiningB ? [
        ...(row.machiningA ? [{ label: 'Usinagem lado A', value: row.machiningA, color: [0, 109, 220] }] : []),
        ...(row.machiningB ? [{ label: 'Usinagem lado B', value: row.machiningB, color: [0, 109, 220] }] : []),
      ] : [{ label: 'Código de usinagem', value: row.machining, color: [0, 109, 220], absent: 'Não informado no PCP' }]),
      { label: 'Código de rastreabilidade', value: row.physicalBarcode ? row.traceability : '', color: REPORT_BRAND.primary, absent: 'Sem etiqueta de rastreio' },
    ];
    const geometry = card => { try { return card.value ? code128PrintGeometry(card.value) : null; } catch { return null; } };
    // Long identifiers receive a full-width band. Never squeeze the barcode.
    const extended = barcodeCards.some(card => geometry(card)?.width > columns[3].width - 8);
    const codeHeight = barcodeCards.length * 25 + 2;
    const vector = await loadDrawing(index);
    const drawingX = margin + columns.slice(0, 4).reduce((sum, column) => sum + column.width, 0);
    const drawingWidth = columns[4].width + columns[5].width;
    const ratio = Number(vector?.height) / Number(vector?.width);
    const drawingHeight = Number.isFinite(ratio) && ratio > 0
      ? Math.max(40, Math.min(64, (drawingWidth - 2) * ratio + 14)) : 44;
    const drawCard = (card, x, top, cardWidth) => {
      doc.setDrawColor(...card.color); doc.setLineWidth(0.2); doc.setFillColor(255, 255, 255);
      doc.roundedRect(x, top, cardWidth, 24, 1, 1, 'FD');
      doc.setFillColor(...card.color); doc.rect(x, top, cardWidth, 5, 'F');
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.1); doc.setTextColor(255, 255, 255);
      doc.text(card.label, x + cardWidth / 2, top + 3.4, { align: 'center' });
      const shape = geometry(card);
      if (shape && shape.width <= cardWidth - 4) {
        drawCode128Pdf(doc, card.value, { x: x + 2, y: top + 6, width: cardWidth - 4, height: 12 });
        doc.setTextColor(0, 0, 0); doc.setFont('courier', 'bold'); doc.setFontSize(7);
        const lines = doc.splitTextToSize(card.value, cardWidth - 4);
        doc.text(lines, x + cardWidth / 2, top + 21.5, { align: 'center' });
      } else {
        doc.setTextColor(...REPORT_BRAND.muted); doc.setFontSize(6.3);
        const message = !card.value ? card.absent : `${card.value} - código não imprimível em barras; conferir cadastro.`;
        doc.text(doc.splitTextToSize(message, cardWidth - 4), x + 2, top + 11);
      }
    };
    const lineHeight = 4;
    const sideTextHeight = Math.max(cells[4].length, cells[5].length) * lineHeight + 5;
    const sideHeight = sideTextHeight + drawingHeight;
    let offset = 0;
    const lineCount = Math.max(1, ...cells.map(cell => cell.length));
    const completeHeight = Math.max(lineCount * lineHeight + 5, extended ? 0 : codeHeight, sideHeight) + (extended ? codeHeight : 0);
    if (y + completeHeight > bottom && completeHeight <= bottom - 42) { addPage(); tableHeader(); }
    while (offset < lineCount) {
      const first = offset === 0;
      const bandHeight = extended && first ? codeHeight : 0;
      const minimum = first ? Math.max(codeHeight + (extended ? 9 : 0), sideHeight + bandHeight) : 9;
      if (minimum > bottom - 37) throw new Error('Os destaques ou a situação excedem o espaço de uma página do relatório. Confira o cadastro; nenhum texto foi cortado.');
      if (bottom - y < minimum) { addPage(); tableHeader(); continue; }
      const capacity = Math.floor((bottom - y - 5 - bandHeight) / lineHeight);
      const count = Math.min(capacity, lineCount - offset);
      const height = Math.max(count * lineHeight + 5, first && !extended ? codeHeight : 0, first ? sideHeight : 0) + bandHeight;
      doc.setFillColor(...(index % 2 ? [240, 248, 253] : [255, 255, 255]));
      doc.rect(margin, y, width, height, 'F');
      let x = margin;
      cells.forEach((cell, i) => {
        if (i === 5 && first) {
          doc.setFillColor(...(row.state === 'Pendente' ? [255, 222, 113] : [230, 243, 236]));
          doc.roundedRect(x + 1, y + 1.5, columns[i].width - 2, cell.length * lineHeight + 3, 1.5, 1.5, 'F');
        }
        cell.slice(offset, offset + count).forEach((line, n) => {
          doc.setFont('helvetica', line.bold ? 'bold' : 'normal'); doc.setFontSize(line.size || 7);
          doc.setTextColor(...(line.color || REPORT_BRAND.ink));
          doc.text(line.value, x + 2, y + 5 + n * lineHeight);
        });
        x += columns[i].width;
      });
      if (first) {
        const cardX = extended ? margin + 2 : margin + columns.slice(0, 3).reduce((sum, column) => sum + column.width, 0) + 2;
        const cardWidth = extended ? width - 4 : columns[3].width - 4;
        const top = extended ? y + height - codeHeight : y + 2;
        barcodeCards.forEach((card, n) => drawCard(card, cardX, top + n * 25, cardWidth));
        drawConsultationReportDrawing(doc, row, vector, { x: drawingX, y: y + sideTextHeight, width: drawingWidth, height: drawingHeight });
      }
      doc.setDrawColor(...REPORT_BRAND.border); doc.line(margin, y + height, pageW - margin, y + height);
      y += height; offset += count;
      if (offset < lineCount) { addPage(); tableHeader(); }
    }
  }

  drawBrandedPdfFooter(doc);
  return doc;
}

export async function exportOrderConsultationPdf(input, { print = false, viewer: reservedViewer } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const context = getWorkspaceContext();
  if (context && (context.id !== input.sector?.id || context.generation !== input.sector?.generation)) throw workspaceError();
  // Reserve the viewer synchronously while the click still authorizes a popup.
  const viewer = print ? reservedViewer === undefined
    ? typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null
    : reservedViewer : null;
  try {
    if (viewer) {
      viewer.opener = null;
      viewer.document.title = 'Preparando relatório PDF';
      viewer.document.body.textContent = 'Preparando relatório PDF com os filtros selecionados…';
    }
    const snapshot = input.includePcpOrderLoads && input.snapshot?.found
      ? { ...input.snapshot, rows: await attachPcpOrderLoadCodes(input.snapshot.rows) } : input.snapshot;
    assertWorkspace();
    const report = buildOrderConsultationReport({ ...input, snapshot });
    const loadDrawing = createConsultationReportDrawingLoader(report.rows, input.sector.id, assertWorkspace);
    const doc = await createOrderConsultationPdf(report, { loadDrawing });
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


