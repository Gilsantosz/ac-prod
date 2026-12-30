import { downloadBlob, loadLeoLogoDataUrl, REPORT_BRAND } from '@/lib/reportBranding';
import { normalizeReportImage } from '@/lib/brandAssets';
import { originalReworkCode } from '@/lib/pcpRework.mjs';
import { stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';

// Molde dos PDFs da Embalagem (relatório de embalagem e de carregamento): marca, faixa de situação,
// quadros, tabelas que nunca cortam uma linha, peças por pedido, assinaturas e numeração.
export const TONES = Object.freeze({ done: [0, 107, 58], attention: [180, 83, 9], neutral: [100, 116, 139], dock: [23, 98, 206] });
const WARNING = [150, 66, 6], WHITE = [255, 255, 255], PALE = [225, 240, 231], TZ = 'America/Sao_Paulo';

export const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
export const number = (value, digits = 0) => Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const plural = (count, one, many) => `${number(count)} ${Number(count) === 1 ? one : many}`;
export const dateTime = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }) : '';
export const shortDateTime = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '';
export const reportFilename = parts => `${parts.filter(Boolean).join('-').replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 110)}.pdf`;

const dimension = value => value == null || Number(value) <= 0 ? '?' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
export const dimensions = item => [item.length, item.width, item.thickness].some(value => Number(value) > 0)
  ? `${dimension(item.length)} x ${dimension(item.width)} x ${dimension(item.thickness)}` : 'Não informado';
// A etiqueta colada na peça traz o código original, inclusive na assistência e na reposição.
export const labelCode = code => originalReworkCode(stripReplacementSuffix(code) || code);
/** Quem embalou: o operador da leitura ou, sem leitura, de onde veio a baixa. */
const packedOrigin = item => item.source === 'promob' ? 'Promob' : item.source === 'encerramento' ? 'Encerramento' : text(item.packed_by).split(/\s+/).slice(0, 2).join(' ');
const packedLabel = item => item.packed ? [shortDateTime(item.packed_at), packedOrigin(item)].filter(Boolean).join('\n') || 'Embalada' : 'Sem embalagem';
export const pieceRow = item => ({
  code: labelCode(text(item.code)), name: text(item.name), dimensions: dimensions(item), material: text(item.material),
  place: [text(item.environment), text(item.module)].filter((value, index, all) => value && all.indexOf(value) === index).join(' / '),
  quantity: Number(item.quantity) || 1, packed: packedLabel(item),
});

/**
 * Abre o documento já com o cabeçalho desenhado.
 * `heading` é o nome do documento; `status`, a faixa logo abaixo; `running`, a linha das páginas seguintes.
 */
