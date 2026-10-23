import { BinaryBitmap, HybridBinarizer, MultiFormatReader, RGBLuminanceSource, BarcodeFormat, DecodeHintType } from '@zxing/library';
export function decodeMobileBarcodePixels({ data, width, height }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 4_000_000 || data?.length !== width * height * 4) return [];
  const gray = new Uint8ClampedArray(width * height);
  for (let index = 0; index < gray.length; index += 1) gray[index] = (data[index * 4] + 2 * data[index * 4 + 1] + data[index * 4 + 2]) / 4;
  const reader = new MultiFormatReader();
  reader.setHints(new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX]], [DecodeHintType.TRY_HARDER, true]]));
  try { const result = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray, width, height)))); return result?.getText() ? [result.getText()] : []; }
  catch { return []; }
  finally { reader.reset(); }
}
