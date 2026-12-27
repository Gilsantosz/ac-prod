import { jsPDF } from 'jspdf';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { drawBrandedPdfFooter, drawBrandedPdfHeader } from '@/lib/reportBranding';
import { worstFactor } from '@/lib/oeeMetrics';
import { getUnitLabel } from '@/lib/productionUnitRules';

const M = 14, W = 182;
const INK = [15, 28, 50], MUTED = [92, 105, 124], LINE = [220, 227, 236], PANEL = [246, 249, 252];
const FACTOR = { availability: ['Disponibilidade', [37, 99, 235]], performance: ['Performance', [180, 83, 9]], quality: ['Qualidade', [4, 120, 87]] };
const LOSS = { availability: [76, 154, 255], performance: [245, 166, 35], quality: [225, 56, 80] };

export const pdfPercent = (value) => (Number.isFinite(value) ? `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : 'Sem base');
export const pdfMinutes = (value) => {
  if (!Number.isFinite(value)) return '—';
  const total = Math.round(value);
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)}h${String(total % 60).padStart(2, '0')}`;
};
const amount = (value) => (value == null ? '—' : Math.round(value).toLocaleString('pt-BR'));
// Mesmas faixas da página: 85% é a referência mundial, 60% é o típico da indústria.
const statusColor = (value) => (!Number.isFinite(value) ? MUTED : value >= 85 ? [4, 120, 87] : value >= 60 ? [180, 83, 9] : [190, 40, 40]);

