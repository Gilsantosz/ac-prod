const SVG_NS = 'http://www.w3.org/2000/svg';
const mmPerPoint = 25.4 / 72;
const rgb = values => `rgb(${values.join(',')})`;

/** Draw the same validated label using native SVG, without a PDF viewer or raster image. */
export function createVectorLabelPage(documentRef, metrics, draw) {
  const svg = documentRef.createElementNS(SVG_NS, 'svg');
  svg.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns', SVG_NS);
  appendPieceLabelFont(documentRef, svg, metrics);
  const { width, height } = PIECE_LABEL_FORMAT;
  for (const [key, value] of Object.entries({ viewBox: `0 0 ${width} ${height}`, width: `${width}mm`, height: `${height}mm` })) svg.setAttribute(key, value);
  let size = 8, weight = 'normal', ink = 'rgb(0,0,0)', fill = 'rgb(0,0,0)', stroke = 'rgb(0,0,0)', lineWidth = .2;
  let filledRects = null;
  const flushRects = () => {
    if (!filledRects) return;
    const node = documentRef.createElementNS(SVG_NS, 'path');
    node.setAttribute('fill', filledRects.fill); node.setAttribute('d', filledRects.paths.join(' '));
    node.setAttribute('shape-rendering', 'crispEdges');
    svg.appendChild(node); filledRects = null;
  };
  const add = (name, attributes) => {
    flushRects();
    const node = documentRef.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    svg.appendChild(node); return node;
  };
  const shape = style => ({ fill: style?.includes('F') ? fill : 'none', stroke: style === 'F' ? 'none' : stroke, 'stroke-width': lineWidth });
  add('rect', { x: 0, y: 0, width, height, fill: 'white' });
  const surface = {
    setFont(name, style) { metrics.setFont(name, style); weight = '900'; },
    setFontSize(value) { metrics.setFontSize(value); size = value; },
    getTextWidth(value) { return metrics.getTextWidth(value); },
    splitTextToSize(value, width) { return metrics.splitTextToSize(value, width); },
    setTextColor(...values) { ink = rgb(values); },
    setFillColor(...values) { fill = rgb(values); },
    setDrawColor(...values) { stroke = rgb(values); },
    setLineWidth(value) { lineWidth = value; },
    line(x1, y1, x2, y2) { add('line', { x1, y1, x2, y2, stroke, 'stroke-width': lineWidth }); },
    rect(x, y, width, height, style) {
      if (style !== 'F' && style !== null) { add('rect', { x, y, width, height, ...shape(style) }); return; }
      if (filledRects && filledRects.fill !== fill) flushRects();
      filledRects ??= { fill, paths: [] };
      filledRects.paths.push(`M${x} ${y}h${width}v${height}h${-width}Z`);
    },
    fill: flushRects,
    roundedRect(x, y, width, height, rx, ry, style) { add('rect', { x, y, width, height, rx, ry, ...shape(style) }); },
    text(value, x, y, options = {}) {
      const rows = Array.isArray(value) ? value : [value];
      rows.forEach((row, index) => {
        const baseline = y + index * size * mmPerPoint * (options.lineHeightFactor ?? 1.15);
        const node = add('text', { x, y: baseline, fill: ink, 'font-family': PIECE_LABEL_FONT_CSS, 'xml:space': 'preserve',
          'font-size': size * mmPerPoint, 'font-weight': weight,
          'text-anchor': options.align === 'center' ? 'middle' : options.align === 'right' ? 'end' : 'start' });
        const width = metrics.getTextWidth(String(row));
        if (width > 0) { node.setAttribute('textLength', String(width)); node.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
        if (options.angle) node.setAttribute('transform', `rotate(${-options.angle} ${x} ${baseline})`);
        node.textContent = String(row);
      });
    },
  };
  draw(surface);
  flushRects();
  return svg;
}

/** Keep the native PDF usable for a long print selection; release only when its tab closes.
 * Revoking after an arbitrary timeout can invalidate a large label job before printing.
 */
export function retainPieceLabelPdf(viewer, url, urlApi = URL) {
  const timer = setInterval(() => {
    if (!viewer.closed) return;
    clearInterval(timer);
    urlApi.revokeObjectURL(url);
  }, 1000);
  timer?.unref?.();
}

/** Legacy SVG print surface retained for compatibility; production labels use the PDF viewer. */
export async function openPieceLabelPrintDialog(viewer, pages, assertWorkspace) {
  if (viewer.closed) throw new Error('A janela de impressão foi fechada. Clique em Imprimir etiquetas novamente.');
  assertWorkspace();
  const doc = viewer.document;
  const { width, height, label } = PIECE_LABEL_FORMAT;
  const title = doc.createElement('title'); title.textContent = `Etiquetas ${label}`;
  const style = doc.createElement('style');
  // Absolute physical dimensions avoid a responsive preview or default A4 box
  // shrinking the label. The artwork is already horizontal; never rotate it.
  style.textContent = `@page{size:${width}mm ${height}mm;margin:0;page-orientation:upright}
    html,body{margin:0;padding:0;background:white}
    .label-page{box-sizing:border-box;width:${width}mm;height:${height}mm;margin:0;padding:0;break-inside:avoid;break-after:page;page-break-after:always}
    .label-page:last-child{break-after:auto;page-break-after:auto}
    .label-page svg{display:block;width:${width}mm;height:${height}mm;max-width:none;max-height:none;transform:none}
    .print-tools{padding:16px;font:14px Arial,sans-serif;background:#f3f4f6}
    .print-tools button{padding:10px 16px;cursor:pointer}
    @media print{html,body{width:${width}mm;min-width:${width}mm}.print-tools{display:none!important}.label-page,.label-page svg{width:${width}mm!important;height:${height}mm!important;max-width:none!important;transform:none!important;zoom:1}}`;
  doc.head.replaceChildren(title, style);
  const tools = doc.createElement('div'); tools.className = 'print-tools';
  const note = doc.createElement('p'); note.textContent = `Na Zebra, selecione papel de ${width} mm de largura × ${height} mm de altura. A etiqueta já está horizontal: use escala 100%, margens Nenhuma e sem cabeçalhos/rodapés, ajuste à página ou rotação adicional no driver. O navegador não altera o cadastro do papel na impressora.`;
  const button = doc.createElement('button'); button.textContent = 'Escolher impressora / Imprimir';
  tools.append(note, button);
  const wrappers = pages.map(svg => { const page = doc.createElement('section'); page.className = 'label-page'; page.appendChild(svg); return page; });
  doc.body.replaceChildren(tools, ...wrappers);
  const requestPrint = () => {
    assertWorkspace();
    if (viewer.closed) throw new Error('A janela de impressão foi fechada. Clique em Imprimir etiquetas novamente.');
    viewer.focus(); viewer.print();
  };
  button.addEventListener('click', () => {
    try { requestPrint(); }
    catch (error) { const message = doc.createElement('p'); message.textContent = error.message; doc.body.replaceChildren(message); }
  });
  await doc.fonts?.ready;
  requestPrint();
}
import { PIECE_LABEL_FORMAT } from './pieceLabelFormat.mjs';
import { appendPieceLabelFont, PIECE_LABEL_FONT_CSS } from './pieceLabelFont.mjs';


