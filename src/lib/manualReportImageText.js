import { assertPiecePhoto, MOBILE_PHOTO_MAX_PIXELS } from './mobilePieceRecognition.mjs';
import { createPinnedLabelOcrWorker } from './pinnedLabelOcrWorker';

const abortError = () => new DOMException('Leitura cancelada.', 'AbortError');
const asset = path => new URL(`${import.meta.env.BASE_URL || '/'}ocr/tesseract/${path}`, window.location.origin).href;

/** Photo bytes stay local; the OCR worker loads only bundled, same-origin assets. */
export async function readManualReportImage(file, { signal, onProgress = () => {}, createOcr = createPinnedLabelOcrWorker, timeoutMs = 60000 } = {}) {
  assertPiecePhoto(file);
  if (signal?.aborted) throw abortError();
  let worker, bitmap, image, imageUrl, canvas, cancelled, rejectDecode, rejectCancel;
  const stopWorker = () => { void worker?.terminate(); worker = null; };
  const interrupted = new Promise((_, reject) => { rejectCancel = reject; });
  const cancel = error => { cancelled = error; stopWorker(); rejectDecode?.(error); rejectCancel(error); };
  const onAbort = () => cancel(abortError());
  const active = () => { if (cancelled || signal?.aborted) throw cancelled || abortError(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => cancel(new Error('A leitura demorou mais de um minuto. Recorte a imagem ou cole a mensagem.')), timeoutMs);
  const recognize = async () => {
    onProgress('Preparando imagem neste aparelho…');
    if (typeof createImageBitmap === 'function') {
      try { bitmap = await createImageBitmap(file); }
      catch { active(); }
      if (bitmap && (cancelled || signal?.aborted)) { bitmap.close?.(); active(); }
    }
    if (!bitmap) {
      active(); imageUrl = URL.createObjectURL(file); image = new Image();
      await new Promise((resolve, reject) => { rejectDecode = reject; image.onload = resolve; image.onerror = () => reject(new Error('Não foi possível abrir a imagem. Use JPG ou PNG.')); image.src = imageUrl; });
    }
    active();
    const source = bitmap || image;
    if (!source.width || !source.height || source.width * source.height > MOBILE_PHOTO_MAX_PIXELS) throw new Error('Use uma imagem de até 24 megapixels. Recorte somente o relatório.');
    const scale = Math.min(1, 2400 / Math.max(source.width, source.height));
    canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(source.width * scale)); canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Este navegador não conseguiu preparar a imagem. Cole a mensagem.');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const encoded = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível preparar o relatório.')), 'image/png'));
    active();
    const bytes = new Uint8Array(await encoded.arrayBuffer()); active();
    onProgress('Carregando o leitor local de texto…');
    worker = createOcr({ workerPath: asset('worker.min.js'), corePath: asset('core'), langPath: asset('lang'), cachePath: 'leoflow-ocr-por-v1',
      logger: message => { if (!cancelled && message.status === 'recognizing text') onProgress(`Lendo produção… ${Math.round((message.progress || 0) * 100)}%`); } });
    await worker.initialize(); active();
    const result = await worker.recognize(bytes); active();
    const text = result?.data?.text?.trim();
    if (!text) throw new Error('Nenhum texto foi lido. Use uma imagem mais nítida ou cole a mensagem.');
    return text;
  };
  try { return await Promise.race([recognize(), interrupted]); }
  finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
    stopWorker(); bitmap?.close?.();
    if (image) { image.onload = null; image.onerror = null; image.src = ''; }
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
