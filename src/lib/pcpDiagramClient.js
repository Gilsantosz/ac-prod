import { inspectDiagram as inspectDirect, inspectDrawing as inspectDrawingDirect, rowDimensions } from './pcpDiagram.mjs';
import { inspectImageFile } from './pcpImageInspection.mjs';

const aborted = () => Object.assign(new Error('Conferência do desenho cancelada.'), { name: 'AbortError' });
const createDiagramWorker = () => typeof Worker === 'undefined' ? null
  : new Worker(new URL('./pcpDiagramWorker.js', import.meta.url), { type: 'module' });

// Quantity is applied by diagramMeters, not B1 recognition. Keep the original
// dimension order/tolerance, but never clone all CSV columns into the worker.
function geometry(rows) {
  const unique = new Map();
  for (const row of rows || []) {
    const [width, height] = rowDimensions(row);
    const key = JSON.stringify([width, height]);
    if (!unique.has(key)) unique.set(key, { width, height });
  }
  return { key: JSON.stringify([...unique.keys()]), rows: [...unique.values()] };
}

/** One reusable worker bounds CPU/memory even while three image uploads run.
 * Completed analyses are weakly held by the immutable File and its dimensions.
 * Aborting a preview never cancels another queued upload's analysis. */
export function createPcpDiagramInspector({ createWorker = createDiagramWorker, inspect = inspectDirect, inspectVector = inspectDrawingDirect, inspectFile = inspectImageFile,
  timeoutMs = 30000, yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)) } = {}) {
  const cache = new WeakMap(), pending = new WeakMap(), fileInspections = new WeakMap(), fileIds = new WeakMap(), queue = [];
  let worker = null, unavailable = false, active = null, sequence = 0, fileSequence = 0;
  const stopWorker = () => { worker?.terminate(); worker = null; };
  const clean = task => { clearTimeout(task.timer); task.signal?.removeEventListener('abort', task.abort); };
  const finish = (task, error, analysis) => {
    if (active !== task) return;
    clean(task); active = null;
    if (error) task.reject(error); else task.resolve(analysis);
    pump();
  };
  const fallback = task => {
    Promise.resolve().then(yieldControl).then(() => {
      if (active !== task || task.signal?.aborted) throw aborted();
      return task.operation === 'file' ? inspectFile(task.file) : (task.includeVector ? inspectVector : inspect)(task.file, task.rows);
    }).then(value => finish(task, null, value), error => finish(task, error));
  };
  function pump() {
    if (active || !queue.length) return;
    const task = queue.shift();
    if (task.signal?.aborted) { clean(task); task.reject(aborted()); pump(); return; }
    active = task;
    if (!worker && !unavailable) {
      try { worker = createWorker(); } catch { unavailable = true; }
      if (!worker) unavailable = true;
      else {
        const currentWorker = worker;
        worker.onmessage = ({ data }) => {
          if (worker !== currentWorker) return;
          const current = active;
          if (!current || data.id !== current.id) return;
          if (data.error?.code === 'DIAGRAM_CANVAS_UNAVAILABLE') { fallback(current); return; }
          finish(current, data.error ? Object.assign(new Error(data.error.message), { code: data.error.code }) : null, data.analysis);
        };
        worker.onerror = event => {
          if (worker !== currentWorker) return;
          event?.preventDefault?.();
          const current = active;
          unavailable = true; stopWorker();
          if (current) fallback(current);
        };
      }
    }
    task.timer = setTimeout(() => {
      if (active !== task) return;
      stopWorker();
      finish(task, Object.assign(new Error('O desenho demorou além do limite. A imagem foi preservada; confira o bordo B1.'), { code: 'DIAGRAM_TIMEOUT' }));
    }, timeoutMs);
    if (!worker) { fallback(task); return; }
    try { worker.postMessage({ id: task.id, fileId: task.fileId, file: task.file, rows: task.rows,
      ...(task.operation ? { operation: task.operation } : {}), ...(task.includeVector ? { includeVector: true } : {}) }); }
    catch { unavailable = true; stopWorker(); fallback(task); }
  }
  const api = {
    getCached(file, rows, { includeVector = false } = {}) { return cache.get(file)?.get(JSON.stringify([geometry(rows).key, includeVector, null])); },
    inspectFile(file) {
      if (fileInspections.has(file)) return fileInspections.get(file);
      const result = api.inspect(file, [], { operation: 'file' }).catch(error => {
        if (fileInspections.get(file) === result) fileInspections.delete(file);
        throw error;
      });
      fileInspections.set(file, result);
      return result;
    },
    inspect(file, rows, { signal, includeVector = false, operation } = {}) {
      if (signal?.aborted) return Promise.reject(aborted());
      const input = geometry(rows), key = JSON.stringify([input.key, includeVector, operation || null]), cached = cache.get(file)?.get(key);
      if (cached) return Promise.resolve(cached);
      // Signal-bearing previews retain independent cancellation; a cancelled
      // preview must never terminate a queued upload/print request.
      if (!signal && pending.get(file)?.has(key)) return pending.get(file).get(key);
      const result = new Promise((resolve, reject) => {
        if (!fileIds.has(file)) fileIds.set(file, ++fileSequence);
        const task = { id: ++sequence, fileId: fileIds.get(file), file, operation, rows: input.rows, includeVector, signal, resolve, reject };
        task.abort = () => {
          if (active === task) { stopWorker(); finish(task, aborted()); }
          else { const index = queue.indexOf(task); if (index >= 0) queue.splice(index, 1); clean(task); reject(aborted()); }
        };
        signal?.addEventListener('abort', task.abort, { once: true });
        queue.push(task); pump();
      }).then(analysis => {
        if (signal?.aborted) throw aborted();
        const stored = cache.get(file) || new Map();
        stored.delete(key);
        stored.set(key, analysis); cache.set(file, stored);
        // A shared image can be referenced by many dimension combinations.
        // Vector traces are larger than B1 metadata; do not retain unbounded
        // variants for a File kept selected during a long import session.
        while (stored.size > 4) stored.delete(stored.keys().next().value);
        return analysis;
      }).finally(() => {
        const waiting = pending.get(file);
        if (waiting?.get(key) === result) waiting.delete(key);
      });
      if (!signal) { const waiting = pending.get(file) || new Map(); waiting.set(key, result); pending.set(file, waiting); }
      return result;
    },
    dispose() {
      const waiting = queue.splice(0);
      for (const task of waiting) { clean(task); task.reject(aborted()); }
      if (active) { const task = active; active = null; clean(task); task.reject(aborted()); }
      stopWorker();
    },
  };
  return api;
}

const inspector = createPcpDiagramInspector();
export const inspectPcpDiagram = (file, rows, options) => inspector.inspect(file, rows, options);
export const cachedPcpDiagram = (file, rows) => inspector.getCached(file, rows);
export const inspectPcpDrawing = (file, rows, options) => inspector.inspect(file, rows, { ...options, includeVector: true });
export const inspectPcpImage = file => inspector.inspectFile(file);

