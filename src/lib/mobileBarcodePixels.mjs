import { BinaryBitmap, HybridBinarizer, Code128Reader, MultiFormatReader, RGBLuminanceSource, BarcodeFormat, DecodeHintType } from '@zxing/library';

const MAX_PIXELS = 4_000_000;
const FORMATS = [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX];
const rotateFace = (gray, width, height) => {
  const rotated = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rotated[x * height + height - 1 - y] = gray[y * width + x];
  return { gray: rotated, width: height, height: width };
};
const regions = (width, height) => {
  const left = Math.ceil(width * 0.65), top = Math.ceil(height * 0.65), right = Math.floor(width * 0.35), bottom = Math.floor(height * 0.35);
  return [[0, 0, width, height], [0, 0, left, height], [right, 0, width - right, height],
    [0, 0, width, top], [0, bottom, width, height - bottom], [0, 0, left, top], [right, 0, width - right, top],
    [0, bottom, left, height - bottom], [right, bottom, width - right, height - bottom]];
};

/** Bounded real decodes in overlapping regions, in both axes. Never infer, truncate or repair a code. */
export function decodeMobileBarcodePixels({ data, width, height }, { onBarcode = () => {}, budgetMs = 2200, now = () => performance.now() } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS || data?.length !== width * height * 4) return [];
  const gray = new Uint8ClampedArray(width * height);
  for (let index = 0; index < gray.length; index += 1) gray[index] = (data[index * 4] + 2 * data[index * 4 + 1] + data[index * 4 + 2]) / 4;
  const reader = new Code128Reader(), found = new Set(), started = now();
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, FORMATS], [DecodeHintType.TRY_HARDER, true]]);
  let face = { gray, width, height };
  for (let axis = 0; axis < 2; axis += 1) {
    const queue = regions(face.width, face.height), visited = new Set();
    for (let attempt = 0; attempt < queue.length && attempt < 24; attempt += 1) {
      const [left, top, regionWidth, regionHeight] = queue[attempt], regionKey = queue[attempt].join(':');
      if (visited.has(regionKey)) continue;
      visited.add(regionKey);
      if (now() - started >= budgetMs || found.size >= 8) return [...found];
      if (regionWidth < 24 || regionHeight < 8) continue;
      // White padding supplies an exterior quiet zone when the complete bars touch a photo edge.
      // Missing bars remain undecodable; padding never reconstructs barcode data.
      const pad = 24, paddedWidth = regionWidth + pad * 2, paddedHeight = regionHeight + pad * 2;
      const pixels = new Uint8ClampedArray(paddedWidth * paddedHeight).fill(255);
      for (let y = 0; y < regionHeight; y += 1) pixels.set(face.gray.subarray((top + y) * face.width + left, (top + y) * face.width + left + regionWidth), (y + pad) * paddedWidth + pad);
      try {
        const result = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, paddedWidth, paddedHeight))), hints);
        const code = result?.getText();
        if (code && code.length <= 120 && !found.has(code)) { found.add(code); onBarcode(code); }
        // A partial neighbouring barcode can confuse the first start-pattern search.
        // Split beyond an actually decoded symbol, rather than assuming equal label columns.
        const xs = (result?.getResultPoints?.() || []).map(point => point.getX()).filter(Number.isFinite);
        if (xs.length > 1) {
          const stopIndex = result.getRawBytes?.()?.indexOf(106);
          const moduleWidth = stopIndex > 0 ? (Math.max(...xs) - Math.min(...xs)) / (11 * stopIndex) : 3;
          const endMargin = Math.ceil(moduleWidth * 8); // Include the complete Code 128 start/stop patterns beyond their centre points.
          const before = Math.floor(Math.min(...xs) - pad - endMargin), after = Math.ceil(Math.max(...xs) - pad + endMargin);
          if (before > 48 && before < regionWidth - 24) queue.push([left, top, before, regionHeight]);
          if (after > 24 && regionWidth - after > 48) queue.push([left + after, top, regionWidth - after, regionHeight]);
        }
      } catch { /* A region without a complete, checksum-valid barcode is not a match. */ }
      finally { reader.reset(); }
    }
    if (axis === 0 && now() - started < budgetMs) face = rotateFace(gray, width, height);
  }
  // Other supported symbologies retain a bounded full-image fallback. Code 128
  // regional passes above avoid repeatedly running matrix detectors on every strip.
  if (now() - started < budgetMs) {
    const fallback = new MultiFormatReader();
    fallback.setHints(hints);
    try {
      const result = fallback.decodeWithState(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray, width, height))));
      const code = result?.getText();
      if (code && code.length <= 120 && !found.has(code)) { found.add(code); onBarcode(code); }
    } catch { /* No additional complete barcode. */ }
    finally { fallback.reset(); }
  }
  return [...found];
}
