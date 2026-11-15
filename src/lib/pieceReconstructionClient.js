const aborted = () => Object.assign(new Error('Conferência encerrada.'), { name: 'AbortError' });
const makeWorker = () => new Worker(new URL('./pieceReconstructionWorker.js', import.meta.url), { type: 'module' });

// Bounded queue, independent cancellation, no pixel/boolean processing on the UI thread.
export function createPieceReconstructionClient({ createWorker = makeWorker, timeoutMs = 30000 } = {}) {
  const queue = []; let active = null;
  const pump = () => {
    if (active || !queue.length) return;
    const task = queue.shift(); active = task;
    const finish = (error, result) => {
      if (active !== task) return;
      task.worker?.terminate(); clearTimeout(task.timer); task.signal?.removeEventListener('abort', task.abort);
      active = null; error ? task.reject(error) : task.resolve(result); pump();
    };
    task.abort = () => finish(aborted());
    if (task.signal?.aborted) { finish(aborted()); return; }
    task.signal?.addEventListener('abort', task.abort, { once: true });
    try {
      task.worker = createWorker();
      task.worker.onmessage = ({ data }) => finish(data.error ? new Error(data.error) : null, data.result);
      task.worker.onerror = () => finish(new Error('Não foi possível processar o desenho neste aparelho. O original continua disponível.'));
      task.timer = setTimeout(() => finish(new Error('Reconstrução excedeu o limite de 30 segundos. Confira o original.')), timeoutMs);
      task.worker.postMessage(task.payload);
    } catch { finish(new Error('Este aparelho não disponibilizou o processamento 3D em segundo plano.')); }
  };
  return {
    run(payload, { signal } = {}) {
      if (signal?.aborted) return Promise.reject(aborted());
      return new Promise((resolve, reject) => {
        const task = { payload, signal, resolve, reject };
        // Queued cancellation never interrupts the job of another occurrence.
        const cancelQueued = () => { const index = queue.indexOf(task); if (index >= 0) { queue.splice(index, 1); signal.removeEventListener('abort', cancelQueued); reject(aborted()); } };
        task.resolve = value => { signal?.removeEventListener('abort', cancelQueued); resolve(value); };
        task.reject = error => { signal?.removeEventListener('abort', cancelQueued); reject(error); };
        signal?.addEventListener('abort', cancelQueued, { once: true });
        queue.push(task); pump();
      });
    },
    dispose() { for (const task of queue.splice(0)) task.reject(aborted()); active?.abort(); },
  };
}
const client = createPieceReconstructionClient();
export const reconstructPieceDrawing = (payload, options) => client.run({ ...payload, kind: 'drawing' }, options);
export const preparePieceMesh = (piece, document, options) => client.run({ kind: 'geometry', piece, document }, options);

export const analyzeDrawingReferences = (drawing, references, options) => client.run({ kind: 'references', drawing, references }, options);
