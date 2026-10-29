import { prepareExternalCsv, externalCsvMappingKey, externalCsvValidation } from './externalCsvProcessing.mjs';

const abortError = () => new DOMException('Conferência do CSV cancelada.', 'AbortError');
const defaultWorker = () => typeof Worker === 'undefined' ? null : new Worker(new URL('../workers/externalCsv.worker.js', import.meta.url), { type: 'module' });

/** One CPU worker per tab; no upload/network serialization between independent
 * batches. Original bytes and validated mappings are weakly held by File/parsed
 * identities, so reopening UI or confirming does not read and parse twice. */
export function createExternalCsvProcessor({ createWorker = defaultWorker, timeoutMs = 15000,
  yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)) } = {}) {
  const files = new WeakMap(), validations = new WeakMap(), queue = [];
  let worker = null, unavailable = false, active = null, sequence = 0, idleTimer;
  const stop = () => { clearTimeout(idleTimer); worker?.terminate(); worker = null; };
  const finish = (task, error, result) => {
    if (active !== task) return;
    clearTimeout(task.timer); active = null;
    if (error) task.reject(error); else task.resolve(result);
    pump();
  };
  const fallback = task => Promise.resolve().then(yieldControl).then(() => task.kind === 'parse'
    ? prepareExternalCsv(task.buffer) : externalCsvValidation(task.parsed, task.mapping))
    .then(result => finish(task, null, result), error => finish(task, error));
  function pump() {
    clearTimeout(idleTimer);
    if (active) return;
    if (!queue.length) { if (worker) idleTimer = setTimeout(stop, 30000); return; }
    const task = active = queue.shift();
    if (!worker && !unavailable) {
      try { worker = createWorker(); } catch { unavailable = true; }
      if (!worker) unavailable = true;
      else {
        const current = worker;
        worker.onmessage = ({ data }) => {
          if (worker !== current || active?.id !== data.id) return;
          finish(active, data.error ? new Error(data.error) : null, data.result);
        };
        worker.onerror = event => {
          if (worker !== current || !active) return;
          event?.preventDefault?.();
          // A transferred input cannot be reused after a worker crash. Reject
          // this read so selecting/confirming can retry original immutable bytes.
          const failed = active; unavailable = true; stop();
          finish(failed, new Error('Não foi possível conferir o CSV. Selecione o arquivo novamente.'));
        };
      }
    }
    task.timer = setTimeout(() => {
      if (active !== task) return;
      stop(); finish(task, new Error('O CSV demorou além do limite. Selecione o arquivo novamente.'));
    }, timeoutMs);
    if (!worker) { fallback(task); return; }
    try {
      const { resolve: _resolve, reject: _reject, timer: _timer, ...input } = task;
      worker.postMessage(input, task.kind === 'parse' ? [task.buffer] : []);
    } catch {
      unavailable = true; stop();
      // A synchronous clone failure does not detach its input.
      fallback(task);
    }
  }
  const run = input => new Promise((resolve, reject) => { queue.push({ ...input, id: ++sequence, resolve, reject }); pump(); });
  const remember = (parsed, mapping, result) => {
    const cache = validations.get(parsed) || new Map(), key = externalCsvMappingKey(mapping);
    cache.delete(key); cache.set(key, result);
    while (cache.size > 2) cache.delete(cache.keys().next().value);
    validations.set(parsed, cache); return result;
  };
  return {
    read(file) {
      if (!files.has(file)) {
        const result = Promise.resolve().then(() => file.arrayBuffer()).then(buffer => {
          if (!buffer?.byteLength || buffer.byteLength > 2 * 1024 * 1024) throw new Error('Selecione um CSV não vazio de até 2 MB.');
          return run({ kind: 'parse', buffer });
        }).then(value => {
          remember(value.parsed, value.mapping, Promise.resolve(value.validation)); return value;
        }).catch(error => { files.delete(file); throw error; });
        files.set(file, result);
      }
      return files.get(file);
    },
    map(parsed, mapping) {
      const cached = validations.get(parsed)?.get(externalCsvMappingKey(mapping));
      if (cached) return cached;
      const result = run({ kind: 'map', parsed, mapping }).catch(error => {
        const cached = validations.get(parsed), key = externalCsvMappingKey(mapping);
        if (cached?.get(key) === result) cached.delete(key);
        throw error;
      });
      return remember(parsed, mapping, result);
    },
    dispose() {
      stop();
      const error = abortError();
      if (active) { const task = active; active = null; clearTimeout(task.timer); task.reject(error); }
      for (const task of queue.splice(0)) task.reject(error);
    },
  };
}
const processor = createExternalCsvProcessor();
export const readExternalCsv = file => processor.read(file);
export const validateExternalCsvMapping = (parsed, mapping) => processor.map(parsed, mapping);
