import { code128PrintGeometry, drawCode128Pdf } from './barcodeGenerator';
import { buildPieceLabelData, selectPieceLabels } from './pieceLabelModel';
import { attachPcpOrderLoadCodes } from './pcpOrderLoadService';
import { loadPieceLabelSources } from './orderConsultationService';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';
import { pieceLabelDescription, pieceLabelMaterialLines } from './pieceLabelPresentation.mjs';
import { createVectorLabelPage, retainPieceLabelPdf } from './pieceLabelPrint.mjs';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';
import { rowDimensions } from './pcpDiagram.mjs';
import { PIECE_LABEL_FORMAT, pieceLabelPageFormat } from './pieceLabelFormat.mjs';
import { registerPieceLabelFont, PIECE_LABEL_FONT } from './pieceLabelFont.mjs';

const measure = n => n === null || n === undefined ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const BLACK = [0, 0, 0];
const DETAIL_WIDTH = 65;
const DETAIL_X = 5;
const DIAGRAM_CENTER = 87.5;

function font(doc, size) { doc.setFont(PIECE_LABEL_FONT, 'bold'); doc.setFontSize(size); doc.setTextColor(...BLACK); }
function fitText(doc, value, x, y, width, size = 8, bold = false) {
  font(doc, size, bold);
  while (doc.getTextWidth(value) > width && size > 6) { size -= .25; font(doc, size, bold); }
  if (doc.getTextWidth(value) > width) {
    font(doc, 7);
    const rows = /\s/.test(value) ? doc.splitTextToSize(value, width) : [];
    if (rows.length === 2) { doc.text(rows, x, y - 2.5, { lineHeightFactor: 1 }); return; }
    throw new Error(`Um identificador não cabe na etiqueta de ${PIECE_LABEL_FORMAT.label}. Confira o cadastro.`);
  }
  doc.text(value, x, y);
}
function fitTextCentered(doc, value, x, y, width, size) {
  font(doc, size);
  while (doc.getTextWidth(value) > width && size > 6.5) { size -= .25; font(doc, size); }
  if (doc.getTextWidth(value) > width) throw new Error(`Uma medida ou código não cabe na etiqueta de ${PIECE_LABEL_FORMAT.label}. Confira o cadastro.`);
  doc.text(value, x, y, { align: 'center' });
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
  const dual = Boolean(data.USINAGEM_LADO_A && data.USINAGEM_LADO_B) || data.DOCUMENTO_CSV;
  const measurementY = dual ? 46.8 : 64;
  if (data.DESENHO_VETOR) {
    const availableHeight = dual ? 30.5 : 47, top = 14;
    const vector = data.DESENHO_VETOR, scale = Math.min(28 / vector.width, availableHeight / vector.height);
    const x = 73.5 + (28 - vector.width * scale) / 2, y = top + (availableHeight - vector.height * scale) / 2;
    doc.setFillColor(...BLACK);
    for (const [rx, ry, w, h] of vector.rects) doc.rect(x + rx * scale, y + ry * scale, w * scale, h * scale, 'F');
    const dims = rowDimensions(data.ORIGEM_DESENHO), axis = data.ORIENTACAO_DESENHO;
    const measurements = [0, 1].includes(axis) && dims.every(n => n > 0)
      ? `${measure(dims[axis])} × ${measure(dims[1-axis])} mm`
      : `${measure(data.MEDIDAS_MM.C)} × ${measure(data.MEDIDAS_MM.L)} mm`;
    fitTextCentered(doc, measurements, DIAGRAM_CENTER, measurementY, 28, 8);
    return;
  }
  const { C, L } = data.MEDIDAS_MM;
  if (data.DOCUMENTO_CSV && !(C > 0 && L > 0)) {
    doc.setDrawColor(...BLACK); doc.setLineWidth(.18); doc.rect(78, 22, 20, 15);
    fitTextCentered(doc, 'Esquema ilustrativo', DIAGRAM_CENTER, 42, 28, 6.5);
    fitTextCentered(doc, 'Medidas a conferir', DIAGRAM_CENTER, 46, 28, 6.5);
    return;
  }
  // Generated from the canonical piece dimensions, not from a PCP image path.
  const availableHeight = dual ? 22 : 34, top = dual ? 20 : 23;
  const scale = Math.min(22.5 / C, availableHeight / L), w = C * scale, h = L * scale;
  const x = 78.5 + (22.5 - w) / 2, y = top + (availableHeight - h) / 2;
  doc.setDrawColor(...BLACK); doc.setLineWidth(.18); doc.rect(x, y, w, h);
  font(doc, 8);
  arrow(doc, x, y - 1, x + w, y - 1); doc.text(measure(C), x + w / 2, y - 1.7, { align: 'center' });
  arrow(doc, x - 1, y, x - 1, y + h); doc.text(measure(L), x - 1.7, y + h / 2, { angle: 90, align: 'center' });
  const grain = data.VEIO.toLowerCase();
  if (['horizontal', 'longitudinal', 'x'].includes(grain)) arrow(doc, x + w * .25, y + h / 2, x + w * .75, y + h / 2);
  if (['vertical', 'transversal', 'y'].includes(grain)) arrow(doc, x + w / 2, y + h * .25, x + w / 2, y + h * .75);
  fitTextCentered(doc, `${measure(C)} × ${measure(L)} mm`, DIAGRAM_CENTER, measurementY, 27, 8);
}
function machiningBarcodes(data) {
  const a = data.USINAGEM_LADO_A, b = data.USINAGEM_LADO_B;
  if (a && b) return [
    { code: a, label: 'Código de usinagem A', x: 5, width: 47.5 },
    { code: b, label: 'Código de usinagem B', x: 54, width: 47.5 },
  ];
  return [{ code: a || b || data.USINAGEM, label: `Código de usinagem${a ? ' A' : b ? ' B' : ''}`, x: DETAIL_X, width: DETAIL_WIDTH }];
}
function traceabilityBarcode(code) {
  const joinery = code?.startsWith('MARCENARIA-');
  const width = joinery ? PIECE_LABEL_FORMAT.width - 2 * DETAIL_X : DETAIL_WIDTH;
  const geometry = joinery ? code128PrintGeometry(code) : null;
  // Round down the module width to leave the complete symbol and its quiet zones inside the print area.
  const moduleWidth = geometry && geometry.width > width
    ? Math.floor(1000 * width * geometry.moduleWidth / geometry.width) / 1000
    : undefined;
  return { code, label: 'Código de rastreabilidade', x: DETAIL_X, y: 69, width, moduleWidth };
}
function detailBlocks(data) {
  const { C, L, E } = data.MEDIDAS_MM;
  const edges = Object.entries(data.BORDAS).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(' ');
  const material = pieceLabelMaterialLines(data);
  const field = (label, value) => [{ text: `${label}: `, bold: true }, { text: String(value), bold: true }];
  const pair = (a, b) => [...a, { text: ' | ', bold: true }, ...b];
  const colorLabel = material.lines[0].startsWith(`Material: ${data.MATERIAL} | Cor / cava: `) ? 'Cor / cava' : 'Cor';
  const repeatedProgram = [data.USINAGEM_LADO_A, data.USINAGEM_LADO_B].some(program => program && program === data.MODULO);
  return [
    field('Cliente', data.CLIENTE), field('Ambiente', data.AMBIENTE), field('Peça', pieceLabelDescription(data)),
    pair(field('Material', data.MATERIAL), field(colorLabel, data.COR)),
    ...(material.lines.length > 1 ? [field('Cor da cava', data.CAVA)] : []),
    pair(field('Medidas', `${measure(C)} × ${measure(L)} × ${measure(E)} mm`), field('Qtd.', data.QTD)),
    repeatedProgram ? field('ID PCP', data.ID_PCP) : pair(field('Mód.', data.MODULO), field('ID PCP', data.ID_PCP)),
    field('Roteiro', data.ROTEIRO.join(' - ')),
    ...(data.USINAGEM_LADO_A ? [field('Usinagem A', data.USINAGEM_LADO_A)] : []),
    ...(data.USINAGEM_LADO_B ? [field('Usinagem B', data.USINAGEM_LADO_B)] : []),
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
function detailLayout(doc, data, headerOffset) {
  const blocks = detailBlocks(data);
  for (let size = 9; size >= 6.5; size -= .25) {
    const lines = blocks.flatMap(runs => wrapDetailBlock(doc, runs, size));
    const step = size * .352778 * 1.03;
    if (lines.length * step <= 32 - headerOffset) return { lines, step, size };
  }
  throw new Error(`Peça ${data.RASTREABILIDADE || data.ID_PCP}: o texto excede a etiqueta de ${PIECE_LABEL_FORMAT.label}. Confira descrições e observações; nenhum dado foi cortado.`);
}
function barcode(doc, { code, label, x, y, width, moduleWidth }) {
  const height = 12;
  font(doc, 7.25, true); doc.text(label, x, y - .9);
  if (!code) { font(doc, 7); doc.text(label.includes('rastreabilidade') ? 'Sem etiqueta de rastreio' : 'Não informado', x + width / 2, y + 6, { align: 'center' }); return; }
  drawCode128Pdf(doc, code, { x, y, width, height, moduleWidth });
  fitTextCentered(doc, code, x + width / 2, y + height + 2.4, width, 8);
}

async function preparePieceLabels(labels, { feedOrientation = 'wide' } = {}) {
  if (!labels.length || labels.length > 200) throw new Error('Selecione entre 1 e 200 etiquetas.');
  const { jsPDF } = await import('jspdf');
  const pageFormat = pieceLabelPageFormat(feedOrientation);
  const { width, height, orientation } = pageFormat;
  const { label } = PIECE_LABEL_FORMAT;
  const doc = new jsPDF({ orientation, unit: 'mm', format: [width, height], compress: true, precision: 5 });
  await registerPieceLabelFont(doc);
  // Preferences such as PickTrayByPDFSize are defined in PDF 1.7. jsPDF's
  // header defaults to 1.3, so declare the catalog version explicitly.
  doc.internal.events.subscribe('putCatalog', () => doc.internal.write('/Version /1.7'));
  doc.viewerPreferences({ PrintScaling: 'None', PickTrayByPDFSize: true, PrintArea: 'MediaBox', PrintClip: 'MediaBox', Duplex: 'Simplex', NumCopies: 1 });
  doc.setProperties({ title: `Leo Flow - Etiquetas ${label}`, author: 'Leo Flow', subject: 'Uma etiqueta por página, em tamanho real e sem rotação adicional' });
  // Preflight every page before allowing any download or print; never partially export.
  const plans = labels.map(data => {
    const barcodes = [...machiningBarcodes(data).map(item => ({ ...item, y: 51 })), traceabilityBarcode(data.RASTREABILIDADE)];
    for (const { code, width, moduleWidth } of barcodes) {
      if (code && code128PrintGeometry(code, { moduleWidth }).width > width) throw new Error(`O código ${code} excede o espaço de barras legíveis na etiqueta de ${label}.`);
    }
    const referenceLines = data.DOCUMENTO_CSV ? ['ETIQUETA DO PRODUTO INFORMADO NO CSV',
      `Item: ${data.ITEM_ORIGEM}`, `Arquivo: ${data.ARQUIVO_ORIGEM} · Linha: ${data.LINHA_ORIGEM}`,
      'Sem código de coleta ou programa de usinagem.', 'Esquema ilustrativo · conferir medidas e projeto.']
      .flatMap(value => { font(doc, 8); return doc.splitTextToSize(value, 96); }) : [];
    if (referenceLines.length > 10) throw new Error('A origem do CSV excede o espaço da etiqueta. Nenhuma informação foi cortada.');
    font(doc, 6);
    const longLoad = data.CARGA && doc.getTextWidth(data.CARGA) > 19;
    const loadLines = longLoad ? doc.splitTextToSize(`Carga: ${data.CARGA}`, DETAIL_WIDTH) : [];
    const headerOffset = loadLines.length * 2.4;
    return { details: detailLayout(doc, data, headerOffset), referenceLines, loadLines, headerOffset, barcodes };
  });
  return { doc, plans, pageFormat, feedOrientation };
}
function drawPieceLabel(doc, d, plan) {
  // Leave the cut/feed margins blank: no printed frame or decorative dividers.
  font(doc, 7.5);
  doc.text('Pedido', DETAIL_X, 5.5);
  doc.text('Lote', d.CARGA ? 33 : 44, 5.5);
  fitText(doc, d.PEDIDO, DETAIL_X, 10.5, d.CARGA ? 26 : 36, d.CARGA ? 15 : 18.5, true);
  fitText(doc, d.LOTE, d.CARGA ? 33 : 44, 10.5, d.CARGA ? 19 : 28, d.CARGA ? 14.5 : 17.5, true);
  if (plan.loadLines.length) {
    font(doc, 6);
    plan.loadLines.forEach((line, index) => doc.text(line, DETAIL_X, 13.1 + index * 2.4));
  } else if (d.CARGA) {
    font(doc, 7.5); doc.text('Carga', 54, 5.5);
    fitText(doc, d.CARGA, 54, 10.5, 19, 14.5, true);
  }
  const [date, time] = d.EMITIDA_EM.split(', ');
  fitText(doc, date, 76, 5.5, 25, 6.5); fitText(doc, time || '', 76, 8, 25, 6.5); fitText(doc, `Etiqueta ${d.ETIQUETA}`, 76, 10.5, 25, 6.5);
  plan.details.lines.forEach((line, n) => {
    let x = DETAIL_X;
    for (const run of line.runs) {
      font(doc, plan.details.size, run.bold);
      doc.text(run.text, x, 15.5 + plan.headerOffset + n * plan.details.step);
      x += doc.getTextWidth(run.text);
    }
  });
  drawDiagram(doc, d);
  if (d.DOCUMENTO_CSV) {
    font(doc, 8); doc.text(plan.referenceLines, DETAIL_X, 54, { lineHeightFactor: 1.18 });
    return;
  }
  for (const item of plan.barcodes) barcode(doc, item);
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

/** Módulo do Code 128 em pontos inteiros da impressora (2 pontos = 0,25 mm a 203 dpi), quando cabe. */
function dotAlignedModule(item, dotsPerMm) {
  if (!item.code) return item.moduleWidth;
  const base = item.moduleWidth ?? 0.254;
  const moduleWidth = Math.max(2, Math.round(base * dotsPerMm)) / dotsPerMm;
  return code128PrintGeometry(item.code, { moduleWidth }).width <= item.width ? moduleWidth : item.moduleWidth;
}

/**
 * Mesma etiqueta do PDF, desenhada ponto a ponto para a Zebra (impressão direta).
 * Devolve uma imagem de 1 bit por etiqueta, já no sentido do papel escolhido.
 */
export async function createPieceLabelBitmaps(labels, { feedOrientation = 'wide', dotsPerMm = 8, documentRef = globalThis.document } = {}) {
  const [{ renderRasterLabel, loadPieceLabelCanvasFont }, { doc, plans }] = await Promise.all([
    import('./labelPrinting/rasterLabelSurface.js'),
    preparePieceLabels(labels, { feedOrientation }),
  ]);
  await loadPieceLabelCanvasFont(doc, documentRef);
  const bitmaps = [];
  for (let i = 0; i < labels.length; i++) {
    if (i % 10 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    const plan = { ...plans[i], barcodes: plans[i].barcodes.map(item => ({ ...item, moduleWidth: dotAlignedModule(item, dotsPerMm) })) };
    bitmaps.push(renderRasterLabel(documentRef, doc, surface => drawPieceLabel(surface, labels[i], plan), { feedOrientation, dotsPerMm }));
  }
  return bitmaps;
}

/**
 * Etiqueta de teste da estação: moldura a 2 mm da borda, régua a cada 10 mm e
 * um Code 128 com módulo de 2 pontos. Não usa dados de peça nem grava histórico.
 */
export async function createPrinterTestBitmap({ feedOrientation = 'wide', printerName = '', dotsPerMm = 8, documentRef = globalThis.document, now = new Date() } = {}) {
  const [{ renderRasterLabel, loadPieceLabelCanvasFont }, { doc, draw }] = await Promise.all([
    import('./labelPrinting/rasterLabelSurface.js'),
    printerTestArtwork({ feedOrientation, printerName, moduleWidth: 2 / dotsPerMm, now }),
  ]);
  await loadPieceLabelCanvasFont(doc, documentRef);
  return renderRasterLabel(documentRef, doc, draw, { feedOrientation, dotsPerMm });
}

/** A mesma etiqueta de teste em SVG vetorial, para a impressão automática do Chrome. */
export async function createPrinterTestPage({ feedOrientation = 'wide', printerName = '', documentRef = globalThis.document, now = new Date() } = {}) {
  // Módulo de 0,254 mm, o mesmo das etiquetas vetoriais (2 pontos a 203 dpi).
  const { doc, draw } = await printerTestArtwork({ feedOrientation, printerName, moduleWidth: 0.254, now });
  return createVectorLabelPage(documentRef, doc, draw);
}

async function printerTestArtwork({ feedOrientation, printerName, moduleWidth, now }) {
  const { jsPDF } = await import('jspdf');
  const { width, height } = PIECE_LABEL_FORMAT;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [width, height] });
  await registerPieceLabelFont(doc);
  const emitted = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(now);
  const code = 'LEOFLOW-TESTE-105X90';
  return { doc, draw: surface => {
    surface.setDrawColor(...BLACK); surface.setLineWidth(.3);
    surface.rect(2, 2, width - 4, height - 4);
    for (let x = 10; x < width; x += 10) surface.line(x, 2, x, x % 50 === 0 ? 7 : 5);
    for (let y = 10; y < height; y += 10) surface.line(2, y, y % 50 === 0 ? 7 : 5, y);
    font(surface, 7);
    for (const x of [50, 100]) surface.text(`${x}`, x, 10, { align: 'center' });
    surface.text('50', 9, 51.5);
    fitTextCentered(surface, 'Teste de impressão LeoFlow', width / 2, 24, 90, 15);
    fitTextCentered(surface, `Etiqueta ${PIECE_LABEL_FORMAT.label} · rolo ${feedOrientation === 'tall' ? 'em pé (90 × 105)' : 'deitado (105 × 90)'}`, width / 2, 32, 90, 9);
    if (printerName) fitTextCentered(surface, printerName, width / 2, 38.5, 90, 8);
    fitTextCentered(surface, emitted, width / 2, 44, 90, 8);
    fitTextCentered(surface, 'A moldura deve ficar inteira, a 2 mm das bordas.', width / 2, 51, 90, 7.5);
    drawCode128Pdf(surface, code, { x: 10, y: 58, width: 85, height: 14, moduleWidth });
    fitTextCentered(surface, code, width / 2, 76.5, 85, 8);
  } };
}

export async function exportPieceLabels(input, { start = 1, end, print = false, feedOrientation = 'wide', allowDocumentedReferences = false, referenceMeasurements = {}, viewer: reservedViewer } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const context = getWorkspaceContext();
  if (context && (context.id !== input.sector?.id || context.generation !== input.sector?.generation)) throw workspaceError();
  const pageFormat = pieceLabelPageFormat(feedOrientation);
  const selection = selectPieceLabels(input, { start, end, allowDocumentedReferences, referenceMeasurements });
  const filename = selection.filename.replace(`etiquetas-${PIECE_LABEL_FORMAT.width}x${PIECE_LABEL_FORMAT.height}-`, `etiquetas-${pageFormat.width}x${pageFormat.height}-`);
  const viewer = print ? reservedViewer === undefined
    ? typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null
    : reservedViewer : null;
  try {
    if (print && !viewer) throw new Error('Permita a abertura da nova aba com o PDF para escolher a impressora. Nenhum arquivo foi baixado.');
    if (viewer) { viewer.opener = null; viewer.document.title = `Preparando PDF de etiquetas ${PIECE_LABEL_FORMAT.label}`; viewer.document.body.textContent = 'Preparando PDF com os dados reais das peças…'; }
    const [sources, pieces] = await Promise.all([
      loadPieceLabelSources(selection.pieces.filter(piece => !piece.is_documented_missing), input.sector.id),
      input.includePcpOrderLoads ? attachPcpOrderLoadCodes(selection.pieces) : selection.pieces,
    ]);
    assertWorkspace();
    const labels = buildPieceLabelData({ ...selection, pieces }, sources);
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


