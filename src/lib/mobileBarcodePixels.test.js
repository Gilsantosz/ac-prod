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
function composite(barcodes, vertical = false) {
  const width = vertical ? Math.max(...barcodes.map(image => image.width)) + 80 : barcodes.reduce((sum, image) => sum + image.width, 0) + 180;
  const height = vertical ? barcodes.reduce((sum, image) => sum + image.height, 0) + 180 : Math.max(...barcodes.map(image => image.height)) + 160;
  const data = new Uint8ClampedArray(width * height * 4).fill(255); let cursor = 60;
  for (const image of barcodes) {
    const left = vertical ? 40 : cursor, top = vertical ? cursor : 80;
    for (let y = 0; y < image.height; y += 1) data.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), ((top + y) * width + left) * 4);
    cursor += (vertical ? image.height : image.width) + 60;
  }
  return { width, height, data };
}
function rotate(image) {
  const data = new Uint8ClampedArray(image.data.length);
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) data.set(image.data.subarray((y * image.width + x) * 4, (y * image.width + x + 1) * 4), (x * image.height + image.height - 1 - y) * 4);
  return { data, width: image.height, height: image.width };
}
describe('real barcode algorithm in the isolated photo worker', () => {
  it.each(['0010012989', 'LAT00360661A'])('decodes shared vector label barcode %s without dropping zeros', code => {
    expect(decodeMobileBarcodePixels(barcodePixels(code))).toEqual([code]);
  });
  it('returns no physical match for a blank photo or invalid dimensions', () => {
    expect(decodeMobileBarcodePixels({ data: new Uint8ClampedArray(100 * 100 * 4).fill(255), width: 100, height: 100 })).toEqual([]);
    expect(decodeMobileBarcodePixels({ data: [], width: 2001, height: 2001 })).toEqual([]);
  });
  it.each([0, 1, 2, 3])('returns both complete side-by-side Code128s at quarter-turn %s, preserving every character', turns => {
    let image = composite([barcodePixels('LAT00360661A'), barcodePixels('0010012989')]); for (let i = 0; i < turns; i += 1) image = rotate(image);
    expect(decodeMobileBarcodePixels(image)).toEqual(expect.arrayContaining(['LAT00360661A', '0010012989']));
  });
  it('reads vertically stacked barcodes and streams each checksum-valid result once', () => {
    const found = [];
    expect(decodeMobileBarcodePixels(composite([barcodePixels('LAT00360661A'), barcodePixels('0010012989')], true), { onBarcode: code => found.push(code) })).toEqual(expect.arrayContaining(['LAT00360661A', '0010012989']));
    expect(new Set(found).size).toBe(found.length); expect(found).toHaveLength(2);
  });
  it('honors a bounded decode budget and does not fabricate a match from partial input', () => {
    const image = barcodePixels('0010012989'), width = Math.floor(image.width * 0.55), data = new Uint8ClampedArray(width * image.height * 4);
    for (let y = 0; y < image.height; y += 1) data.set(image.data.subarray(y * image.width * 4, (y * image.width + width) * 4), y * width * 4);
    expect(decodeMobileBarcodePixels({ data, width, height: image.height })).toEqual([]);
    let clock = 0; expect(decodeMobileBarcodePixels(image, { budgetMs: 10, now: () => { clock += 20; return clock; } })).toEqual([]);
  });
});
