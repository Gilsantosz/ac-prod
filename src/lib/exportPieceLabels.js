import { code128PrintGeometry, drawCode128Pdf } from './barcodeGenerator';
import { buildPieceLabelData, selectPieceLabels } from './pieceLabelModel';
import { loadPieceLabelSources } from './orderConsultationService';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';
import { pieceLabelDescription, pieceLabelMaterialLines } from './pieceLabelPresentation.mjs';
import { createVectorLabelPage, retainPieceLabelPdf } from './pieceLabelPrint.mjs';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';
import { rowDimensions } from './pcpDiagram.mjs';
import { PIECE_LABEL_FORMAT, pieceLabelPageFormat } from './pieceLabelFormat.mjs';

const measure = n => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const BLACK = [0, 0, 0];
const DETAIL_WIDTH = 65;
const DETAIL_X = 5;
const DIAGRAM_CENTER = 88;

function font(doc, size, bold = false) { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...BLACK); }
function fitText(doc, value, x, y, width, size = 8, bold = false) {
  font(doc, size, bold);
  while (doc.getTextWidth(value) > width && size > 6) { size -= .25; font(doc, size, bold); }
  if (doc.getTextWidth(value) > width) throw new Error(`Um identificador não cabe na etiqueta de ${PIECE_LABEL_FORMAT.label}. Confira o cadastro.`);
  doc.text(value, x, y);
}
function arrow(doc, x1, y1, x2, y2) {
  doc.line(x1, y1, x2, y2);
  const horizontal = y1 === y2, d = .65;
  if (horizontal) {
    doc.line(x1, y1, x1 + d, y1 - d / 2); doc.line(x1, y1, x1 + d, y1 + d / 2);
    doc.line(x2, y2, x2 - d, y2 - d / 2); doc.line(x2, y2, x2 - d, y2 + d / 2);
  } else {
    doc.line(x1, y1, x1 - d / 2, y1 + d); doc.line(x1, y1, x1 + d / 2, y1 + d);
    doc.line(x2, y2, x2 - d / 2, y2 - d); doc.line(x2, y2, x2 + d / 2, y2 - d);
  }
}
function drawDiagram(doc, data) {
  if (data.DESENHO_VETOR) {
    const vector = data.DESENHO_VETOR, scale = Math.min(27 / vector.width, 40 / vector.height);
    const x = 74.5 + (27 - vector.width * scale) / 2, y = 20 + (40 - vector.height * scale) / 2;
    font(doc, 6.5); doc.text('Desenho da peça', DIAGRAM_CENTER, 16, { align: 'center' });
    doc.setFillColor(...BLACK);
    for (const [rx, ry, w, h] of vector.rects) doc.rect(x + rx * scale, y + ry * scale, w * scale, h * scale, 'F');
    const dims = rowDimensions(data.ORIGEM_DESENHO), axis = data.ORIENTACAO_DESENHO;
    const measurements = [0, 1].includes(axis) && dims.every(n => n > 0)
      ? `${measure(dims[axis])} × ${measure(dims[1-axis])} mm`
      : `${measure(data.MEDIDAS_MM.C)} × ${measure(data.MEDIDAS_MM.L)} mm`;
    font(doc, 6.5, true); doc.text(measurements, DIAGRAM_CENTER, 64, { align: 'center' });
    font(doc, 6);
    const edge = data.BORDO_DESENHO;
    doc.text(['detected', 'reviewed'].includes(edge?.status)
      ? `B1: ${Number(edge.meters_per_piece).toLocaleString('pt-BR', { maximumFractionDigits: 5 })} m/peça`
      : 'Bordo: conferir desenho', DIAGRAM_CENTER, 68, { align: 'center' });
    font(doc, 5); doc.text('Desenho sem escala', DIAGRAM_CENTER, 72, { align: 'center' });
    return;
  }
  const { C, L } = data.MEDIDAS_MM;
  // Generated from the canonical piece dimensions, not from a PCP image path.
  const scale = Math.min(26 / C, 34 / L), w = C * scale, h = L * scale;
  const x = 75 + (26 - w) / 2, y = 23 + (34 - h) / 2;
  doc.setDrawColor(...BLACK); doc.setLineWidth(.18); doc.rect(x, y, w, h);
  font(doc, 6.5); doc.text(data.DESENHO, DIAGRAM_CENTER, 16, { align: 'center' });
  arrow(doc, x, y - 1, x + w, y - 1); doc.text(measure(C), x + w / 2, y - 1.7, { align: 'center' });
  arrow(doc, x - 1, y, x - 1, y + h); doc.text(measure(L), x - 1.7, y + h / 2, { angle: 90, align: 'center' });
  font(doc, 5);
  const grain = data.VEIO.toLowerCase();
  if (['horizontal', 'longitudinal', 'x'].includes(grain)) arrow(doc, x + w * .25, y + h / 2, x + w * .75, y + h / 2);
  if (['vertical', 'transversal', 'y'].includes(grain)) arrow(doc, x + w / 2, y + h * .25, x + w / 2, y + h * .75);
  font(doc, 5.5, true); doc.text('DESENHO NÃO OFICIAL', DIAGRAM_CENTER, 64, { align: 'center' });
  font(doc, 5); doc.text(['Esquema pelas medidas.', 'Não substitui o desenho', 'de fabricação.'], DIAGRAM_CENTER, 68, { align: 'center' });
}
function detailBlocks(data) {
  const { C, L, E } = data.MEDIDAS_MM;
  const edges = Object.entries(data.BORDAS).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(' ');
  const material = pieceLabelMaterialLines(data);
  const field = (label, value, presentation = {}) => Object.assign([{ text: `${label}: `, bold: false }, { text: String(value), bold: true }], presentation);
  const pair = (a, b) => [...a, { text: ' | ', bold: false }, ...b];
  const colorLabel = material.lines[0].startsWith(`Material: ${data.MATERIAL} | Cor / cava: `) ? 'Cor / cava' : 'Cor';
  const repeatedProgram = [data.USINAGEM_LADO_A, data.USINAGEM_LADO_B].some(program => program && program === data.MODULO);
  return [
    field('Cliente', data.CLIENTE), field('Ambiente', data.AMBIENTE), field('Peça', pieceLabelDescription(data)),
    pair(field('Material', data.MATERIAL), field(colorLabel, data.COR)),
    ...(material.lines.length > 1 ? [field('Cor da cava', data.CAVA)] : []),
    pair(field('Medidas', `${measure(C)} × ${measure(L)} × ${measure(E)} mm`), field('Qtd.', data.QTD)),
    repeatedProgram ? field('ID PCP', data.ID_PCP) : pair(field('Mód.', data.MODULO), field('ID PCP', data.ID_PCP)),
    field('Roteiro', data.ROTEIRO.join(' - '), { routeSteps: data.ROTEIRO }),
    ...(data.USINAGEM_LADO_A ? [field('Usinagem A', data.USINAGEM_LADO_A, { machiningSide: 'A', program: data.USINAGEM_LADO_A })] : []),
    ...(data.USINAGEM_LADO_B ? [field('Usinagem B', data.USINAGEM_LADO_B, { machiningSide: 'B', program: data.USINAGEM_LADO_B })] : []),
    ...(edges || data.VEIO ? [pair(field('Bordas', edges || 'Não informadas'), field('Veio', data.VEIO || 'Não informado'))] : []),
    ...(data.OBS !== '—' ? [field('Obs.', data.OBS)] : []),
    ...(data.IDENTIFICACAO_INTERNA ? [field('ID interno', data.IDENTIFICACAO_INTERNA)] : []),
  ];
}
function wrapDetailBlock(doc, runs, size) {
  const lines = [{ runs: [], width: 0 }];
  for (const run of runs) {
    font(doc, size, run.bold);
    for (const token of run.text.match(/\s+|\S+/g) || []) {
      const parts = doc.getTextWidth(token) > DETAIL_WIDTH ? doc.splitTextToSize(token, DETAIL_WIDTH) : [token];
      for (const part of parts) {
        let line = lines[lines.length - 1];
        const width = doc.getTextWidth(part);
        if (line.width + width > DETAIL_WIDTH && line.runs.length) { line = { runs: [], width: 0 }; lines.push(line); }
        if (!line.runs.length && !part.trim()) continue;
        const last = line.runs[line.runs.length - 1];
        if (last?.bold === run.bold) last.text += part;
        else line.runs.push({ text: part, bold: run.bold });
        line.width += width;
      }
    }
  }
  return lines.filter(line => line.runs.length);
}
function detailLayout(doc, data) {
  const blocks = detailBlocks(data);
  for (let size = 8; size >= 6; size -= .25) {
    const lines = blocks.flatMap(runs => wrapDetailBlock(doc, runs, size));
    const step = size * .352778 * 1.08;
    if (lines.length * step <= 32) {
      // Keep the existing font, line budget and every following field position.
      // Only replace the route when the numbered steps fit its original space.
      const presented = blocks.flatMap(runs => {
        const original = wrapDetailBlock(doc, runs, size);
        let route = runs.routeSteps && routeLayout(doc, runs.routeSteps, size);
        if (route && route.length > original.length) route = routeLayout(doc, runs.routeSteps, size, { compact: true });
        if (route && route.length <= original.length) return original.map((line, index) => ({ ...line, routeLine: route[index] || { chips: [] } }));
        if (runs.machiningSide && original.length === 1) return [{ ...original[0], machining: { side: runs.machiningSide, program: runs.program } }];
        return original;
      });
      return { lines: presented, step, size };
    }
  }
  throw new Error(`Peça ${data.RASTREABILIDADE || data.ID_PCP}: o texto excede a etiqueta de ${PIECE_LABEL_FORMAT.label}. Confira descrições e observações; nenhum dado foi cortado.`);
}
function routeLayout(doc, steps, size, { compact = false } = {}) {
  if (!steps.length || steps.some(value => /^(?:não informad[oa]|—)$/i.test(String(value).trim()))) return null;
  font(doc, size);
  const rows = [{ header: !compact, chips: [] }];
  let x = compact ? DETAIL_X : DETAIL_X + doc.getTextWidth('Roteiro: ') + .6;
  for (const [index, value] of steps.entries()) {
    const label = String(value);
    font(doc, size, true);
    const numberWidth = Math.max(2.5, doc.getTextWidth(String(index + 1)) + 1);
    const width = numberWidth + doc.getTextWidth(label) + (compact ? .8 : 1.2);
    if (width > DETAIL_WIDTH) return null;
    let row = rows[rows.length - 1];
    if (x + width > DETAIL_X + DETAIL_WIDTH) { row = { chips: [] }; rows.push(row); x = DETAIL_X; }
    row.chips.push({ x, width, numberWidth, number: String(index + 1), label });
    x += width + (compact ? 1.5 : 2);
  }
  return rows;
}
function drawRouteLine(doc, line, y, size, step) {
  const height = step * .88, top = y - step * .72;
  if (line.header) { font(doc, size); doc.text('Roteiro: ', DETAIL_X, y); }
  for (const [index, chip] of line.chips.entries()) {
    doc.setDrawColor(...BLACK); doc.setLineWidth(.16); doc.setFillColor(...BLACK);
    doc.roundedRect(chip.x, top, chip.width, height, .35, .35);
    doc.roundedRect(chip.x, top, chip.numberWidth, height, .35, .35, 'F');
    font(doc, size, true); doc.setTextColor(255, 255, 255);
    doc.text(chip.number, chip.x + chip.numberWidth / 2, y, { align: 'center' });
    font(doc, size, true); doc.text(chip.label, chip.x + chip.numberWidth + .6, y);
    if (index < line.chips.length - 1) {
      const gap = line.chips[index + 1].x - chip.x - chip.width;
      const tip = chip.x + chip.width + gap * .75, mid = top + height / 2;
      doc.line(tip - .65, mid - .4, tip, mid); doc.line(tip, mid, tip - .65, mid + .4);
    }
  }
}
function drawMachiningLine(doc, operation, y, size, step) {
  font(doc, size); const valueX = DETAIL_X + doc.getTextWidth(`Usinagem ${operation.side}: `);
  const sideX = DETAIL_X + doc.getTextWidth('Usinagem '), width = Math.max(2.5, valueX - sideX - .5);
  doc.text('Usinagem ', DETAIL_X, y);
  doc.setFillColor(...BLACK); doc.roundedRect(sideX, y - step * .72, width, step * .88, .35, .35, 'F');
  font(doc, size, true); doc.setTextColor(255, 255, 255); doc.text(operation.side, sideX + width / 2, y, { align: 'center' });
  font(doc, Math.min(size + .5, 9), true);
  if (doc.getTextWidth(operation.program) > DETAIL_X + DETAIL_WIDTH - valueX) font(doc, size, true);
  doc.text(operation.program, valueX, y);
}
function barcode(doc, code, label, x, y, width, height = 12) {
  font(doc, 6.5, true); doc.text(label, x, y - .9);
  if (!code) { font(doc, 6); doc.text(label.includes('rastreabilidade') ? 'Sem etiqueta de rastreio' : 'Não informado', x + width / 2, y + 6, { align: 'center' }); return; }
  drawCode128Pdf(doc, code, { x, y, width, height });
  font(doc, 7, true); doc.text(code, x + width / 2, y + height + 2.4, { align: 'center' });
}
async function preparePieceLabels(labels, { feedOrientation = 'wide' } = {}) {
  if (!labels.length || labels.length > 200) throw new Error('Selecione entre 1 e 200 etiquetas.');
  const { jsPDF } = await import('jspdf');
  const pageFormat = pieceLabelPageFormat(feedOrientation);
  const { width, height, orientation } = pageFormat;
  const { label } = PIECE_LABEL_FORMAT;
  const doc = new jsPDF({ orientation, unit: 'mm', format: [width, height], compress: true, precision: 5 });
  // Preferences such as PickTrayByPDFSize are defined in PDF 1.7. jsPDF's
  // header defaults to 1.3, so declare the catalog version explicitly.
  doc.internal.events.subscribe('putCatalog', () => doc.internal.write('/Version /1.7'));
  doc.viewerPreferences({ PrintScaling: 'None', PickTrayByPDFSize: true, PrintArea: 'MediaBox', PrintClip: 'MediaBox', Duplex: 'Simplex', NumCopies: 1 });
  doc.setProperties({ title: `Leo Flow - Etiquetas ${label}`, author: 'Leo Flow', subject: 'Uma etiqueta por página, em tamanho real e sem rotação adicional' });
  // Preflight every page before allowing any download or print; never partially export.
  const plans = labels.map(data => {
    for (const [code, max] of [[data.USINAGEM, DETAIL_WIDTH], [data.RASTREABILIDADE, DETAIL_WIDTH]]) {
      if (code && code128PrintGeometry(code).width > max) throw new Error(`O código ${code} excede o espaço de barras legíveis na etiqueta de ${label}.`);
    }
    return { details: detailLayout(doc, data) };
  });
  return { doc, plans, pageFormat, feedOrientation };
}
function drawPieceLabel(doc, d, plan) {
  // Keep a real blank border for the Zebra feed/cut tolerance. Do not scale
  // barcode modules or rely on the driver to shrink the PDF to its printhead.
  doc.setDrawColor(140, 145, 150); doc.setLineWidth(.15); doc.roundedRect(4.5, 3, 97, 82, 1.5, 1.5);
  doc.line(5, 12.8, 101, 12.8); doc.line(72, 14, 72, 84.5);
  font(doc, 7); doc.text('Pedido', DETAIL_X, 5.5); doc.text('Seq. PCP', 29, 5.5); doc.text('Lote', 46, 5.5);
  fitText(doc, d.PEDIDO, DETAIL_X, 10.5, 22, 17, true); fitText(doc, d.SEQ_PCP, 29, 10.5, 15, 11, true); fitText(doc, d.LOTE, 46, 10.5, 22, 15, true);
  const [date, time] = d.EMITIDA_EM.split(', ');
  font(doc, 6); doc.text(date, 76, 5.5); doc.text(time || '', 76, 8); doc.text(`Etiqueta ${d.ETIQUETA}`, 76, 10.5);
  plan.details.lines.forEach((line, n) => {
    const y = 15.5 + n * plan.details.step;
    if (line.routeLine) { drawRouteLine(doc, line.routeLine, y, plan.details.size, plan.details.step); return; }
    if (line.machining) { drawMachiningLine(doc, line.machining, y, plan.details.size, plan.details.step); return; }
    let x = DETAIL_X;
    for (const run of line.runs) {
      font(doc, plan.details.size, run.bold);
      doc.text(run.text, x, y);
      x += doc.getTextWidth(run.text);
    }
  });
  drawDiagram(doc, d);
  if (d.DESCRICAO_MEDIDAS_AMBIGUA) {
    font(doc, 5); doc.text(['Descrição com múltiplas', 'medidas; usadas medidas', 'cadastradas da peça.'], DIAGRAM_CENTER, 78, { align: 'center' });
  }
  // The original drawing uses the right column; both barcode quiet zones remain unchanged.
  barcode(doc, d.USINAGEM, 'Código de usinagem', DETAIL_X, 51, DETAIL_WIDTH);
  barcode(doc, d.RASTREABILIDADE, 'Código de rastreabilidade', DETAIL_X, 69, DETAIL_WIDTH);
}
export async function createPieceLabelsPdf(labels, options = {}) {
  const { doc, plans, pageFormat, feedOrientation } = await preparePieceLabels(labels, options);
  for (let i = 0; i < labels.length; i++) {
    if (i > 0) doc.addPage([pageFormat.width, pageFormat.height], pageFormat.orientation);
    if (i % 10 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    if (feedOrientation === 'tall') {
      // Rotate the artwork, never the page or its scale. In compatibility mode jsPDF
      // converts mm coordinates with a top-left origin into points from the bottom.
      const k = doc.internal.scaleFactor;
      doc.saveGraphicsState();
      doc.setCurrentTransformationMatrix(new doc.Matrix(0, -1, 1, 0,
        (PIECE_LABEL_FORMAT.height - pageFormat.height) * k, pageFormat.height * k));
    }
    drawPieceLabel(doc, labels[i], plans[i]);
    if (feedOrientation === 'tall') doc.restoreGraphicsState();
  }
  return doc;
}

export async function createPieceLabelPrintPages(labels, documentRef) {
  const { doc, plans } = await preparePieceLabels(labels);
  const pages = [];
  for (let i = 0; i < labels.length; i++) {
    if (i % 10 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    pages.push(createVectorLabelPage(documentRef, doc, surface => drawPieceLabel(surface, labels[i], plans[i])));
  }
  return pages;
}

export async function exportPieceLabels(input, { start = 1, end, print = false, feedOrientation = 'wide' } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const context = getWorkspaceContext();
  if (context && (context.id !== input.sector?.id || context.generation !== input.sector?.generation)) throw workspaceError();
  const pageFormat = pieceLabelPageFormat(feedOrientation);
  const selection = selectPieceLabels(input, { start, end });
  const filename = selection.filename.replace(`etiquetas-${PIECE_LABEL_FORMAT.width}x${PIECE_LABEL_FORMAT.height}-`, `etiquetas-${pageFormat.width}x${pageFormat.height}-`);
  const viewer = print && typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null;
  try {
    if (print && !viewer) throw new Error('Permita a abertura da nova aba com o PDF para escolher a impressora. Nenhum arquivo foi baixado.');
    if (viewer) { viewer.opener = null; viewer.document.title = `Preparando PDF de etiquetas ${PIECE_LABEL_FORMAT.label}`; viewer.document.body.textContent = 'Preparando PDF com os dados reais das peças…'; }
    const sources = await loadPieceLabelSources(selection.pieces, input.sector.id);
    assertWorkspace();
    const labels = buildPieceLabelData(selection, sources);
    const { warnings } = await loadPieceLabelDrawings(labels, assertWorkspace);
    if (viewer?.closed) throw new Error('A aba do PDF foi fechada. Clique em Imprimir etiquetas novamente.');
    const doc = await createPieceLabelsPdf(labels, { feedOrientation });
    assertWorkspace();
    if (print) {
      if (viewer.closed) throw new Error('A aba do PDF foi fechada. Clique em Imprimir etiquetas novamente.');
      const url = URL.createObjectURL(doc.output('blob'));
      try { viewer.location.replace(url); }
      catch (error) { URL.revokeObjectURL(url); throw error; }
      retainPieceLabelPdf(viewer, url);
      return { records: labels.length, warnings, printed: true, filename, pageFormat };
    }
    doc.save(filename);
    return { records: labels.length, warnings, printed: false, filename, pageFormat };
  } catch (error) { if (viewer && !viewer.closed) viewer.close(); throw error; }
}


