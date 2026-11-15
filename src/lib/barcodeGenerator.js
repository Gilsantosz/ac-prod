/**
 * AC.Prod MES — Gerador de Código de Barras Code 128 (Subset B / Subset C)
 * Suporte a SVG vetorial, Data URI e Canvas sem dependências externas.
 */

// Padrões de código de barras Code 128 (107 elementos, cada um com 6 barras/espaços de larguras 1..4, exceto STOP com 7)
// Standard symbol widths (0..106); STOP is included exactly once.
// Reference: BWIPP code128 / JsBarcode CODE128 constants.
const CODE128_PATTERNS = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
const START_CODE_B = 104;
const START_CODE_C = 105;
const STOP_CODE = 106;

function escapeXmlText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttribute(value) {
  return escapeXmlText(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Codifica uma string textual para a sequência de valores numéricos Code 128 (Auto B/C)
 */
export function encodeCode128(text) {
  const clean = String(text ?? '').trim();
  if (!clean || !/^[\x20-\x7e]+$/.test(clean)) {
    throw new Error('Código de barras vazio ou com caracteres não suportados pelo Code 128.');
  }
  const firstRun = clean.match(/^\d+/)?.[0].length || 0;
  let subset = firstRun >= 4 && firstRun % 2 === 0 ? 'C' : 'B';
  const codes = [subset === 'C' ? START_CODE_C : START_CODE_B];
  for (let i = 0; i < clean.length;) {
    const run = clean.slice(i).match(/^\d+/)?.[0].length || 0;
    if (subset === 'C') {
      if (run >= 2) { codes.push(Number(clean.slice(i, i + 2))); i += 2; }
      else { codes.push(100); subset = 'B'; }
    } else if (run >= 4 && run % 2 === 0) {
      codes.push(99); subset = 'C';
    } else {
      codes.push(clean.charCodeAt(i) - 32); i += 1;
    }
  }
  const checksum = codes.reduce((sum, code, index) => sum + code * (index || 1), 0) % 103;
  return [...codes, checksum, STOP_CODE];
}

/** Alternating bar/space widths in modules, including a single STOP. */
export function getCode128Modules(text) {
  return encodeCode128(text).map(code => CODE128_PATTERNS[code]).join('');
}

/** Print geometry in mm: 10 mil modules by default, 8 mil minimum, and 10X quiet zones. */
export function code128PrintGeometry(text, { moduleWidth = 0.254, quietModules = 10 } = {}) {
  const modules = getCode128Modules(text);
  const units = [...modules].reduce((sum, value) => sum + Number(value), 0);
  const x = Math.max(0.2032, Number(moduleWidth) || 0.254);
  const quiet = Math.max(10, Number(quietModules) || 10) * x;
  return { modules, moduleWidth: x, quietZone: quiet, width: units * x + 2 * quiet };
}

/** Draw vector rectangles using the selected module width and quiet zones. */
export function drawCode128Pdf(doc, text, { x, y, width, height = 12, moduleWidth } = {}) {
  const geometry = code128PrintGeometry(text, { moduleWidth });
  if (width < geometry.width || height < 12) throw new Error('Espaço insuficiente para imprimir o código de barras legível.');
  doc.setFillColor(255, 255, 255); doc.rect(x, y, width, height, 'F');
  let cursor = x + (width - geometry.width) / 2 + geometry.quietZone;
  // One fill keeps the PDF rasterizer from rounding each narrow bar outward at 203 dpi.
  const style = geometry.moduleWidth < 0.254 ? null : 'F';
  doc.setFillColor(0, 0, 0);
  [...geometry.modules].forEach((units, index) => {
    const barWidth = Number(units) * geometry.moduleWidth;
    if (index % 2 === 0) doc.rect(cursor, y, barWidth, height, style);
    cursor += barWidth;
  });
  if (style === null) doc.fill();
  return geometry;
}

/**
 * Gera string SVG vetorial pura para o Código de Barras
 */
export function generateCode128Svg(text, {
  height = 50,
  barWidth = 2,
  quietZone = 10,
  showText = true,
  fontSize = 12,
  fontFamily = 'monospace'
} = {}) {
  const cleanText = String(text ?? '').trim();
  const elements = [...getCode128Modules(cleanText)].map(Number);
  if (!(barWidth > 0) || !(height > 0)) throw new Error('Dimensões de código de barras inválidas.');
  quietZone = Math.max(Number(quietZone) || 0, 10 * barWidth);

  let x = quietZone;
  let rects = [];
  let isBar = true;

  elements.forEach((widthUnits) => {
    const w = widthUnits * barWidth;
    if (isBar) {
      rects.push(`<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}" fill="#000000" />`);
    }
    x += w;
    isBar = !isBar;
  });

  const totalWidth = x + quietZone;
  const textHeight = showText ? fontSize + 4 : 0;
  const totalSvgHeight = height + textHeight;

  let textSvg = '';
  if (showText) {
    textSvg = `<text x="${(totalWidth / 2).toFixed(2)}" y="${(height + fontSize + 2).toFixed(2)}" text-anchor="middle" font-family="${escapeXmlAttribute(fontFamily)}" font-size="${fontSize}" font-weight="bold" fill="#000000">${escapeXmlText(cleanText)}</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth.toFixed(2)} ${totalSvgHeight.toFixed(2)}" width="${totalWidth.toFixed(2)}" height="${totalSvgHeight.toFixed(2)}">
  <rect width="100%" height="100%" fill="#ffffff" />
  ${rects.join('\n  ')}
  ${textSvg}
</svg>`;
}

/**
 * Retorna Data URI SVG do código de barras
 */
export function generateCode128DataUri(text, options = {}) {
  const svg = generateCode128Svg(text, options);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Desenha o código de barras diretamente em um HTMLCanvasElement
 */
export function renderCode128ToCanvas(canvas, text, options = {}) {
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const svgString = generateCode128Svg(text, options);
  
  const img = new Image();
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  img.onload = () => {
    canvas.width = img.width;
    canvas.height = img.height;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
  };
  img.src = url;
}
