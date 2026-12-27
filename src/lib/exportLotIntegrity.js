import { downloadBlob, loadLeoLogoDataUrl, REPORT_BRAND } from '@/lib/reportBranding';
import { normalizeReportImage } from '@/lib/brandAssets';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { mergeLotIntegritySheetUsage } from './lotIntegritySheetUsage.mjs';
import { orderStageSummary, pendingStagesText, stageDistribution } from './lotOrderStage';

const STATUS_LABELS = {
  all: 'Todos os andamentos', started: 'Pedidos iniciados (em andamento)',
  not_started: 'Pedidos não iniciados (0%)', completed: 'Pedidos concluídos (100%)',
};
const CELL_LABELS = {
  all: 'Todas as células', cut: 'Corte', edge: 'Borda', drill: 'Furação',
  cnc: 'Usinagem CNC', joinery: 'Marcenaria', separation: 'Separação', packaging: 'Embalagem',
};
const BALANCE_LABELS = {
  all: 'Todos os níveis de equilíbrio', balanced: 'Mais equilibrados (variação < 25%)',
  unbalanced: 'Menos equilibrados (variação >= 25%)',
};
const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const count = value => (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value))
  && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const percent = value => (typeof value === 'number' || typeof value === 'string' && /^\d+(\.\d+)?$/.test(value))
  && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100 ? Number(value) : null;
const display = value => value == null ? 'A confirmar' : value.toLocaleString('pt-BR');
const percentage = value => value == null ? 'A confirmar' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const sumConfirmed = (rows, field) => rows.every(row => row[field] !== null)
  ? rows.reduce((total, row) => total + row[field], 0) : null;
// An absent finish is still an explicit unknown, with the order's confirmed
// piece count. It must not disappear from the lot summary or become zero.
const colorsForOrder = row => row.colors?.length ? row.colors : row.total === 0 ? []
  : [{ color: 'Não informada', cavaColor: '', quantity: row.total }];
const finishKey = finish => JSON.stringify([text(finish.color) || 'Não informada', text(finish.cavaColor)]);
const unknownSheetUsage = color => ({
  material: color.material || 'Não informado', pieces: color.quantity,
  areaKnownPieces: 0, areaM2: 0, sheetKnownPieces: 0, sheetEquivalents: 0,
});

// Preserve each stock's own area denominator. A finish may span several
// materials, sheet formats and thicknesses, including unmeasured pieces.
function sheetTotalsForRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    for (const color of colorsForOrder(row)) {
      const key = finishKey(color);
      if (!groups.has(key)) groups.set(key, {
        color: text(color.color) || 'Não informada', cavaColor: text(color.cavaColor), usages: [],
      });
      groups.get(key).usages.push(color.sheetUsage || unknownSheetUsage(color));
    }
  }
  return [...groups.values()].map(({ color, cavaColor, usages }) => ({
    color, cavaColor, stocks: mergeLotIntegritySheetUsage(usages),
  }));
}

function sheetUsageLabel(stock) {
  const dimension = value => value.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  const label = stock.sheetLengthMm && stock.sheetWidthMm && stock.sheetThicknessMm
    ? `${text(stock.materialType) || 'Chapa'} ${dimension(stock.sheetLengthMm)} x ${dimension(stock.sheetWidthMm)} x ${dimension(stock.sheetThicknessMm)} mm`
    : text(stock.materialType) || 'Material não informado';
  if (!stock.sheetKnownPieces || !Number.isFinite(stock.sheetEquivalents) || stock.sheetEquivalents <= 0) {
    return `${label} - Chapas eq.: A confirmar`;
  }
  const equivalents = stock.sheetEquivalents < 0.001 ? '< 0,001'
    : stock.sheetEquivalents.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const coverage = stock.pieces !== null && stock.sheetKnownPieces === stock.pieces ? ''
    : ` (parcial, ${display(stock.sheetKnownPieces)}/${display(stock.pieces)} peças)`;
  return `${label}: ${equivalents} eq.${coverage}`;
}

