import { downloadBlob, loadLeoLogoDataUrl, REPORT_BRAND } from '@/lib/reportBranding';
import { normalizeReportImage } from '@/lib/brandAssets';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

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

// Only the caller's already-filtered orders enter the snapshot. Never substitute
// generalLot.client_lots, and copy every value before any asynchronous PDF work.
export function buildLotIntegrityReport({ generalLot, clientLots, filters = {}, sector, colorsByLot = {}, generatedAt = new Date(), dataUpdatedAt } = {}) {
  if (!generalLot?.batch_id || !Array.isArray(clientLots) || !clientLots.length || !sector?.id
    || clientLots.some(lot => !lot?.lot_id)) {
    throw new Error('Selecione um lote geral e pedidos no setor atual antes de gerar o PDF.');
  }
  const { clientLotSearch = '', filterStatus = 'all', filterCell = 'all', filterBalance = 'all' } = filters;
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
    return {
      id: lot.lot_id, code: text(lot.lot_code) || 'Não informado',
      customer: text(lot.customer_name) || 'Não informado', total, ready,
      pending: total === null || ready === null ? null : total - ready,
      blocked: count(lot.blocked_pieces), rework: count(lot.rework_pieces),
      replacements: count(lot.replacement_pending_pieces ?? lot.replacement_pieces),
      progress, status: progress === null ? 'A confirmar' : progress === 100 ? 'Concluído' : progress === 0 ? 'Não iniciado' : 'Em andamento',
      integrity: total === null || ready === null ? null : total ? ready * 100 / total : 100,
      bottleneck: text(lot.bottleneck_stage) || 'A confirmar',
      colors: colors.map(color => ({
        color: text(color.color) || 'Não informada', material: text(color.material) || 'Não informado',
        quantity: count(color.quantity), colorSource: color.colorSource === 'material' ? 'material' : color.colorSource === 'cadastro' ? 'cadastro' : null,
        cavaColor: text(color.cavaColor),
      })),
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
    },
    activeFilters: [
      text(clientLotSearch) && `Cliente/pedido: ${text(clientLotSearch)}`,
      filterStatus !== 'all' && `Andamento: ${STATUS_LABELS[filterStatus]}`,
      filterCell !== 'all' && `Célula concluída: ${CELL_LABELS[filterCell]}`,
      filterBalance !== 'all' && `Equilíbrio: ${BALANCE_LABELS[filterBalance]}`,
    ].filter(Boolean),
    allOrders: count(generalLot.client_lots_count) ?? (Array.isArray(generalLot.client_lots) ? generalLot.client_lots.length : null),
    totals: Object.fromEntries(['total', 'ready', 'pending', 'blocked', 'rework', 'replacements'].map(field => [field, sumConfirmed(rows, field)])),
    rows,
    filename: `integridade-lote-${text(generalLot.general_lot_code).replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'selecionado'}-filtrado.pdf`,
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
  doc.setProperties({ title: `Integridade do lote ${report.code}`, subject: 'Pedidos filtrados, cores e pendências', author: 'Leo Flow' });
  const margin = 14, width = doc.internal.pageSize.getWidth() - margin * 2;
  const pageH = doc.internal.pageSize.getHeight(), bottom = pageH - 15, lineHeight = 3.8;
  const columns = [
    { label: 'Pedido / cliente', width: 47 }, { label: 'Cores / peças', width: 65 },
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
  paragraph(`Integridade do lote ${report.code}`, { bold: true, size: 14, color: REPORT_BRAND.primary, gap: 3 });
  paragraph(`Setor: ${report.sector} | ${display(report.rows.length)} pedido(s) | ${display(report.totals.total)} peças | ${display(report.totals.pending)} pendentes`, { bold: true });
  if (report.activeFilters?.length) paragraph(report.activeFilters.join(' | '), { size: 7.5, color: REPORT_BRAND.muted });
  paragraph('Prontas: peças aptas à separação. Integridade: prontas / total.', { size: 7, color: REPORT_BRAND.muted, gap: 4 });

  const tableHeader = () => {
    if (y + 17 > bottom) addPage();
    doc.setFillColor(...REPORT_BRAND.primary); doc.rect(margin, y, width, 8, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2); doc.setTextColor(255, 255, 255);
    let x = margin;
    for (const column of columns) { doc.text(column.label, x + 2, y + 5.2); x += column.width; }
    y += 8;
  };
  tableHeader();
  let linesSinceYield = 0;
  for (const [index, row] of report.rows.entries()) {
    const finishes = compactLotIntegrityColors(row.colors);
    const values = [
      `${row.code}\n${row.customer}`,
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
    doc.text(`Pagina ${page}/${pages}`, margin + width, pageH - 7, { align: 'right' });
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

