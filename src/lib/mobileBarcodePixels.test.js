import { describe, expect, it } from 'vitest';
import { generateCode128Svg } from './barcodeGenerator';
import { decodeMobileBarcodePixels } from './mobileBarcodePixels.mjs';
function barcodePixels(code) {
  const svg = new DOMParser().parseFromString(generateCode128Svg(code, { height: 70, barWidth: 3, showText: false }), 'image/svg+xml').documentElement;
  const width = Number(svg.getAttribute('width')), height = Number(svg.getAttribute('height'));
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const rect of svg.querySelectorAll('rect[fill="#000000"]')) {
    const left = Number(rect.getAttribute('x')), right = left + Number(rect.getAttribute('width'));
    for (let y = 0; y < height; y += 1) for (let x = left; x < right; x += 1) { const at = (y * width + x) * 4; data[at] = 0; data[at + 1] = 0; data[at + 2] = 0; }
  }
  return { data, width, height };
}
describe('real barcode algorithm in the isolated photo worker', () => {
  it.each(['0010012989', 'LAT00360661A'])('decodes shared vector label barcode %s without dropping zeros', code => {
    expect(decodeMobileBarcodePixels(barcodePixels(code))).toEqual([code]);
  });
  it('returns no physical match for a blank photo or invalid dimensions', () => {
    expect(decodeMobileBarcodePixels({ data: new Uint8ClampedArray(100 * 100 * 4).fill(255), width: 100, height: 100 })).toEqual([]);
    expect(decodeMobileBarcodePixels({ data: [], width: 2001, height: 2001 })).toEqual([]);
  });
});
