import { PIECE_LABEL_FORMAT, pieceLabelPageFormat } from '../pieceLabelFormat.mjs';

const mmPerPoint = 25.4 / 72;
const CANVAS_FONT = 'LeoFlow Arial Black Raster';
const rgb = values => `rgb(${values.join(',')})`;
const loadedFonts = new WeakMap();

/** Arial Black do próprio documento (o mesmo do PDF), registrada para o canvas. */
export async function loadPieceLabelCanvasFont(metrics, documentRef = globalThis.document) {
  const fonts = documentRef?.fonts;
  if (!fonts || typeof FontFace === 'undefined') throw new Error('Este navegador não consegue desenhar a etiqueta para a impressora.');
  if (loadedFonts.has(fonts)) return loadedFonts.get(fonts);
  const base64 = metrics.getFileFromVFS('AriBlk.TTF');
  const promise = new FontFace(CANVAS_FONT, `url(data:font/ttf;base64,${base64})`, { weight: '900', style: 'normal' }).load()
    .then(face => { fonts.add(face); return face; });
  loadedFonts.set(fonts, promise);
  try { return await promise; } catch (error) { loadedFonts.delete(fonts); throw error; }
}

/**
 * Desenha uma etiqueta num canvas de `dotsPerMm` pontos por milímetro e devolve
 * a imagem de 1 bit (1 = ponto preto). Usa a mesma rotina de desenho do PDF e
 * da prévia, por meio da mesma "surface" (setFont, text, rect, line…).
 * Retângulos cheios (barras e desenhos) caem em pontos inteiros: as barras do
 * Code 128 não ficam com larguras desiguais.
 */
export function renderRasterLabel(documentRef, metrics, draw, { feedOrientation = 'wide', dotsPerMm = 8 } = {}) {
  const page = pieceLabelPageFormat(feedOrientation);
  const width = Math.round(page.width * dotsPerMm);
  const height = Math.round(page.height * dotsPerMm);
  const canvas = documentRef.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Este navegador não consegue desenhar a etiqueta para a impressora.');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height);
  // Mesmo giro do PDF no rolo de 90 × 105 mm: (x, y) da arte → (90 − y, x) na página.
  const base = feedOrientation === 'tall'
    ? () => ctx.setTransform(0, 1, -1, 0, PIECE_LABEL_FORMAT.height * dotsPerMm, 0)
    : () => ctx.setTransform(1, 0, 0, 1, 0, 0);
  base();
  const d = value => value * dotsPerMm;
  let size = 8, ink = 'rgb(0,0,0)', fill = 'rgb(0,0,0)', stroke = 'rgb(0,0,0)', lineWidth = .2;
  const snappedRect = (x, y, w, h) => {
    const x0 = Math.round(d(x)), y0 = Math.round(d(y));
    const x1 = Math.round(d(x + w)), y1 = Math.round(d(y + h));
    ctx.fillStyle = fill;
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  };
  const strokeShape = path => {
    ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1, d(lineWidth)); ctx.lineCap = 'butt';
    ctx.beginPath(); path(); ctx.stroke();
  };
  const surface = {
    setFont(name, style) { metrics.setFont(name, style); },
    setFontSize(value) { metrics.setFontSize(value); size = value; },
    getTextWidth(value) { return metrics.getTextWidth(value); },
    splitTextToSize(value, w) { return metrics.splitTextToSize(value, w); },
    setTextColor(...values) { ink = rgb(values); },
    setFillColor(...values) { fill = rgb(values); },
    setDrawColor(...values) { stroke = rgb(values); },
    setLineWidth(value) { lineWidth = value; },
    line(x1, y1, x2, y2) { strokeShape(() => { ctx.moveTo(d(x1), d(y1)); ctx.lineTo(d(x2), d(y2)); }); },
    rect(x, y, w, h, style) {
      if (style === 'F' || style === null) { snappedRect(x, y, w, h); return; }
      if (style?.includes('F')) snappedRect(x, y, w, h);
      strokeShape(() => ctx.rect(d(x), d(y), d(w), d(h)));
    },
    fill() {},
    roundedRect(x, y, w, h, rx, ry, style) {
      const path = () => ctx.roundRect(d(x), d(y), d(w), d(h), d(Math.min(rx, ry)));
      if (style?.includes('F')) { ctx.fillStyle = fill; ctx.beginPath(); path(); ctx.fill(); }
      if (style !== 'F') strokeShape(path);
    },
    text(value, x, y, options = {}) {
      const rows = Array.isArray(value) ? value : [value];
      rows.forEach((row, index) => {
        const text = String(row);
        if (!text) return;
        const baseline = y + index * size * mmPerPoint * (options.lineHeightFactor ?? 1.15);
        ctx.font = `900 ${d(size * mmPerPoint)}px "${CANVAS_FONT}"`;
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = ink;
        const measured = ctx.measureText(text).width;
        const target = d(metrics.getTextWidth(text));
        const scale = measured > 0 && target > 0 ? target / measured : 1;
        const start = options.align === 'center' ? -measured / 2 : options.align === 'right' ? -measured : 0;
        ctx.save();
        ctx.translate(d(x), d(baseline));
        if (options.angle) ctx.rotate(-options.angle * Math.PI / 180);
        ctx.scale(scale, 1);
        ctx.fillText(text, start, 0);
        ctx.restore();
      });
    },
  };
  draw(surface);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height);
  const bits = new Uint8Array(width * height);
  for (let i = 0; i < bits.length; i += 1) {
    const o = i * 4;
    // Luminância < 50%: ponto preto. O fundo é branco opaco.
    bits[i] = (data[o] * 299 + data[o + 1] * 587 + data[o + 2] * 114) / 1000 < 128 ? 1 : 0;
  }
  return { width, height, bits };
}
