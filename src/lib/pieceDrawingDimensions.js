import { createPinnedLabelOcrWorker } from './pinnedLabelOcrWorker';
const asset = path => new URL(`${import.meta.env.BASE_URL || '/'}ocr/tesseract/${path}`, window.location.origin).href;
export function drawingDimensionReading(text, confidence, axis, dimensions, region) {
  const numbers = [...new Set(String(text || '').split(/\r?\n/).map(line => line.trim()).filter(line => /^\d+(?:[.,]\d+)?(?:\s*mm)?$/i.test(line))
    .map(line => Number(line.replace(/\s*mm$/i, '').replace(',', '.'))).filter(n => n > 0 && n <= 100000))];
  const value = numbers.length === 1 && confidence >= 60 ? numbers[0] : null;
  return { axis, value_mm: value, pcp_mm: dimensions[axis], confidence, source_region: region, text,
    conflict: value !== null && Math.abs(value - dimensions[axis]) > .001, confirmed: false,
    status: value === null ? 'unreadable' : 'candidate' };
}
/** Two bounded dimension strips; OCR loads only bundled assets and never delays the mesh. */
export async function readDrawingDimensions(crops, dimensions, { signal, createOcr = createPinnedLabelOcrWorker, timeoutMs = 30000 } = {}) {
  if (!crops?.length) return [];
  let worker, timer, rejectCancelled;
  const cancel = () => { worker?.terminate(); rejectCancelled(Object.assign(new Error('Leitura de cotas encerrada.'), { name: 'AbortError' })); };
  const cancelled = new Promise((_, reject) => { rejectCancelled = reject; });
  signal?.addEventListener('abort', cancel, { once: true });
  const work = async () => {
    if (signal?.aborted) throw Object.assign(new Error('Leitura encerrada.'), { name: 'AbortError' });
    worker = createOcr({ workerPath: asset('worker.min.js'), corePath: asset('core'), langPath: asset('lang'), cachePath: 'leoflow-ocr-por-v1' });
    await worker.initialize();
    const readings = [];
    for (const crop of crops.slice(0, 2)) {
      const { data } = await worker.recognize(crop.bytes.slice());
      readings.push(drawingDimensionReading(data?.text, data?.confidence || 0, crop.axis, dimensions, crop.region));
    }
    return readings;
  };
  timer = setTimeout(cancel, timeoutMs);
  try { return await Promise.race([work(), cancelled]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); worker?.terminate(); }
}
