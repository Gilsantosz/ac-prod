const aborted = () => new DOMException('Leitura cancelada.', 'AbortError');
/** A synchronous barcode engine is isolated from the UI and can be killed even while decoding. */
export function decodeMobilePhotoBarcodes(canvas, { signal, budgetMs = 3000,
  createWorker = () => new Worker(new URL('./mobilePhotoBarcode.worker.js', import.meta.url), { type: 'module' }),
} = {}) {
  if (signal?.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    let worker = null, timer, finished = false;
    const finish = (result, error) => {
      if (finished) return;
      finished = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel); worker?.terminate();
      if (error) reject(error); else resolve(result);
    };
    const cancel = () => finish(null, aborted());
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => finish({ barcodes: [], timedOut: true }), budgetMs);
    try {
      worker = createWorker();
      worker.onmessage = event => {
        const values = event.data?.barcodes;
        if (!Array.isArray(values) || values.some(code => typeof code !== 'string' || code.length > 120)) { finish({ barcodes: [], timedOut: false }); return; }
        finish({ barcodes: [...new Set(values)].slice(0, 8), timedOut: false });
      };
      worker.onerror = () => finish({ barcodes: [], timedOut: false });
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      worker.postMessage({ data: pixels.data, width: canvas.width, height: canvas.height }, [pixels.data.buffer]);
    } catch { finish({ barcodes: [], timedOut: false }); }
  });
}