// Only the caller's already-filtered orders enter the snapshot. Never substitute
// generalLot.client_lots, and copy every value before any asynchronous PDF work.
export function buildLotIntegrityReport({ generalLot, clientLots, filters = {}, stageSummary = false, sector, colorsByLot = {}, loadsByLot = {}, generatedAt = new Date(), dataUpdatedAt } = {}) {
  if (!generalLot?.batch_id || !Array.isArray(clientLots) || !clientLots.length || !sector?.id
    || clientLots.some(lot => !lot?.lot_id)) {
    throw new Error('Selecione um lote e pedidos no setor atual antes de gerar o PDF.');
  }
  const { clientLotSearch = '', filterStatus = 'all', filterCell = 'all', filterBalance = 'all', onlyMissingInProgress = false } = filters;
  if (!Object.hasOwn(STATUS_LABELS, filterStatus) || !Object.hasOwn(CELL_LABELS, filterCell)
    || !Object.hasOwn(BALANCE_LABELS, filterBalance)) {
    throw new Error('Filtros inválidos. Atualize a consulta antes de gerar o PDF.');
  }
  const ids = new Set();
  const rows = clientLots.map(lot => {
    if (ids.has(lot.lot_id)) throw new Error('Pedidos duplicados no relatório. Atualize a consulta.');
    ids.add(lot.lot_id);
    const total = count(lot.total_pieces);
    const readyCount = count(lot.ready_for_separation_pieces);
    const ready = total !== null && readyCount !== null && readyCount <= total ? readyCount : null;
    const progress = percent(lot.progress_percent);
    const colors = (colorsByLot instanceof Map ? colorsByLot.get(lot.lot_id) : colorsByLot[lot.lot_id]) || [];
    const stageNow = orderStageSummary(lot);
    return {
      id: lot.lot_id, code: text(lot.lot_code) || 'Não informado',
      customer: text(lot.customer_name) || 'Não informado', load: text(loadsByLot[lot.lot_id]), total, ready,
      pending: total === null || ready === null ? null : total - ready,
      blocked: count(lot.blocked_pieces), rework: count(lot.rework_pieces),
      replacements: count(lot.replacement_pending_pieces ?? lot.replacement_pieces),
      progress, status: progress === null ? 'A confirmar' : progress === 100 ? 'Concluído' : progress === 0 ? 'Não iniciado' : 'Em andamento',
      integrity: total === null || ready === null ? null : total ? ready * 100 / total : 100,
      bottleneck: text(lot.bottleneck_stage) || 'A confirmar',
      currentStage: text(stageNow.label), stageState: stageNow.state, pendingStages: text(pendingStagesText(stageNow)),
      colors: colors.map(color => {
        const sheetUsage = mergeLotIntegritySheetUsage([color.sheetUsage])[0];
        return {
          color: text(color.color) || 'Não informada', material: text(color.material) || 'Não informado',
          quantity: count(color.quantity), colorSource: color.colorSource === 'material' ? 'material' : color.colorSource === 'cadastro' ? 'cadastro' : null,
          cavaColor: text(color.cavaColor),
          ...(sheetUsage ? { sheetUsage } : {}),
        };
      }),
      stages: (Array.isArray(lot.stages) ? lot.stages : []).map(stage => {
        const required = count(stage.required_pieces), completed = count(stage.completed_pieces);
        return {
          label: text(stage.stage_label) || CELL_LABELS[stage.stage_code] || text(stage.stage_code) || 'Não informada',
          required, completed,
          remaining: count(stage.remaining_pieces) ?? (required !== null && completed !== null ? Math.max(0, required - completed) : null),
          progress: percent(stage.progress_percent),
        };
      }),
    };
  });
  const generation = new Date(generatedAt);
  if (Number.isNaN(generation.getTime())) throw new Error('Data de geração inválida.');
  const update = dataUpdatedAt == null ? null : new Date(dataUpdatedAt);
  return {
    batchId: generalLot.batch_id, code: text(generalLot.general_lot_code) || 'Não informado',
    sector: text(sector.name || sector.display_name) || 'Setor selecionado', generatedAt: generation,
    dataUpdatedAt: update && !Number.isNaN(update.getTime()) ? update : null,
    filters: {
      search: text(clientLotSearch) || 'Todos os clientes e pedidos', status: STATUS_LABELS[filterStatus],
      cell: filterCell === 'all' ? CELL_LABELS.all : `${CELL_LABELS[filterCell]} concluída (100%)`,
      balance: BALANCE_LABELS[filterBalance],
      missingInProgress: onlyMissingInProgress ? 'Só faltantes em andamento' : 'Todos os pedidos',
    },
    stageSummary: Boolean(stageSummary),
    stageDistribution: stageSummary ? stageDistribution(clientLots).map(group => ({ label: text(group.label), orders: group.orders })) : [],
    activeFilters: [
      onlyMissingInProgress && 'Só pedidos faltantes em andamento',
      text(clientLotSearch) && `Cliente/pedido: ${text(clientLotSearch)}`,
      filterStatus !== 'all' && `Andamento: ${STATUS_LABELS[filterStatus]}`,
      filterCell !== 'all' && `Célula concluída: ${CELL_LABELS[filterCell]}`,
      filterBalance !== 'all' && `Equilíbrio: ${BALANCE_LABELS[filterBalance]}`,
    ].filter(Boolean),
    allOrders: count(generalLot.client_lots_count) ?? (Array.isArray(generalLot.client_lots) ? generalLot.client_lots.length : null),
    totals: Object.fromEntries(['total', 'ready', 'pending', 'blocked', 'rework', 'replacements'].map(field => [field, sumConfirmed(rows, field)])),
    colorTotals: compactLotIntegrityColors(rows.flatMap(colorsForOrder)),
    sheetTotals: sheetTotalsForRows(rows),
    rows,
    filename: `integridade-lote-${text(generalLot.general_lot_code).replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'selecionado'}-${stageSummary ? 'resumo-etapas' : 'filtrado'}.pdf`,
  };
}

