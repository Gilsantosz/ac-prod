import { downloadBlob, loadLeoLogoDataUrl, REPORT_BRAND } from '@/lib/reportBranding';
import { normalizeReportImage } from '@/lib/brandAssets';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { originalReworkCode, REWORK_KINDS } from '@/lib/pcpRework.mjs';
import { stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';

const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const number = (value, digits = 0) => Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const plural = (count, one, many) => `${number(count)} ${Number(count) === 1 ? one : many}`;
const TZ = 'America/Sao_Paulo';
const dateTime = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }) : '';
const shortDateTime = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '';
const STATUS = {
  concluido: { label: 'CARREGAMENTO CONCLUÍDO', fill: [0, 107, 58] },
  parcial: { label: 'CARREGAMENTO CONCLUÍDO - PARCIAL', fill: [180, 83, 9] },
  reaberto: { label: 'CARREGAMENTO REABERTO', fill: [100, 116, 139] },
  previa: { label: 'PRÉVIA - NÃO CONCLUÍDO', fill: [100, 116, 139] },
};
const dimension = value => value == null || Number(value) <= 0 ? '?' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const dimensions = item => [item.length, item.width, item.thickness].some(value => Number(value) > 0)
  ? `${dimension(item.length)} x ${dimension(item.width)} x ${dimension(item.thickness)}` : 'Não informado';
// A etiqueta colada na peça traz o código original, inclusive na assistência e na reposição.
const labelCode = code => originalReworkCode(stripReplacementSuffix(code) || code);
const packedLabel = item => {
  if (!item.packed) return 'Sem embalagem';
  const when = shortDateTime(item.packed_at);
  const origin = item.source === 'promob' ? 'Promob' : item.source === 'encerramento' ? 'Encerramento' : text(item.packed_by).split(/\s+/).slice(0, 2).join(' ');
  return [when, origin].filter(Boolean).join('\n') || 'Embalada';
};

export function buildPackagingLoadReport(data, { sector, generatedAt = new Date() } = {}) {
  if (!data?.batch_id || !Array.isArray(data.orders) || !data.totals) throw new Error('O servidor não confirmou os dados do carregamento.');
  const status = STATUS[data.status] ? data.status : 'previa';
  const title = data.load_code ? `Carga ${text(data.load_code)}` : `Lote ${text(data.lot)}`;
  const orders = data.orders.map(order => ({
    code: text(order.order), customer: text(order.customer) || 'Cliente não informado', place: text(order.place),
    pieces: Number(order.pieces) || 0, loaded: Number(order.loaded) || 0, area: Number(order.area_m2) || 0,
    items: (order.items || []).map(item => ({
      code: labelCode(text(item.code)), name: text(item.name), dimensions: dimensions(item), material: text(item.material),
      place: [text(item.environment), text(item.module)].filter((value, index, all) => value && all.indexOf(value) === index).join(' / '),
      quantity: Number(item.quantity) || 1, packed: packedLabel(item),
    })),
    missing: (order.missing || []).map(item => ({ code: labelCode(text(item.code)), name: text(item.name), dimensions: dimensions(item),
      place: text(item.environment), situation: item.packed ? 'Embalada, não carregada' : 'Falta embalar' })),
  }));
  return {
    status, statusLabel: STATUS[status].label, title, lot: text(data.lot), loadCode: text(data.load_code), trip: Number(data.trip) || null,
    rework: REWORK_KINDS[data.kind] ? { label: REWORK_KINDS[data.kind].short, original: text(data.original_lot) } : null,
    sector: text(sector?.name || sector?.display_name), generatedAt: generatedAt instanceof Date ? generatedAt : new Date(generatedAt),
    completedAt: data.completed_at || null, completedBy: text(data.completed_by),
    transport: { carrier: text(data.carrier), driver: text(data.driver), plate: text(data.plate), seal: text(data.seal),
      volumes: data.volumes ? number(data.volumes) : '', weight: data.weight_kg ? `${number(data.weight_kg, Number(data.weight_kg) % 1 ? 1 : 0)} kg` : '' },
    notes: text(data.notes), reopened: data.reopened_at ? { at: data.reopened_at, reason: text(data.reopened_reason) } : null,
    previous: { trips: Number(data.previous_trips) || 0, pieces: Number(data.previously_loaded) || 0 },
    totals: { orders: Number(data.totals.orders) || 0, customers: Number(data.totals.customers) || 0, pieces: Number(data.totals.pieces) || 0,
      loaded: Number(data.totals.loaded) || 0, missing: Number(data.totals.missing) || 0, area: Number(data.totals.area_m2) || 0, unpacked: Number(data.totals.unpacked) || 0 },
    orders,
    filename: `carregamento-${[data.lot, data.load_code && `carga-${data.load_code}`, data.trip > 1 && `viagem-${data.trip}`, status === 'previa' && 'previa']
      .filter(Boolean).join('-').replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 110)}.pdf`,
  };
}

