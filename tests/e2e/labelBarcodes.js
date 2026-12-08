import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } = require('@zxing/library');

// Peça fictícia (mesmos dados sintéticos dos testes de etiqueta).
export const SYNTHETIC_PIECE = { id: 'piece', is_active: true, traceability_code: '09907876', machining_code: 'SOR03.000019541', piece_name: 'Frente Sorrento',
  length: 560, width: 169, thickness: 18, material: 'MDF GIANDUIA TRAMA 2F 2750X1840X18MM', color: 'COR CAVA GIANDUIA TRAMA',
  quantity: 1, customer_name: 'Cliente Árvore', general_lot_code: '15587', order_number: '143364', route_steps: ['cut', 'edge', 'cnc'], completed_steps: [] };

/** Gira a imagem do rolo em pé de volta para a horizontal. */
export function rotate({ width, height, bits }) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = bits[y * width + x];
  return { width: height, height: width, bits: out };
}

/** Lê os Code 128 de uma imagem de 1 bit (1 = preto), em faixas horizontais. */
export function readBarcodes({ width, height, bits }, stripHeight = 60) {
  const found = new Set();
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]], [DecodeHintType.TRY_HARDER, true]]);
  for (let top = 0; top + stripHeight <= height; top += Math.round(stripHeight / 3)) {
    for (const [x0, x1] of [[0, width], [0, width >> 1], [width >> 1, width]]) {
      const w = x1 - x0, h = stripHeight, lum = new Uint8ClampedArray(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lum[y * w + x] = bits[(top + y) * width + x0 + x] ? 0 : 255;
      try {
        const reader = new MultiFormatReader(); reader.setHints(hints);
        found.add(reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, w, h)))).getText());
      } catch { /* faixa sem código */ }
    }
  }
  return [...found].sort();
}