export async function openPackagingPdf({ heading, documentTitle, running, status, statusNote = '', sector = '', generatedAt }, { logoDataUrl, assertCurrent = () => {} } = {}) {
  assertCurrent();
  const { jsPDF } = await import('jspdf');
  let logo = null;
  try { logo = normalizeReportImage(logoDataUrl === undefined ? await loadLeoLogoDataUrl() : logoDataUrl); }
  catch { /* A marca opcional nunca impede o relatório. */ }
  assertCurrent();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: documentTitle, subject: status.label, author: 'Leo Flow' });
  const margin = 12, pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight(), width = pageW - margin * 2, bottom = pageH - 15;
  const { ink, muted, border, primary } = REPORT_BRAND;
  let y = 40, drawn = 0;

  const write = (value, x, top, { bold = false, size = 8, color = ink, align = 'left' } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); doc.text(value, x, top, { align });
  };
  const wrap = (value, max, { bold = false, size = 8 } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); return doc.splitTextToSize(text(value), max);
  };
  const cooperate = async () => {
    assertCurrent();
    await new Promise(resolve => setTimeout(resolve, 0));
    assertCurrent();
  };
  const newPage = () => {
    doc.addPage();
    write(running, margin, 11, { bold: true, color: primary });
    write(status.label, margin + width, 11, { bold: true, size: 7, color: status.fill, align: 'right' });
    doc.setDrawColor(...border); doc.line(margin, 13.5, margin + width, 13.5);
    y = 19;
  };
  const ensure = height => { if (y + height > bottom) newPage(); };
  const space = height => { y += height; };

  doc.setFillColor(...primary); doc.rect(0, 0, pageW, 27, 'F');
  let brandX = margin;
  if (logo) {
    try {
      doc.setFillColor(...WHITE); doc.roundedRect(margin, 5, 17, 17, 2, 2, 'F');
      doc.addImage(logo.dataUrl, logo.pdfFormat, margin + 1, 6, 15, 15); brandX = margin + 21;
    } catch { /* idem */ }
  }
  write(heading, brandX, 12.5, { bold: true, size: 14, color: WHITE });
  write(`${REPORT_BRAND.company} | ${REPORT_BRAND.system}${sector ? ` | ${sector}` : ''}`, brandX, 18.5, { size: 8.5, color: PALE });
  write('Emitido em', margin + width, 11, { size: 7, color: PALE, align: 'right' });
  write(dateTime(generatedAt), margin + width, 15.5, { bold: true, size: 9, color: WHITE, align: 'right' });
  doc.setFillColor(...status.fill); doc.rect(0, 27, pageW, 8, 'F');
  write(status.label, margin, 32.4, { bold: true, size: 9.5, color: WHITE });
  if (statusNote) write(statusNote, margin + width, 32.4, { size: 8.5, color: WHITE, align: 'right' });

  /** Quadro de campos [rótulo, valor]; valor vazio deixa espaço para preencher à mão. */
  const fields = (items, columns, { height = 12.5, valueSize = 9.5 } = {}) => {
    const cell = width / columns;
    for (let index = 0; index < items.length; index += columns) {
      ensure(height);
      doc.setDrawColor(...border); doc.setLineWidth(0.25); doc.rect(margin, y, width, height);
      items.slice(index, index + columns).forEach(([label, value], column) => {
        const x = margin + column * cell;
        if (column) doc.line(x, y, x, y + height);
        write(label, x + 2.5, y + 4.2, { size: 6.8, color: muted });
        const line = value ? wrap(value, cell - 5, { bold: true, size: valueSize })[0] : '';
        if (line) write(line, x + 2.5, y + 9.4, { bold: true, size: valueSize });
      });
      y += height;
    }
  };
  /** Indicadores [rótulo, valor, alerta]. */
  const cards = items => {
    const card = (width - (items.length - 1) * 2.5) / items.length;
    items.forEach(([label, value, alert], index) => {
      const x = margin + index * (card + 2.5);
      doc.setFillColor(...(alert ? [254, 243, 226] : [241, 247, 243])); doc.roundedRect(x, y, card, 15, 1.5, 1.5, 'F');
      write(value, x + 3, y + 7.6, { bold: true, size: 13, color: alert ? WARNING : primary });
      write(label, x + 3, y + 12, { size: 7.2, color: alert ? WARNING : muted });
    });
    y += 20;
  };
  /** Barra proporcional com legenda; uma parte diferente de zero nunca some. */
  const bar = parts => {
    const total = parts.reduce((sum, part) => sum + part.value, 0), shown = parts.filter(part => part.value > 0);
    if (!total) return;
    ensure(14);
    let free = width - shown.length * 1.2, x = margin;
    doc.setFillColor(232, 237, 242); doc.rect(margin, y, width, 4.2, 'F');
    shown.forEach((part, index) => {
      const size = index === shown.length - 1 ? margin + width - x : 1.2 + free * part.value / total;
      doc.setFillColor(...part.fill); doc.rect(x, y, size, 4.2, 'F'); x += size;
    });
    x = margin;
    for (const part of parts) {
      doc.setFillColor(...part.fill); doc.rect(x, y + 6.9, 2.4, 2.4, 'F');
      // Arredonda sem nunca virar 0% ou 100% quando ainda há peça dos dois lados.
      const share = part.value % total ? number(Math.min(99.9, Math.max(0.1, part.value * 100 / total)), 1) : number(part.value * 100 / total);
      const label = `${part.label}: ${number(part.value)} (${share}%)`;
      write(label, x + 3.8, y + 9, { size: 7.8 }); x += doc.getTextWidth(label) + 11;
    }
    y += 14;
  };
  const title = (value, note) => {
    ensure(26); write(value, margin, y + 3, { bold: true, size: 10.5, color: primary });
    if (note) write(note, margin + width, y + 3, { size: 7.5, color: muted, align: 'right' });
    y += 6;
  };
  const paragraph = (value, { bold = false, size = 8, warning = false, line = 4 } = {}) => {
    for (const row of wrap(value, width, { bold, size })) { ensure(line + 1); write(row, margin, y + 1, { bold, size, color: warning ? WARNING : ink }); y += line; }
  };
  const caption = value => { write(value, margin, y + 1, { size: 7, color: muted }); y += 3.5; };

  /** Tabela com cabeçalho repetido a cada página; a linha nunca é cortada ao meio. */
  const table = async (columns, rows, { headFill = primary, headColor = WHITE, size = 7.4, repeat = null } = {}) => {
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
        else lines.forEach((value, position) => write(value, align === 'right' ? x + w - 1.8 : align === 'center' ? x + w / 2 : x + 1.8, y + 3.7 + position * line, { bold, size, align }));
        x += w;
      });
      doc.setDrawColor(...border); doc.setLineWidth(0.15); doc.line(margin, y + height, margin + width, y + height);
      y += height;
    }
  };

  /** Peças agrupadas por pedido, com campo de conferência. */
  const pieces = async (orders, name) => {
    title(name, 'Código da etiqueta | Medidas em mm (C x L x E)');
    caption('Embalada: hora e quem fez a leitura, ou a origem da baixa (arquivo do Promob ou encerramento do lote).');
    for (const order of orders) {
      const orderBar = (continued = false) => {
        doc.setFillColor(226, 238, 231); doc.rect(margin, y, width, 7, 'F');
        write(`Pedido ${order.code}${continued ? ' (continuação)' : ''}`, margin + 2, y + 4.8, { bold: true, size: 8.8, color: primary });
        write(wrap(order.customer, 82, { size: 8 })[0] || '', margin + 62, y + 4.8, { size: 8 });
        write(plural(order.items.length, 'peça', 'peças'), margin + width - 2, y + 4.8, { bold: true, size: 8, align: 'right' });
        y += 7;
      };
      ensure(27); orderBar();
      await table([
        { key: 'index', label: 'Nº', width: 8, align: 'right' }, { key: 'code', label: 'Código', width: 18, bold: true }, { key: 'name', label: 'Peça', width: 42 },
        { key: 'place', label: 'Ambiente / módulo', width: 29 }, { key: 'dimensions', label: 'Medidas', width: 24 }, { key: 'material', label: 'Material', width: width - 8 - 18 - 42 - 29 - 24 - 27 - 9 },
        { key: 'packed', label: 'Embalada', width: 27 }, { key: 'check', label: 'Conf.', width: 9, box: true, align: 'center' },
      ], order.items.map((item, index) => ({ ...item, index: String(index + 1), name: item.quantity > 1 ? `${item.name} (${item.quantity} un.)` : item.name })),
      { headFill: [241, 245, 243], headColor: muted, size: 7, repeat: () => orderBar(true) });
      y += 4;
    }
  };

  const signatures = (name, labels) => {
    ensure(48);
    y += 3; write(name, margin, y + 3, { bold: true, size: 10.5, color: primary }); y += 9;
    const slot = (width - (labels.length - 1) * 6) / labels.length;
    labels.forEach((label, index) => {
      const x = margin + index * (slot + 6);
      doc.setDrawColor(90, 100, 110); doc.setLineWidth(0.3); doc.line(x, y + 14, x + slot, y + 14);
      write(label, x + slot / 2, y + 18, { bold: true, size: 7.8, align: 'center' });
      write('Nome / documento: ______________________', x, y + 25, { size: 7, color: muted });
      write('Data: ____/____/______   Hora: ____:____', x, y + 31, { size: 7, color: muted });
    });
  };
  const finish = () => {
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page); doc.setDrawColor(...border); doc.setLineWidth(0.25); doc.line(margin, pageH - 11, margin + width, pageH - 11);
      write(`${REPORT_BRAND.company} | ${REPORT_BRAND.system}`, margin, pageH - 7, { size: 7, color: muted });
      write(`Emitido em ${dateTime(generatedAt)}`, pageW / 2, pageH - 7, { size: 7, color: muted, align: 'center' });
      write(`Página ${page}/${pages}`, margin + width, pageH - 7, { size: 7, color: muted, align: 'right' });
    }
    return doc;
  };
  return { width, fields, cards, bar, title, paragraph, table, pieces, signatures, space, finish };
}

/** Gera o PDF em memória; a tela decide se baixa ou compartilha. As duas entregas são recusadas se o setor mudou. */
export async function packagingPdfFile(report, create, title, options) {
  const assertCurrent = beginWorkspaceExport();
  const doc = await create(report, options);
  assertCurrent();
  const file = new File([doc.output('arraybuffer')], report.filename, { type: 'application/pdf' });
  return { file, title, assertCurrent, download: () => { assertCurrent(); downloadBlob(file, file.name); } };
}
