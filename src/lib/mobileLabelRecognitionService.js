import { assertPiecePhoto, MOBILE_PHOTO_MAX_PIXELS, parsePieceLabelText } from './mobilePieceRecognition.mjs';
import { createPinnedLabelOcrWorker } from './pinnedLabelOcrWorker';
import { decodeMobilePhotoBarcodes } from './mobilePhotoBarcode';

const abortError = () => new DOMException('Reconhecimento cancelado.', 'AbortError');
const assertActive = signal => { if (signal?.aborted) throw abortError(); };
const asset = path => new URL(`${import.meta.env.BASE_URL || '/'}ocr/tesseract/${path}`, window.location.origin).href;

/** All photo pixels remain in this browser. Only static, same-origin OCR assets are fetched. */
export function createMobileLabelRecognizer({
  createOcr = createPinnedLabelOcrWorker,
  decodeBarcodes = decodeMobilePhotoBarcodes,
} = {}) {
  let worker = null;
  let disposed = false;
  let busy = false;
  let cancelCurrent = null;
  const dispose = () => {
    disposed = true;
    cancelCurrent?.();
    void worker?.terminate();
    worker = null;
  };
  return {
    dispose,
    async recognize(file, { signal, onProgress = () => {}, onBarcodes = () => {}, preferMeasures = false } = {}) {
      assertPiecePhoto(file);
      if (disposed) throw abortError();
      if (busy) throw new Error('Aguarde o reconhecimento atual ou cancele a leitura.');
      busy = true;
      const workController = new AbortController();
      const workSignal = workController.signal;
      let bitmap = null, url = null, image = null, canvas = null, rejectImage;
      let rejectAbort;
      const cancelled = new Promise((_, reject) => { rejectAbort = reject; });
      const cancel = () => { workController.abort(); void worker?.terminate(); worker = null; rejectImage?.(abortError()); rejectAbort(abortError()); };
      cancelCurrent = cancel;
      signal?.addEventListener('abort', cancel, { once: true });
      const active = () => { assertActive(signal); assertActive(workSignal); if (disposed) throw abortError(); };
      const work = async () => {
        active();
        // Decode a bounded local canvas, rather than passing arbitrary user URLs to OCR.
        if (typeof createImageBitmap === 'function') {
          try { bitmap = await createImageBitmap(file); }
          catch { active(); /* Some mobile browsers expose this API but reject otherwise valid photos. */ }
          if (bitmap && (disposed || signal?.aborted)) bitmap.close?.();
        }
        if (!bitmap) {
          active(); url = URL.createObjectURL(file); image = new Image();
          await new Promise((resolve, reject) => { rejectImage = reject; image.onload = resolve; image.onerror = () => reject(new Error('Não foi possível abrir esta foto. Use JPG ou PNG.')); image.src = url; });
        }
        active();
        const source = bitmap || image, width = source.width, height = source.height;
        if (!width || !height || width * height > MOBILE_PHOTO_MAX_PIXELS) throw new Error('A foto excede 24 megapixels. Recorte a etiqueta e tente novamente.');
        const scale = Math.min(1, 2000 / Math.max(width, height));
        canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Este navegador não conseguiu preparar a imagem.');
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        onProgress(preferMeasures ? 'Preparando a leitura das medidas…' : 'Procurando códigos de barras na foto…');
        const decoded = preferMeasures ? { barcodes: [], timedOut: false } : await decodeBarcodes(canvas, { signal: workSignal, budgetMs: 3000 });
        const barcodes = decoded.barcodes;
        active(); if (barcodes.length) onBarcodes(barcodes.slice(0, 8));
        onProgress(preferMeasures ? 'Lendo as medidas neste aparelho…' : 'Lendo o texto da etiqueta neste aparelho…');
        let text = '', warning = decoded.timedOut ? 'A leitura de barras excedeu o tempo disponível; confira as referências extraídas do texto.' : '';
        try {
          const encoded = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível preparar a imagem para texto.')), 'image/png'));
          for (let attempt = 0; attempt < 2; attempt++) {
            active();
            worker = createOcr({
              workerPath: asset('worker.min.js'), corePath: asset(attempt ? 'core/tesseract-core-lstm.wasm.js' : 'core'), langPath: asset('lang'),
              cachePath: 'leoflow-ocr-por-v2', cacheMethod: attempt ? 'none' : 'write',
              logger: message => { if (!disposed && !signal?.aborted && message.status === 'recognizing text') onProgress(`Lendo texto… ${Math.round((message.progress || 0) * 100)}%`); },
            });
            try {
              await worker.initialize(); active();
              // A previous attempt may have transferred its buffer to a worker.
              const bytes = new Uint8Array(await encoded.arrayBuffer()); active();
              const result = await worker.recognize(bytes); active(); text = result?.data?.text || ''; break;
            } catch (cause) {
              active(); await worker?.terminate(); worker = null;
              if (attempt) throw cause;
              onProgress('Tentando a leitura compatível com este aparelho…');
            }
          }
        } catch (error) {
          active();
          if (!barcodes.length) throw new Error('Não foi possível ler o texto. Confira a conexão para carregar o leitor, recorte a etiqueta ou digite a referência.');
          warning = 'O código de barras foi lido, mas o texto não. Confira a referência antes da busca.';
        }
        active();
        return { ...parsePieceLabelText(text, { measureOnly: preferMeasures }), barcodes: barcodes.slice(0, 8), warning };
      };
      try { return await Promise.race([work(), cancelled]); }
      finally {
        signal?.removeEventListener('abort', cancel); cancelCurrent = null; busy = false;
        await worker?.terminate(); worker = null;
        bitmap?.close?.(); if (url) URL.revokeObjectURL(url);
        if (canvas) { canvas.width = 0; canvas.height = 0; }
      }
    },
  };
}

