import { drawBrandedPdfHeader, drawBrandedPdfFooter, downloadBlob, REPORT_BRAND } from '@/lib/reportBranding';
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
    allOrders: count(generalLot.client_lots_count) ?? (Array.isArray(generalLot.client_lots) ? generalLot.client_lots.length : null),
    totals: Object.fromEntries(['total', 'ready', 'pending', 'blocked', 'rework', 'replacements'].map(field => [field, sumConfirmed(rows, field)])),
    rows,
    filename: `integridade-lote-${text(generalLot.general_lot_code).replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'selecionado'}-filtrado.pdf`,
  };
}

export async function createLotIntegrityPdf(report, { logoDataUrl, assertCurrent = () => {} } = {}) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `Integridade do lote ${report.code}`, subject: 'Pedidos filtrados, cores e andamento por célula', author: 'Leo Flow' });
  const margin = 14, width = doc.internal.pageSize.getWidth() - margin * 2;
  const bottom = doc.internal.pageSize.getHeight() - 19;
  let y = await drawBrandedPdfHeader(doc, {
    title: 'Integridade do lote', subtitle: `Lote geral ${report.code}`, generatedAt: report.generatedAt, logoDataUrl,
    summary: [{ label: 'Pedidos no filtro', value: display(report.rows.length) }, { label: 'Peças no filtro', value: display(report.totals.total) }],
  });
  let currentOrder = '';
  const addPage = () => {
    doc.addPage(); y = 18;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...REPORT_BRAND.primary);
    const lines = doc.splitTextToSize(`Leo Flow | Integridade do lote ${report.code}${currentOrder ? ` | Pedido ${currentOrder}` : ''}`, width);
    doc.text(lines, margin, y); y += lines.length * 4.5 + 4;
  };
  const paragraph = (value, { bold = false, color = REPORT_BRAND.ink, size = 8.5 } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
    const lines = doc.splitTextToSize(text(value), width);
    for (const line of lines) {
      if (y + 4.5 > bottom) addPage();
      doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color);
      doc.text(line, margin, y); y += 4.5;
    }
    y += 2;
  };
  const cooperate = async () => {
    assertCurrent();
    if (typeof globalThis.scheduler?.yield === 'function') await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
    assertCurrent();
  };
  let renderedSegments = 0;
  const table = async (columns, rows) => {
    const header = () => {
      if (y + 18 > bottom) addPage();
      doc.setFillColor(...REPORT_BRAND.primary); doc.rect(margin, y, width, 9, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.3); doc.setTextColor(255, 255, 255);
      let x = margin;
      columns.forEach(column => { doc.text(column.label, x + 2, y + 5.7); x += column.width; });
      y += 9;
    };
    header();
    for (const [index, row] of rows.entries()) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      const cells = row.map((value, col) => doc.splitTextToSize(text(value), columns[col].width - 4));
      const length = Math.max(1, ...cells.map(lines => lines.length));
      const height = length * 4.3 + 4;
      if (y + height > bottom && height <= bottom - 40) { addPage(); header(); }
      let offset = 0;
      while (offset < length) {
        if (renderedSegments > 0 && renderedSegments % 40 === 0) await cooperate();
        if (bottom - y < 8.3) { addPage(); header(); }
        const capacity = Math.max(1, Math.floor((bottom - y - 4) / 4.3));
        const lines = Math.min(capacity, length - offset), segmentHeight = lines * 4.3 + 4;
        doc.setFillColor(...(index % 2 ? [242, 248, 245] : [255, 255, 255]));
        doc.rect(margin, y, width, segmentHeight, 'F');
        let x = margin;
        cells.forEach((cell, col) => {
          doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...REPORT_BRAND.ink);
          cell.slice(offset, offset + lines).forEach((line, n) => doc.text(line, x + 2, y + 5.1 + n * 4.3));
          x += columns[col].width;
        });
        doc.setDrawColor(...REPORT_BRAND.border); doc.line(margin, y + segmentHeight, margin + width, y + segmentHeight);
        y += segmentHeight; offset += lines; renderedSegments += 1;
        if (offset < length) { addPage(); header(); }
      }
    }
    y += 5;
  };

  paragraph(`Setor: ${report.sector}`, { bold: true });
  if (report.dataUpdatedAt) paragraph(`Dados de integridade atualizados em: ${report.dataUpdatedAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, { color: REPORT_BRAND.muted, size: 8 });
  paragraph(`Busca: ${report.filters.search}`);
  paragraph(`Andamento: ${report.filters.status} | Célula concluída: ${report.filters.cell}`);
  paragraph(`Equilíbrio: ${report.filters.balance}`);
  paragraph(`Este relatório contém ${display(report.rows.length)} pedido(s) filtrado(s) de ${display(report.allOrders)} no lote geral. Os totais abaixo correspondem somente ao filtro.`, { color: REPORT_BRAND.muted, size: 8 });
  paragraph(`Peças: ${display(report.totals.total)} | Prontas para separação: ${display(report.totals.ready)} | Pendentes: ${display(report.totals.pending)}`, { bold: true });
  paragraph(`Bloqueadas: ${display(report.totals.blocked)} | Retrabalho: ${display(report.totals.rework)} | Reposições pendentes: ${display(report.totals.replacements)}`);
  paragraph('Andamento representa as operações da rota. Integridade representa as peças prontas para separação. Contadores de anomalias podem se sobrepor; este relatório não autoriza o fechamento do lote.', { color: REPORT_BRAND.muted, size: 8 });

  for (const [index, row] of report.rows.entries()) {
    if (index && index % 20 === 0) await cooperate();
    currentOrder = row.code;
    if (y + 55 > bottom) addPage();
    paragraph(`Pedido ${row.code} | ${row.customer}`, { bold: true, color: REPORT_BRAND.primary, size: 11 });
    paragraph(`Situação: ${row.status} | Andamento da rota: ${percentage(row.progress)} | Integridade: ${percentage(row.integrity)}`);
    paragraph(`Peças: ${display(row.total)} | Prontas para separação: ${display(row.ready)} | Pendentes: ${display(row.pending)}`);
    paragraph(`Bloqueadas: ${display(row.blocked)} | Retrabalho: ${display(row.rework)} | Reposições pendentes: ${display(row.replacements)}`);
    paragraph(`Gargalo: ${row.bottleneck}`);
    paragraph('Cores/padrões das peças originais', { bold: true });
    if (row.colors.length) {
      await table([{ label: 'Cor / padrão', width: 62 }, { label: 'Material', width: width - 89 }, { label: 'Peças originais', width: 27 }], row.colors.map(color => [
        `${color.color}${color.colorSource === 'material' ? '\n(origem: material)' : ''}${color.cavaColor ? `\nCor da cava: ${color.cavaColor}` : ''}`,
        color.material, display(color.quantity),
      ]));
    } else {
      paragraph('Nenhuma peça original disponível para identificar as cores neste pedido.', { color: REPORT_BRAND.muted, size: 8 });
    }
    paragraph('Cores obtidas do cadastro ou do padrão explícito do material. Quantidades de peças originais, sem somar reposições ou peças canceladas.', { color: REPORT_BRAND.muted, size: 7.5 });
    paragraph('Andamento por célula produtiva', { bold: true });
    if (row.stages.length) {
      await table([{ label: 'Célula', width: width - 108 }, { label: 'Concluídas', width: 27 }, { label: 'Exigidas', width: 27 }, { label: 'Pendentes', width: 27 }, { label: 'Andamento', width: 27 }], row.stages.map(stage => [stage.label, display(stage.completed), display(stage.required), display(stage.remaining), percentage(stage.progress)]));
    } else {
      paragraph('Rota não informada neste pedido.', { color: REPORT_BRAND.muted, size: 8 });
    }
    y += 3;
  }
  drawBrandedPdfFooter(doc);
  return doc;
}

export async function exportLotIntegrityPdf(input, { assertCurrent = () => {} } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const context = getWorkspaceContext();
  if (context && (context.id !== input.sector?.id || context.generation !== input.sector?.generation)) throw workspaceError();
  assertCurrent();
  const report = buildLotIntegrityReport(input);
  const doc = await createLotIntegrityPdf(report, { assertCurrent });
  assertWorkspace();
  assertCurrent();
  downloadBlob(doc.output('blob'), report.filename);
  return { filename: report.filename, records: report.rows.length };
}