/** Relatório de OEE em PDF, desenhado em vetor: nítido na impressão e sem depender da captura da tela. */
export async function exportOeeReport({ overall, byCell = [], stopsByReason = [], groups = [], methodology = [], meta = {} }, filename = 'relatorio-oee.pdf') {
  const assertExportWorkspace = beginWorkspaceExport();
  const doc = new jsPDF();
  let y = await drawBrandedPdfHeader(doc, { title: meta.title || 'Relatório de OEE', subtitle: meta.subtitle || '', summary: [
    { label: 'Base da conta', value: overall.estimated ? 'Estimada' : 'Registrada' },
    { label: 'Turnos na conta', value: `${overall.comparableGroups ?? byCell.length} de ${overall.totalGroups ?? byCell.length}` },
    { label: 'Tempo planejado', value: pdfMinutes(overall.plannedMinutes) },
  ] });

  const text = (value, x, top, { size = 9, bold = false, color = INK, align = 'left', maxWidth } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color);
    doc.text(Array.isArray(value) ? value : maxWidth ? doc.splitTextToSize(String(value), maxWidth) : String(value), x, top, { align });
  };
  // A largura da quebra depende da fonte em uso: ajusta antes de medir.
  const wrap = (value, width, size = 8.5) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(size); return doc.splitTextToSize(String(value), width); };
  const room = (height) => { if (y + height > 278) { doc.addPage(); y = 20; } };
  const section = (title, hint) => { room(24); text(title, M, y, { size: 12.5, bold: true }); if (hint) text(hint, M, y + 5, { size: 8.5, color: MUTED }); y += hint ? 11 : 7; };
  const bar = (x, top, width, value, color, height = 2.6) => {
    doc.setFillColor(230, 235, 242); doc.roundedRect(x, top, width, height, height / 2, height / 2, 'F');
    const filled = Math.min(1, Math.max(0, (value || 0) / 100)) * width;
    if (filled > height) { doc.setFillColor(...color); doc.roundedRect(x, top, filled, height, height / 2, height / 2, 'F'); }
  };
  const ring = (cx, cy, radius, value, color, thickness) => {
    doc.setLineCap('round'); doc.setLineWidth(thickness);
    const arc = (share, tone) => { doc.setDrawColor(...tone); const steps = Math.max(2, Math.round(share * 90)); for (let i = 0; i < steps; i++) { const a = -Math.PI / 2 + 2 * Math.PI * share * i / steps, b = -Math.PI / 2 + 2 * Math.PI * share * (i + 1) / steps; doc.line(cx + radius * Math.cos(a), cy + radius * Math.sin(a), cx + radius * Math.cos(b), cy + radius * Math.sin(b)); } };
    arc(1, [230, 235, 242]); if (value > 0) arc(Math.min(1, value / 100), color);
    doc.setLineCap('butt'); doc.setLineWidth(0.3);
  };

  // Placar: o anel do OEE e os três fatores que o formam.
  room(48);
  doc.setFillColor(...PANEL); doc.setDrawColor(...LINE); doc.roundedRect(M, y, W, 44, 4, 4, 'FD');
  ring(M + 25, y + 22, 15, overall.oee, statusColor(overall.oee), 4);
  text(pdfPercent(overall.oee), M + 25, y + 23, { size: 13, bold: true, align: 'center' });
  text('OEE', M + 25, y + 28, { size: 8, color: MUTED, align: 'center' });
  Object.entries(FACTOR).forEach(([key, [label, color]], index) => {
    const top = y + 10 + index * 12;
    text(label, M + 52, top, { size: 10, bold: true }); text(pdfPercent(overall[key]), M + W - 8, top, { size: 11, bold: true, align: 'right' });
    bar(M + 52, top + 2.4, W - 60, overall[key], color, 3);
  });
  y += 53;

  if (overall.notes?.length) {
    section('O que foi presumido nesta conta');
    for (const note of overall.notes) { const lines = wrap(note, W - 5); room(lines.length * 4 + 2); doc.setFillColor(...FACTOR.performance[1]); doc.circle(M + 1, y - 1, 0.7, 'F'); text(lines, M + 4, y, { size: 8.5, color: MUTED }); y += lines.length * 4 + 2; }
    y += 5;
  }

  // Cascata do tempo planejado até a peça boa.
  if (overall.losses?.length) {
    section('Para onde foi o tempo', 'Do turno planejado ao tempo que virou peça boa.');
    const planned = overall.plannedMinutes || 1, x0 = M + 58, width = 84;
    let left = 1;
    const rows = [['Tempo planejado', planned, 0, 1, [120, 135, 155], ''], ...overall.losses.map((loss) => { const share = loss.minutes / planned; left -= share; return [loss.label, loss.minutes, Math.max(0, left), share, LOSS[loss.key], '- ']; }),
      ['Virou peça boa', overall.idealGoodMinutes, 0, (overall.idealGoodMinutes || 0) / planned, [4, 120, 87], '']];
    for (const [label, value, start, share, color, sign] of rows) {
      text(label, M, y + 3.6, { size: 9 }); doc.setFillColor(238, 242, 247); doc.rect(x0, y, width, 5, 'F');
      doc.setFillColor(...color); if (share > 0) doc.rect(x0 + start * width, y, Math.max(0.5, share * width), 5, 'F');
      text(`${value > 0.5 ? sign : ''}${pdfMinutes(value)}`, x0 + width + 21, y + 3.6, { size: 9, bold: true, align: 'right' }); text(pdfPercent(share * 100), M + W, y + 3.6, { size: 8.5, color: MUTED, align: 'right' });
      y += 7.6;
    }
    y += 6;
  }

  // Tabela por célula, da que mais perde para a que menos perde.
  section('Por célula', 'Da que mais perde para a que menos perde.');
  const columns = [['Célula', M + 3, 'left'], ['Produzido', M + 72, 'right'], ['Disp.', M + 91, 'right'], ['Perf.', M + 108, 'right'], ['Qual.', M + 125, 'right'], ['OEE', M + 142, 'right'], ['Paradas', M + 160, 'right'], ['Maior perda', M + 163, 'left']];
  const head = () => { doc.setFillColor(...INK); doc.roundedRect(M, y, W, 7.5, 1.5, 1.5, 'F'); columns.forEach(([label, x, align]) => text(label, x, y + 5, { size: 8, bold: true, color: [255, 255, 255], align })); y += 7.5; };
  head();
  byCell.forEach((row, index) => {
    if (y + 8 > 278) { doc.addPage(); y = 20; head(); }
    if (index % 2) { doc.setFillColor(...PANEL); doc.rect(M, y, W, 8, 'F'); }
    const units = [...new Set((row.groups || []).filter((group) => group.available).map((group) => getUnitLabel(group.metric_unit)))], base = y + 5.3;
    text(row.cell, columns[0][1], base, { size: 9, bold: true, maxWidth: 44 });
    text(row.produced == null ? (units.length > 1 ? 'várias unidades' : '—') : `${amount(row.produced)}${units.length === 1 ? ` ${units[0]}` : ''}`, columns[1][1], base, { size: 8.5, align: 'right' });
    ['availability', 'performance', 'quality'].forEach((key, at) => text(pdfPercent(row[key]).replace('Sem base', '—'), columns[2 + at][1], base, { size: 8.5, align: 'right' }));
    text(pdfPercent(row.oee).replace('Sem base', '—'), columns[5][1], base, { size: 9.5, bold: true, color: statusColor(row.oee), align: 'right' });
    text(pdfMinutes(row.downtimeMin ?? null), columns[6][1], base, { size: 8.5, align: 'right' });
    text(row.available === false ? 'Sem base' : worstFactor(row).label, columns[7][1], base, { size: 7.5, color: MUTED });
    y += 8;
  });
  y += 9;

  section('Paradas por motivo', stopsByReason.length ? `${pdfMinutes(stopsByReason.reduce((sum, row) => sum + row.minutes, 0))} registrados na Coleta e em Ocorrências.` : 'Nenhuma parada com duração registrada neste recorte.');
  const top = stopsByReason[0]?.minutes || 1;
  for (const row of stopsByReason.slice(0, 12)) {
    room(9);
    text(row.reason, M, y + 3, { size: 9, bold: true, maxWidth: 66 }); bar(M + 70, y + 0.6, 62, row.minutes / top * 100, LOSS.availability, 3);
    text(`${pdfMinutes(row.minutes)} · ${row.count} ${row.count === 1 ? 'vez' : 'vezes'}`, M + 136, y + 3, { size: 8.5 }); y += 8;
  }
  y += 5;

  const missing = new Map();
  for (const group of groups) if (!group.available && !group.ignored) for (const reason of group.reasons || []) missing.set(reason, new Set([...(missing.get(reason) || []), `${group.cell} (${String(group.shift).replace(' Turno', '')})`]));
  if (missing.size) {
    section('Fora da conta', 'O que falta para estes turnos entrarem no OEE.');
    for (const [reason, places] of missing) { const lines = wrap([...places].join(', '), W - 4); room(8 + lines.length * 4); text(reason, M, y + 2, { size: 9, bold: true, maxWidth: W }); text(lines, M, y + 6.5, { size: 8.5, color: MUTED }); y += 9 + lines.length * 4; }
  }
  if (methodology.length) {
    section('Como a conta é feita');
    for (const rule of methodology) { const lines = wrap(rule, W - 5); room(lines.length * 4 + 2); doc.setFillColor(...FACTOR.availability[1]); doc.circle(M + 1, y - 1, 0.7, 'F'); text(lines, M + 4, y, { size: 8.5, color: MUTED }); y += lines.length * 4 + 2; }
  }

  drawBrandedPdfFooter(doc);
  assertExportWorkspace();
  doc.save(filename);
}