// Material sizes and source annotations do not identify a different finish.
// Keep cava colors distinct and preserve unknown quantities instead of adding 0.
export function compactLotIntegrityColors(colors = []) {
  const groups = new Map();
  for (const entry of colors) {
    const color = text(entry.color) || 'Não informada';
    const cavaColor = text(entry.cavaColor);
    const key = JSON.stringify([color, cavaColor]);
    const quantity = count(entry.quantity);
    const current = groups.get(key);
    if (!current) groups.set(key, { color, cavaColor, quantity });
    else {
      const total = current.quantity === null || quantity === null ? null : current.quantity + quantity;
      current.quantity = Number.isSafeInteger(total) ? total : null;
    }
  }
  return [...groups.values()];
}

export async function createLotIntegrityPdf(report, { logoDataUrl, assertCurrent = () => {} } = {}) {
  assertCurrent();
  const { jsPDF } = await import('jspdf');
  assertCurrent();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `Integridade do lote ${report.code}`, subject: 'Pedidos filtrados, cargas, cores e pendências', author: 'Leo Flow' });
  const margin = 14, width = doc.internal.pageSize.getWidth() - margin * 2;
  const pageH = doc.internal.pageSize.getHeight(), bottom = pageH - 15, lineHeight = 3.8;
  const columns = [
    { label: 'Pedido / carga / cliente', width: 47 }, { label: 'Cores / peças', width: 65 },
    { label: 'Total', width: 15 }, { label: 'Prontas', width: 17 },
    { label: 'Pendentes', width: 19 }, { label: 'Integridade', width: width - 163 },
  ];
  const cooperate = async () => {
    assertCurrent();
    if (typeof globalThis.scheduler?.yield === 'function') await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
    assertCurrent();
  };
  let logo = null;
  try {
    logo = normalizeReportImage(logoDataUrl === undefined ? await loadLeoLogoDataUrl() : logoDataUrl);
  } catch { /* The optional logo never prevents the filtered report. */ }
  assertCurrent();
  if (logo) {
    try { doc.addImage(logo.dataUrl, logo.pdfFormat, margin, 10, 10, 10); }
    catch { logo = null; }
  }
  const brandX = margin + (logo ? 13 : 0);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...REPORT_BRAND.primary);
  doc.text('Leo Madeiras | Leo Flow', brandX, 15);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...REPORT_BRAND.muted);
  doc.text(report.generatedAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }), margin + width, 15, { align: 'right' });
  let y = 27;
  const addPage = (continuationCode = null) => {
    doc.addPage(); y = 15;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...REPORT_BRAND.primary);
    doc.text(`Leo Flow | Lote ${report.code}`, margin, y); y += 7;
    if (continuationCode) {
      const lines = doc.splitTextToSize(`Pedido ${continuationCode} - continuação`, width);
      doc.setFontSize(7.5); doc.text(lines, margin, y); y += lines.length * lineHeight + 3;
    }
  };
  const paragraph = (value, { bold = false, size = 8, color = REPORT_BRAND.ink, gap = 2 } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
    const lines = doc.splitTextToSize(text(value), width);
    for (const line of lines) {
      if (y + lineHeight > bottom) addPage();
      doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color);
      doc.text(line, margin, y); y += lineHeight;
    }
    y += gap;
  };
  // Resumo por etapa: em que etapa produtiva cada pedido está, com a carga.
  const stageSummarySection = async () => {
    paragraph('Resumo por etapa', { bold: true, size: 9, color: REPORT_BRAND.primary });
    paragraph('Etapa atual: a primeira etapa do roteiro que ainda tem peças faltando no pedido.', { size: 7, color: REPORT_BRAND.muted, gap: 2 });
    if (report.stageDistribution?.length) {
      paragraph(report.stageDistribution.map(group => `${group.label}: ${display(group.orders)} pedido(s)`).join(' | '), { bold: true, size: 7.5, gap: 3 });
    }
    const stageColumns = [
      { label: 'Pedido / carga', width: 30 }, { label: 'Cliente', width: 44 }, { label: 'Etapa atual', width: 32 },
      { label: 'Faltam por etapa', width: width - 134 }, { label: 'Produção', width: 28 },
    ];
    const header = () => {
      if (y + 17 > bottom) addPage();
      doc.setFillColor(...REPORT_BRAND.primary); doc.rect(margin, y, width, 8, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2); doc.setTextColor(255, 255, 255);
      let x = margin;
      for (const column of stageColumns) { doc.text(column.label, x + 2, y + 5.2); x += column.width; }
      y += 8;
    };
    header();
    for (const [index, row] of report.rows.entries()) {
      if (index && index % 40 === 0) await cooperate();
      const values = [`${row.code}\nCarga: ${row.load || 'Não informada'}`, row.customer, row.currentStage || 'A confirmar',
        row.pendingStages || 'A confirmar', percentage(row.progress)];
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      const cells = values.map((value, col) => doc.splitTextToSize(text(value), stageColumns[col].width - 4));
      const height = Math.max(1, ...cells.map(lines => lines.length)) * lineHeight + 4;
      if (y + height > bottom) { addPage(); header(); }
      doc.setFillColor(...(index % 2 ? [242, 248, 245] : [255, 255, 255]));
      doc.rect(margin, y, width, height, 'F');
      let x = margin;
      cells.forEach((cell, col) => {
        cell.forEach((line, lineIndex) => {
          doc.setFont('helvetica', col === 0 && lineIndex === 0 || col === 2 ? 'bold' : 'normal');
          doc.setFontSize(7.5); doc.setTextColor(...REPORT_BRAND.ink);
          doc.text(line, col === 4 ? x + stageColumns[col].width - 2 : x + 2, y + 4.8 + lineIndex * lineHeight, { align: col === 4 ? 'right' : 'left' });
        });
        x += stageColumns[col].width;
      });
      doc.setDrawColor(...REPORT_BRAND.border); doc.line(margin, y + height, margin + width, y + height);
      y += height;
    }
    y += 6;
  };
  paragraph(`Integridade do lote ${report.code}${report.stageSummary ? ' - resumo por etapa' : ''}`, { bold: true, size: 14, color: REPORT_BRAND.primary, gap: 3 });
  paragraph(`Setor: ${report.sector} | ${display(report.rows.length)} pedido(s) | ${display(report.totals.total)} peças | ${display(report.totals.pending)} pendentes`, { bold: true });
  if (report.activeFilters?.length) paragraph(report.activeFilters.join(' | '), { size: 7.5, color: REPORT_BRAND.muted });
  paragraph('Prontas: peças aptas à separação. Integridade: prontas / total.', { size: 7, color: REPORT_BRAND.muted, gap: 4 });
  if (report.stageSummary) await stageSummarySection();

  const colorTotals = report.colorTotals || compactLotIntegrityColors(report.rows.flatMap(colorsForOrder));
  const sheetTotals = new Map((report.sheetTotals || sheetTotalsForRows(report.rows)).map(finish => [finishKey(finish), finish.stocks]));
  const summaryGap = 6, summaryWidth = (width - summaryGap) / 2, summaryQuantityWidth = 22;
  let linesSinceYield = 0;
  const summaryHeader = (continued = false) => {
    if (y + 37 > bottom) addPage();
    paragraph(`Resumo de cores do lote${continued ? ' - continuação' : ''}`, { bold: true, size: 9, color: REPORT_BRAND.primary });
    paragraph('Totais dos pedidos apresentados neste relatório.', { size: 7, color: REPORT_BRAND.muted, gap: 3 });
    paragraph('Chapas eq. por área, sem considerar perdas do corte. Formatos e espessuras calculados separadamente.', { size: 7, color: REPORT_BRAND.muted, gap: 3 });
    doc.setFillColor(235, 244, 239); doc.rect(margin, y, width, 6.5, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...REPORT_BRAND.primary);
    for (let column = 0; column < 2; column++) {
      const x = margin + column * (summaryWidth + summaryGap);
      doc.text('Cor / chapa equivalente', x + 2, y + 4.3);
      doc.text('Peças', x + summaryWidth - 2, y + 4.3, { align: 'right' });
    }
    y += 6.5;
  };
  summaryHeader();
  if (!colorTotals.length) paragraph('Nenhuma peça nos pedidos apresentados.', { size: 7.5, gap: 3 });
  for (let index = 0; index < colorTotals.length; index += 2) {
    const pair = [];
    for (const finish of colorTotals.slice(index, index + 2)) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      const lines = doc.splitTextToSize(`${finish.color}${finish.cavaColor ? ` / cava ${finish.cavaColor}` : ''}`, summaryWidth - summaryQuantityWidth - 4)
        .map(value => ({ value, stock: false }));
      const quantityLines = doc.splitTextToSize(display(finish.quantity), summaryQuantityWidth - 4);
      // Stock text can use the complete column below the finish and its count.
      while (lines.length < quantityLines.length) lines.push({ value: '', stock: false });
      const stocks = sheetTotals.get(finishKey(finish));
      const usages = stocks?.length ? stocks : mergeLotIntegritySheetUsage([unknownSheetUsage(finish)]);
      for (const [stockIndex, stock] of usages.entries()) {
        if (stockIndex && stockIndex % 40 === 0) await cooperate();
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
        lines.push(...doc.splitTextToSize(sheetUsageLabel(stock), summaryWidth - 4).map(value => ({ value, stock: true })));
      }
      pair.push({ lines, quantityLines });
    }
    const length = Math.max(1, ...pair.map(cell => Math.max(cell.lines.length, cell.quantityLines.length)));
    const rowHeight = length * lineHeight + 4;
    if (y + rowHeight > bottom && rowHeight <= bottom - 55) { addPage(); summaryHeader(true); }
    let offset = 0;
    while (offset < length) {
      if (linesSinceYield >= 40) { await cooperate(); linesSinceYield = 0; }
      if (bottom - y < lineHeight + 4) { addPage(); summaryHeader(true); }
      const capacity = Math.max(1, Math.floor((bottom - y - 4) / lineHeight));
      const lineCount = Math.min(capacity, length - offset), height = lineCount * lineHeight + 4;
      doc.setFillColor(...(index % 4 ? [242, 248, 245] : [255, 255, 255]));
      doc.rect(margin, y, width, height, 'F');
      pair.forEach((cell, column) => {
        const x = margin + column * (summaryWidth + summaryGap);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...REPORT_BRAND.ink);
        cell.lines.slice(offset, offset + lineCount).forEach((line, lineIndex) => {
          doc.setFontSize(line.stock ? 7 : 7.5);
          doc.setTextColor(...(line.stock ? REPORT_BRAND.muted : REPORT_BRAND.ink));
          if (line.value) doc.text(line.value, x + 2, y + 4.8 + lineIndex * lineHeight);
        });
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...REPORT_BRAND.ink);
        cell.quantityLines.slice(offset, offset + lineCount).forEach((line, lineIndex) => {
          doc.text(line, x + summaryWidth - 2, y + 4.8 + lineIndex * lineHeight, { align: 'right' });
        });
      });
      doc.setDrawColor(...REPORT_BRAND.border); doc.line(margin, y + height, margin + width, y + height);
      y += height; offset += lineCount; linesSinceYield += lineCount;
      if (offset < length) { addPage(); summaryHeader(true); }
    }
  }
  y += 6;

  const tableHeader = () => {
    if (y + 17 > bottom) addPage();
    doc.setFillColor(...REPORT_BRAND.primary); doc.rect(margin, y, width, 8, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2); doc.setTextColor(255, 255, 255);
    let x = margin;
    for (const column of columns) { doc.text(column.label, x + 2, y + 5.2); x += column.width; }
    y += 8;
  };
  tableHeader();
  for (const [index, row] of report.rows.entries()) {
    const finishes = compactLotIntegrityColors(colorsForOrder(row));
    const values = [
      `${row.code}\nCarga: ${row.load || 'Não informada'}\n${row.customer}`,
      finishes.length ? finishes.map(finish => `${finish.color}${finish.cavaColor ? ` / cava ${finish.cavaColor}` : ''}: ${display(finish.quantity)}`).join('\n') : 'Não informadas',
      display(row.total), display(row.ready), display(row.pending), percentage(row.integrity),
    ];
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
    const cells = values.map((value, col) => doc.splitTextToSize(text(value), columns[col].width - 4));
    const length = Math.max(1, ...cells.map(lines => lines.length));
    const rowHeight = length * lineHeight + 4;
    // Keep ordinary orders together; split only an order taller than a page.
    if (y + rowHeight > bottom && rowHeight <= bottom - 32) { addPage(); tableHeader(); }
    let offset = 0;
    while (offset < length) {
      if (linesSinceYield >= 40) { await cooperate(); linesSinceYield = 0; }
      if (bottom - y < lineHeight + 4) { addPage(offset ? row.code : null); tableHeader(); }
      const capacity = Math.max(1, Math.floor((bottom - y - 4) / lineHeight));
      const lineCount = Math.min(capacity, length - offset), height = lineCount * lineHeight + 4;
      doc.setFillColor(...(index % 2 ? [242, 248, 245] : [255, 255, 255]));
      doc.rect(margin, y, width, height, 'F');
      let x = margin;
      cells.forEach((cell, col) => {
        cell.slice(offset, offset + lineCount).forEach((line, lineIndex) => {
          doc.setFont('helvetica', col === 0 && offset + lineIndex === 0 ? 'bold' : 'normal');
          doc.setFontSize(7.5); doc.setTextColor(...REPORT_BRAND.ink);
          doc.text(line, col < 2 ? x + 2 : x + columns[col].width - 2, y + 4.8 + lineIndex * lineHeight, { align: col < 2 ? 'left' : 'right' });
        });
        x += columns[col].width;
      });
      doc.setDrawColor(...REPORT_BRAND.border); doc.line(margin, y + height, margin + width, y + height);
      y += height; offset += lineCount; linesSinceYield += lineCount;
      if (offset < length) { addPage(row.code); tableHeader(); }
    }
  }
  assertCurrent();
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page); doc.setDrawColor(...REPORT_BRAND.border);
    doc.line(margin, pageH - 11, margin + width, pageH - 11);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...REPORT_BRAND.muted);
    doc.text('Leo Madeiras | Leo Flow', margin, pageH - 7);
    doc.text(`Página ${page}/${pages}`, margin + width, pageH - 7, { align: 'right' });
  }
  return doc;
}

// Preparing a Blob permits inline preview without a download or object-URL leak.
export async function prepareLotIntegrityPdf(input, { assertCurrent = () => {} } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const context = getWorkspaceContext();
  if (context && (context.id !== input.sector?.id || context.generation !== input.sector?.generation)) throw workspaceError();
  assertCurrent();
  const report = buildLotIntegrityReport(input);
  const doc = await createLotIntegrityPdf(report, { assertCurrent });
  assertWorkspace();
  assertCurrent();
  return { blob: doc.output('blob'), filename: report.filename, records: report.rows.length };
}

export async function exportLotIntegrityPdf(input, options = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const { assertCurrent = () => {} } = options;
  const { blob, filename, records } = await prepareLotIntegrityPdf(input, options);
  // An awaiting caller can change scope in the microtask before this resumes.
  assertWorkspace();
  assertCurrent();
  downloadBlob(blob, filename);
  return { filename, records };
}


