const aborted = () => new DOMException('Leitura cancelada.', 'AbortError');
/** A synchronous barcode engine is isolated from the UI and can be killed even while decoding. */
export function decodeMobilePhotoBarcodes(canvas, { signal, budgetMs = 3000,
  createWorker = () => new Worker(new URL('./mobilePhotoBarcode.worker.js', import.meta.url), { type: 'module' }),
} = {}) {
  if (signal?.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    let worker = null, timer, finished = false;
    const collected = new Set();
    const finish = (result, error) => {
      if (finished) return;
      finished = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel); worker?.terminate();
      if (error) reject(error); else resolve(result);
    };
    const cancel = () => finish(null, aborted());
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => finish({ barcodes: [...collected], timedOut: true }), budgetMs);
    try {
      worker = createWorker();
      worker.onmessage = event => {
        const values = event.data?.barcodes;
        if (!Array.isArray(values) || values.some(code => typeof code !== 'string' || code.length > 120)) { finish({ barcodes: [...collected], timedOut: false }); return; }
        for (const code of values) if (code && collected.size < 8) collected.add(code);
        if (event.data?.done !== false) finish({ barcodes: [...collected], timedOut: false });
      };
      worker.onerror = () => finish({ barcodes: [...collected], timedOut: false });
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      worker.postMessage({ data: pixels.data, width: canvas.width, height: canvas.height }, [pixels.data.buffer]);
    } catch { finish({ barcodes: [], timedOut: false }); }
  });
}
