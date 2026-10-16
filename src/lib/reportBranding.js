import { loadCompanyLogoDataUrl, normalizeReportImage } from '@/lib/brandAssets';
import { buildRawCsv, escapeCsvCell } from '@/lib/reports/reportDataUtils';

export const REPORT_BRAND = {
  company: 'Leo Madeiras',
  system: 'Leo Flow',
  primary: [0, 82, 45],
  yellow: [255, 237, 0],
  ink: [15, 28, 70],
  muted: [100, 116, 139],
  border: [184, 211, 240],
};

const reportDates = new WeakMap();

export const loadLeoLogoDataUrl = loadCompanyLogoDataUrl;

export async function drawBrandedPdfHeader(doc, {
  title,
  subtitle = '',
  summary = [],
  generatedAt = new Date(),
  logoDataUrl,
} = {}) {
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  reportDates.set(doc, generatedAt instanceof Date ? generatedAt : new Date(generatedAt));
  let logo = null;
  try {
    logo = normalizeReportImage(logoDataUrl === undefined ? await loadLeoLogoDataUrl() : logoDataUrl);
  } catch (error) {
    console.warn('[report-pdf] Falha na marca opcional; preservando o relatório.', error?.message);
  }

  doc.setFillColor(...REPORT_BRAND.primary);
  doc.roundedRect(margin, 10, pageW - margin * 2, 28, 4, 4, 'F');

  if (logo) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.8);
      doc.roundedRect(margin + 4, 13, 22, 22, 3.5, 3.5, 'FD');
      doc.addImage(logo.dataUrl, logo.pdfFormat, margin + 5, 14, 20, 20);
    } catch (error) {
      // Branding must not interrupt data export; company name remains in the header.
      console.warn('[report-pdf] Imagem da marca inválida; preservando o relatório.', error?.message);
    }
  }

  doc.setTextColor(...REPORT_BRAND.yellow);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(REPORT_BRAND.company, margin + 30, 21);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`${REPORT_BRAND.system} - Relatórios Industriais`, margin + 30, 28);

  doc.setDrawColor(220, 238, 225); doc.setLineWidth(0.3);
  doc.line(pageW - 48, 14, pageW - 48, 34);
  doc.setFontSize(8.5);
  doc.text(['Forte', 'Simples', 'Juntos'], pageW - 42, 19);

  let y = 48;
  doc.setTextColor(...REPORT_BRAND.ink);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  const titleLines = doc.splitTextToSize(title || 'Relatório Industrial', pageW - margin * 2);
  doc.text(titleLines, margin, y);

  y += Math.max(7, titleLines.length * 7);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...REPORT_BRAND.muted);
  if (subtitle) {
    const subtitleLines = doc.splitTextToSize(String(subtitle), pageW - margin * 2);
    doc.text(subtitleLines, margin, y);
    y += Math.max(5, subtitleLines.length * 5);
  }
  const generatedDate = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  const dateLabel = (Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate).toLocaleString('pt-BR');
  const cards = [{ label: 'Gerado em', value: dateLabel }, ...summary.filter(row => row?.label)];
  const columns = Math.min(3, cards.length), cardW = (pageW - margin * 2) / columns;
  for (let index = 0; index < cards.length; index += columns) {
    const group = cards.slice(index, index + columns);
    doc.setFontSize(9); doc.setFont('helvetica', 'bold');
    const wrapped = group.map(card => doc.splitTextToSize(String(card.value ?? ''), cardW - 10));
    const height = Math.max(20, ...wrapped.map(lines => 11 + lines.length * 4.5));
    doc.setDrawColor(...REPORT_BRAND.border); doc.setFillColor(242, 249, 253);
    doc.roundedRect(margin, y, pageW - margin * 2, height, 2.5, 2.5, 'FD');
    group.forEach((card, col) => {
      const x = margin + col * cardW;
      if (col) doc.line(x, y + 4, x, y + height - 4);
      doc.setFontSize(7.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...REPORT_BRAND.muted);
      doc.text(String(card.label), x + 4, y + 6, { maxWidth: cardW - 8 });
      doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...REPORT_BRAND.primary);
      doc.text(wrapped[col], x + 4, y + 12);
    });
    y += height + 3;
  }
  y += 4;

  doc.setTextColor(...REPORT_BRAND.ink);
  return y;
}

export function drawBrandedPdfFooter(doc) {
  const pageCount = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(...REPORT_BRAND.border);
    doc.line(14, pageH - 13, pageW - 14, pageH - 13);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5);
    doc.setTextColor(...REPORT_BRAND.muted);
    doc.text(`${REPORT_BRAND.company} - ${REPORT_BRAND.system}`, 14, pageH - 8);
    doc.text('Relatórios Industriais | Controle | Rastreabilidade | Qualidade', 14, pageH - 4);
    doc.text(`Pagina ${i}/${pageCount}`, pageW * 0.68, pageH - 8, { align: 'center' });
    const date = reportDates.get(doc);
    if (date && !Number.isNaN(date.getTime())) doc.text(date.toLocaleString('pt-BR'), pageW * 0.68, pageH - 4, { align: 'center' });
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...REPORT_BRAND.ink);
    doc.text('Madeira que transforma.', pageW - 14, pageH - 7, { align: 'right' });
    doc.setDrawColor(...REPORT_BRAND.yellow); doc.line(pageW - 46, pageH - 4, pageW - 14, pageH - 4);
  }
}

export function escapeCsv(value, delimiter = ';') {
  return escapeCsvCell(value, delimiter);
}

export function buildBrandedCsv({ columns = [], rows = [], delimiter = ';' }) {
  // Compatibilidade para consumidores legados: CSV representa somente dados brutos.
  return buildRawCsv({ columns, rows, delimiter, includeBom: true });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  try {
    document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    // Safari/installed PWAs can consume the URL after the click handler returns.
    // Revoking it synchronously can cancel the download before it starts.
    const cleanup = setTimeout(() => URL.revokeObjectURL(url), 60_000);
    cleanup?.unref?.();
  }
}
