// Adapter for the pinned Tesseract.js 7.0.0 worker protocol. Unlike createWorker's
// initialization Promise, this owns the native Worker before the first fetch.
// Protocol reference: tesseract.js v7.0.0/src/createWorker.js + worker-script/index.js.
let sequence = 0;
const aborted = () => new DOMException('Reconhecimento cancelado.', 'AbortError');
export function createPinnedLabelOcrWorker(options, { WorkerClass = globalThis.Worker } = {}) {
  if (typeof WorkerClass !== 'function') throw new Error('Este navegador não oferece processamento local de texto. Digite a referência.');
  const native = new WorkerClass(options.workerPath);
  const workerId = `leoflow-label-${++sequence}`, pending = new Map();
  let closed = false, jobs = 0;
  const terminate = (cause = aborted()) => {
    if (closed) return;
    closed = true; native.terminate(); native.onmessage = null; native.onerror = null;
    for (const job of pending.values()) job.reject(cause);
    pending.clear();
  };
  native.onerror = event => terminate(new Error(event?.message || 'Falha ao iniciar o leitor local de texto.'));
  native.onmessage = event => {
    const message = event.data;
    if (closed || message?.workerId !== workerId) return;
    if (message.status === 'progress') { options.logger?.(message.data); return; }
    const job = pending.get(message.jobId);
    if (!job || message.action !== job.action) return;
    pending.delete(message.jobId);
    if (message.status === 'resolve') job.resolve({ data: message.data });
    else if (message.status === 'reject') { job.reject(new Error(String(message.data || 'Falha no reconhecimento local.').slice(0, 500))); terminate(); }
    else terminate(new Error('Resposta incompatível do leitor local de texto.'));
  };
  const request = (action, payload, transfer = []) => {
    if (closed) return Promise.reject(aborted());
    const jobId = `label-job-${++jobs}`;
    return new Promise((resolve, reject) => {
      pending.set(jobId, { resolve, reject, action });
      try { native.postMessage({ workerId, jobId, action, payload }, transfer); }
      catch (cause) { pending.delete(jobId); reject(cause); terminate(); }
    });
  };
  return {
    terminate,
    async initialize() {
      await request('load', { options: { lstmOnly: true, corePath: options.corePath, logging: false } });
      await request('loadLanguage', { langs: 'por', options: { langPath: options.langPath, cachePath: options.cachePath, cacheMethod: options.cacheMethod || 'write', gzip: true, lstmOnly: true } });
      await request('initialize', { langs: 'por', oem: 1, config: {} });
    },
    recognize(bytes) {
      if (!(bytes instanceof Uint8Array) || !bytes.byteLength) return Promise.reject(new Error('Imagem de texto inválida.'));
      return request('recognize', { image: bytes, options: {}, output: { text: true } }, [bytes.buffer]);
    },
  };
}