export async function createPackagingLoadPdf(report, { logoDataUrl, assertCurrent = () => {} } = {}) {
  assertCurrent();
  const { jsPDF } = await import('jspdf');
  let logo = null;
  try { logo = normalizeReportImage(logoDataUrl === undefined ? await loadLeoLogoDataUrl() : logoDataUrl); }
  catch { /* A marca opcional nunca impede o relatório. */ }
  assertCurrent();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `Relatório de carregamento - ${report.title}`, subject: report.statusLabel, author: 'Leo Flow' });
  const margin = 12, pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight(), width = pageW - margin * 2, bottom = pageH - 15;
  const { ink, muted, border, primary } = REPORT_BRAND;
  const write = (value, x, y, { bold = false, size = 8, color = ink, align = 'left' } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); doc.text(value, x, y, { align });
  };
  const wrap = (value, max, { bold = false, size = 8 } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); return doc.splitTextToSize(text(value), max);
  };
  let y = 0, drawn = 0;
  const cooperate = async () => {
    assertCurrent();
    await new Promise(resolve => setTimeout(resolve, 0));
    assertCurrent();
  };
  const newPage = () => {
    doc.addPage();
    write(`Relatório de carregamento | ${report.title}${report.loadCode ? ` | Lote ${report.lot}` : ''}`, margin, 11, { bold: true, color: primary });
    write(report.statusLabel, margin + width, 11, { bold: true, size: 7, color: STATUS[report.status].fill, align: 'right' });
    doc.setDrawColor(...border); doc.line(margin, 13.5, margin + width, 13.5);
    y = 19;
  };
  const ensure = height => { if (y + height <= bottom) return false; newPage(); return true; };

  // Cabeçalho: marca, documento e situação da carga.
  doc.setFillColor(...primary); doc.rect(0, 0, pageW, 27, 'F');
  let brandX = margin;
  if (logo) {
    try {
      doc.setFillColor(255, 255, 255); doc.roundedRect(margin, 5, 17, 17, 2, 2, 'F');
      doc.addImage(logo.dataUrl, logo.pdfFormat, margin + 1, 6, 15, 15); brandX = margin + 21;
    } catch { /* idem */ }
  }
  write('RELATÓRIO DE CARREGAMENTO', brandX, 12.5, { bold: true, size: 14, color: [255, 255, 255] });
  write(`${REPORT_BRAND.company} | ${REPORT_BRAND.system}${report.sector ? ` | ${report.sector}` : ''}`, brandX, 18.5, { size: 8.5, color: [225, 240, 231] });
  write('Emitido em', margin + width, 11, { size: 7, color: [225, 240, 231], align: 'right' });
  write(dateTime(report.generatedAt), margin + width, 15.5, { bold: true, size: 9, color: [255, 255, 255], align: 'right' });
  doc.setFillColor(...STATUS[report.status].fill); doc.rect(0, 27, pageW, 8, 'F');
  write(report.statusLabel, margin, 32.4, { bold: true, size: 9.5, color: [255, 255, 255] });
  if (report.completedAt) write(`${dateTime(report.completedAt)}${report.completedBy ? ` | ${report.completedBy}` : ''}`, margin + width, 32.4, { size: 8.5, color: [255, 255, 255], align: 'right' });
  y = 40;

  const fields = (items, columns, { height = 12.5, valueSize = 9.5 } = {}) => {
    const cell = width / columns;
    for (let index = 0; index < items.length; index += columns) {
      const row = items.slice(index, index + columns);
      ensure(height);
      doc.setDrawColor(...border); doc.setLineWidth(0.25); doc.rect(margin, y, width, height);
      row.forEach(([label, value], column) => {
        const x = margin + column * cell;
        if (column) doc.line(x, y, x, y + height);
        write(label, x + 2.5, y + 4.2, { size: 6.8, color: muted });
        const line = value ? wrap(value, cell - 5, { bold: true, size: valueSize })[0] : '';
        if (line) write(line, x + 2.5, y + 9.4, { bold: true, size: valueSize });
      });
      y += height;
    }
  };
  fields([
    ['Carga', report.loadCode || 'Lote inteiro'], ['Lote', report.lot],
    ['Viagem', report.trip ? `${report.trip}ª${report.previous.trips ? ` (${plural(report.previous.pieces, 'peça já saiu', 'peças já saíram')})` : ''}` : 'Ainda não concluída'],
    ['Origem', report.rework ? `${report.rework.label} do lote ${report.rework.original}` : 'Produção do lote'],
  ], 4, { valueSize: 9 });
  // Em branco no sistema = espaço para preencher à mão na doca.
  fields([['Transportadora', report.transport.carrier], ['Motorista', report.transport.driver], ['Placa do veículo', report.transport.plate]], 3);
  fields([['Lacre', report.transport.seal], ['Volumes', report.transport.volumes], ['Peso total', report.transport.weight]], 3);
  y += 4;

  const totals = [['Pedidos', number(report.totals.orders)], ['Clientes', number(report.totals.customers)], [report.status === 'previa' ? 'Peças embaladas' : 'Peças carregadas', number(report.totals.loaded)],
    ['Peças faltando', number(report.totals.missing)], [report.status === 'previa' ? 'Área embalada' : 'Área carregada', `${number(report.totals.area, 2)} m²`]];
  const card = (width - 4 * 2.5) / 5;
  totals.forEach(([label, value], index) => {
    const x = margin + index * (card + 2.5), alert = index === 3 && report.totals.missing > 0;
    doc.setFillColor(...(alert ? [254, 243, 226] : [241, 247, 243])); doc.roundedRect(x, y, card, 15, 1.5, 1.5, 'F');
    write(value, x + 3, y + 7.6, { bold: true, size: 13, color: alert ? [150, 66, 6] : primary });
    write(label, x + 3, y + 12, { size: 7.2, color: alert ? [150, 66, 6] : muted });
  });
  y += 20;
  if (report.reopened) {
    for (const line of wrap(`Reaberto em ${dateTime(report.reopened.at)}. Motivo: ${report.reopened.reason}. Este documento não vale como carregamento concluído.`, width, { bold: true })) { write(line, margin, y, { bold: true, color: [150, 66, 6] }); y += 4; }
    y += 2;
  }
  if (report.totals.unpacked > 0) {
    write(`${plural(report.totals.unpacked, 'peça seguiu', 'peças seguiram')} sem leitura na Embalagem, por decisão de quem concluiu a carga.`, margin, y, { size: 8, color: [150, 66, 6] }); y += 6;
  }

  const heading = (value, note) => {
    ensure(26); write(value, margin, y + 3, { bold: true, size: 10.5, color: primary });
    if (note) write(note, margin + width, y + 3, { size: 7.5, color: muted, align: 'right' });
    y += 6;
  };
  /** Tabela com cabeçalho repetido a cada página; a linha nunca é cortada ao meio. */
  const table = async (columns, rows, { headFill = primary, headColor = [255, 255, 255], size = 7.4, repeat = null } = {}) => {
    const line = size * 0.46;
    const header = () => {
      doc.setFillColor(...headFill); doc.rect(margin, y, width, 6.2, 'F');
      let x = margin;
      for (const column of columns) {
        write(column.label, column.align === 'right' ? x + column.width - 1.8 : column.align === 'center' ? x + column.width / 2 : x + 1.8, y + 4.2, { bold: true, size: 7, color: headColor, align: column.align || 'left' });
        x += column.width;
      }
      y += 6.2;
    };
    ensure(20); header();
    for (const [index, row] of rows.entries()) {
      if (++drawn % 60 === 0) await cooperate();
      const cells = columns.map(column => column.box ? [] : wrap(row[column.key], column.width - 3.4, { bold: column.bold, size }));
      const height = Math.max(5.4, Math.max(...cells.map(lines => lines.length)) * line + 2.6);
      if (y + height > bottom) { newPage(); repeat?.(); header(); }
      if (index % 2) { doc.setFillColor(246, 249, 247); doc.rect(margin, y, width, height, 'F'); }
      let x = margin;
      cells.forEach((lines, column) => {
        const { width: w, align = 'left', bold, box } = columns[column];
        if (box) { doc.setDrawColor(90, 100, 110); doc.setLineWidth(0.25); doc.rect(x + w / 2 - 1.6, y + height / 2 - 1.6, 3.2, 3.2); }
        else lines.forEach((value, row_) => write(value, align === 'right' ? x + w - 1.8 : align === 'center' ? x + w / 2 : x + 1.8, y + 3.7 + row_ * line, { bold, size, align }));
        x += w;
      });
      doc.setDrawColor(...border); doc.setLineWidth(0.15); doc.line(margin, y + height, margin + width, y + height);
      y += height;
    }
  };

  heading('Resumo por pedido');
  const hasPlace = report.orders.some(order => order.place);
  await table([
    { key: 'code', label: 'Pedido', width: 30, bold: true }, { key: 'customer', label: 'Cliente', width: hasPlace ? 52 : width - 30 - 76 },
    ...(hasPlace ? [{ key: 'place', label: 'Destino', width: width - 30 - 52 - 76 }] : []),
    { key: 'pieces', label: 'Previstas', width: 18, align: 'right' }, { key: 'loaded', label: report.status === 'previa' ? 'Embaladas' : 'Carregadas', width: 20, align: 'right', bold: true },
    { key: 'missing', label: 'Faltam', width: 17, align: 'right' }, { key: 'area', label: 'Área m²', width: 21, align: 'right' },
  ], report.orders.map(order => ({ ...order, pieces: number(order.pieces), loaded: number(order.loaded), missing: number(order.pieces - order.loaded), area: number(order.area, 2) })), { size: 8 });
  y += 6;

  const loadedOrders = report.orders.filter(order => order.items.length);
  if (loadedOrders.length) {
    heading(report.status === 'previa' ? 'Peças embaladas' : 'Peças carregadas', 'Código da etiqueta | Medidas em mm (C x L x E)');
    write('Embalada: hora e quem fez a leitura, ou a origem da baixa (arquivo do Promob ou encerramento do lote).', margin, y + 1, { size: 7, color: muted }); y += 3.5;
    for (const order of loadedOrders) {
      const orderBar = (continued = false) => {
        doc.setFillColor(226, 238, 231); doc.rect(margin, y, width, 7, 'F');
        write(`Pedido ${order.code}${continued ? ' (continuação)' : ''}`, margin + 2, y + 4.8, { bold: true, size: 8.8, color: primary });
        write(wrap(order.customer, 82, { size: 8 })[0] || '', margin + 62, y + 4.8, { size: 8 });
        write(plural(order.items.length, 'peça', 'peças'), margin + width - 2, y + 4.8, { bold: true, size: 8, align: 'right' });
        y += 7;
      };
      ensure(27); orderBar();
      await table([
        { key: 'index', label: 'Nº', width: 8, align: 'right' }, { key: 'code', label: 'Código', width: 18, bold: true }, { key: 'name', label: 'Peça', width: 45 },
        { key: 'place', label: 'Ambiente / módulo', width: 30 }, { key: 'dimensions', label: 'Medidas', width: 25 }, { key: 'material', label: 'Material', width: width - 8 - 18 - 45 - 30 - 25 - 21 - 9 },
        { key: 'packed', label: 'Embalada', width: 21 }, { key: 'check', label: 'Conf.', width: 9, box: true, align: 'center' },
      ], order.items.map((item, index) => ({ ...item, index: String(index + 1), name: item.quantity > 1 ? `${item.name} (${item.quantity} un.)` : item.name })),
      { headFill: [241, 245, 243], headColor: muted, size: 7, repeat: () => orderBar(true) });
      y += 4;
    }
  }

  const missing = report.orders.flatMap(order => order.missing.map(item => ({ ...item, order: order.code })));
  if (missing.length) {
    y += 2;
    heading(report.status === 'previa' ? `Peças que ainda faltam (${number(missing.length)})` : `Peças que não foram carregadas (${number(missing.length)})`, report.status === 'previa' ? '' : 'Ficam para a próxima viagem');
    await table([
      { key: 'order', label: 'Pedido', width: 28, bold: true }, { key: 'code', label: 'Código', width: 25 }, { key: 'name', label: 'Peça', width: width - 28 - 25 - 30 - 28 - 32 },
      { key: 'place', label: 'Ambiente', width: 30 }, { key: 'dimensions', label: 'Medidas', width: 28 }, { key: 'situation', label: 'Situação', width: 32 },
    ], missing, { headFill: [180, 83, 9] });
    y += 4;
  }

  if (report.notes) {
    const lines = wrap(report.notes, width - 6, { size: 8.5 });
    ensure(Math.min(60, lines.length * 4 + 12)); write('Observações', margin, y + 3, { bold: true, size: 10.5, color: primary }); y += 7;
    for (const line of lines) { ensure(5); write(line, margin, y + 1, { size: 8.5 }); y += 4; }
    y += 3;
  }

  ensure(48);
  y += 3; write('Conferência e entrega da carga', margin, y + 3, { bold: true, size: 10.5, color: primary }); y += 9;
  const slot = (width - 12) / 3;
  ['Conferente da Embalagem', 'Responsável pela Expedição', 'Motorista / Transportadora'].forEach((label, index) => {
    const x = margin + index * (slot + 6);
    doc.setDrawColor(90, 100, 110); doc.setLineWidth(0.3); doc.line(x, y + 14, x + slot, y + 14);
    write(label, x + slot / 2, y + 18, { bold: true, size: 7.8, align: 'center' });
    write('Nome / documento: ______________________', x, y + 25, { size: 7, color: muted });
    write('Data: ____/____/______   Hora: ____:____', x, y + 31, { size: 7, color: muted });
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page); doc.setDrawColor(...border); doc.setLineWidth(0.25); doc.line(margin, pageH - 11, margin + width, pageH - 11);
    write(`${REPORT_BRAND.company} | ${REPORT_BRAND.system}`, margin, pageH - 7, { size: 7, color: muted });
    write(`Emitido em ${dateTime(report.generatedAt)}`, pageW / 2, pageH - 7, { size: 7, color: muted, align: 'center' });
    write(`Página ${page}/${pages}`, margin + width, pageH - 7, { size: 7, color: muted, align: 'right' });
  }
  return doc;
}

export async function exportPackagingLoadPdf(data, options = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const report = buildPackagingLoadReport(data, options);
  const doc = await createPackagingLoadPdf(report, options);
  const blob = doc.output('blob');
  assertWorkspace();
  downloadBlob(blob, report.filename);
  return { filename: report.filename, pieces: report.totals.loaded };
}
