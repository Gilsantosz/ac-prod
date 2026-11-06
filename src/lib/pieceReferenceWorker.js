import { analyzeReference } from './pieceReferenceFormats.mjs';
import { decodeMonoBmp } from './pcpDiagram.mjs';

async function texturePreview(file) {
  if (typeof OffscreenCanvas === 'undefined') return null;
  let bitmap, drawable;
  try { bitmap = await createImageBitmap(file); drawable = bitmap; }
  catch {
    const image = decodeMonoBmp(await file.arrayBuffer()); if (!image) return null;
    const raw = new OffscreenCanvas(image.width, image.height), context = raw.getContext('2d');
    const rgba = new Uint8ClampedArray(image.width * image.height * 4);
    for (let i = 0; i < image.mask.length; i++) { const gray = image.mask[i] ? 0 : 255; rgba.set([gray, gray, gray, 255], i * 4); }
    context.putImageData(new ImageData(rgba, image.width, image.height), 0, 0); drawable = raw;
  }
  if (drawable.width * drawable.height > 16000000) { bitmap?.close(); throw new Error('Amostra excede 16 milhões de pixels.'); }
  const ratio = Math.min(1, 256 / Math.max(drawable.width, drawable.height));
  const sample = new OffscreenCanvas(Math.max(1, Math.round(drawable.width * ratio)), Math.max(1, Math.round(drawable.height * ratio)));
  sample.getContext('2d').drawImage(drawable, 0, 0, sample.width, sample.height); bitmap?.close();
  const bytes = new Uint8Array(await (await sample.convertToBlob({ type: 'image/png' })).arrayBuffer());
  if (bytes.length > 120000) return null;
  let binary = ''; for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return `data:image/png;base64,${btoa(binary)}`;
}
self.onmessage = async ({ data: { id, file, context } }) => {
  try {
    const bytes = await file.arrayBuffer();
    let analysis;
    if (context.kind === 'texture') {
      analysis = { kind: 'texture', format: 'image', parser_version: 'piece-reference-1', status: 'review_required', operations: [], warnings: ['Confirme fabricante, padrão, acabamento, escala da amostra e autorização de uso.'] };
      const preview = await texturePreview(file); if (preview) analysis.preview_data_url = preview;
      else analysis.warnings.push('Prévia indisponível. Original preservado.');
    } else analysis = await analyzeReference(bytes, { ...context, name: file.name });
    self.postMessage({ id, analysis });
  } catch (error) { self.postMessage({ id, error: error.message }); }
};
