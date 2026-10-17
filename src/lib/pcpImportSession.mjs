/** In-memory job state for one authenticated workspace in one browser tab.
 * File objects deliberately stay out of localStorage. Unsubscribing a view never
 * cancels its job; only requestCancel() stops scheduling more work.
 */
const initialState = () => ({
  files: [], images: [], fileItems: [], activeFileIndex: 0,
  loading: false, importing: false, imageBusy: false,
  importProgress: { currentFileIndex: 0, currentFileName: '', processed: 0, total: 0 },
  imageProgress: null, phase: 'idle', status: 'idle', kind: null,
  running: false, cancelRequested: false,
  'imagePanel.mode': 'current', 'imagePanel.lot': '',
  'imagePanel.batches': [], 'imagePanel.chosen': null,
  'imagePanel.storedRows': [], 'imagePanel.saved': [],
  'imagePanel.saving': false, 'imagePanel.result': null,
  'imagePanel.error': '', 'imagePanel.page': 0,
});
export const isPcpImportCancelled = error => error?.code === 'PCP_IMPORT_CANCELLED';
export const isPcpContextChanged = error => error?.code === 'PCP_IMPORT_CONTEXT_CHANGED' || error?.code === 'SECTOR_CONTEXT_CHANGED';
const contextError = () => Object.assign(new Error('A sessão ou o setor mudou. As etapas já gravadas foram preservadas.'), { code: 'PCP_IMPORT_CONTEXT_CHANGED' });

export function createPcpImportSession() {
  let state = initialState(), active = null, disposed = false;
  const listeners = new Set();
  const emit = () => { for (const listener of [...listeners]) listener(); };
  const patch = values => { if (!disposed) { state = { ...state, ...values }; emit(); } };
  const session = {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    ensure(key, value) {
      if (!Object.hasOwn(state, key)) state = { ...state, [key]: typeof value === 'function' ? value() : value };
    },
    set(key, value) {
      if (disposed) return;
      const next = typeof value === 'function' ? value(state[key]) : value;
      if (!Object.is(state[key], next)) patch({ [key]: next });
    },
    patch,
    isRunning: () => active !== null,
    reset() {
      if (active) throw new Error('Cancele a importação e aguarde a etapa atual terminar antes de limpar.');
      if (disposed) return;
      state = initialState(); emit();
    },
    dispose() {
      disposed = true;
      if (active) active.invalidated = true;
      state = initialState(); emit(); listeners.clear();
    },
    requestCancel() {
      if (!active || disposed) return false;
      active.cancelled = true;
      patch({ cancelRequested: true });
      return true;
    },
    begin(kind, validateContext = () => {}, cleanup = () => {}) {
      if (disposed) throw contextError();
      if (active) throw new Error('Já existe uma importação em andamento. Acompanhe ou cancele a atual.');
      validateContext();
      let finished = false;
      const task = {
        cancelled: false, invalidated: false,
        get cancelRequested() { return task.cancelled; },
        assertContext() {
          if (disposed || task.invalidated || active !== task) throw contextError();
          validateContext();
        },
        check() {
          task.assertContext();
          if (task.cancelled) throw Object.assign(new Error('Importação cancelada pelo usuário. Os dados já gravados foram preservados.'), { code: 'PCP_IMPORT_CANCELLED' });
        },
        finish(status = 'completed') {
          if (finished) return;
          finished = true;
          try {
            if (active === task) {
              active = null;
              patch({ running: false, loading: false, importing: false, imageBusy: false,
                'imagePanel.saving': false, status, cancelRequested: false });
            }
          } finally { cleanup(); }
        },
      };
      active = task;
      patch({ running: true, status: 'running', kind, cancelRequested: false,
        loading: kind === 'reading', importing: kind === 'production', imageBusy: kind === 'images',
        phase: kind === 'reading' ? 'reading' : kind === 'images' ? 'images' : 'preparing',
        imageProgress: kind === 'reading' ? null : { completed: 0, total: null, saved: 0, unchanged: 0, failed: 0, stage: 'waiting' },
        ...(kind === 'production' ? { importProgress: { currentFileIndex: 0, currentFileName: '', processed: 0, total: 0 } } : {}),
      });
      return task;
    },
  };
  return session;
}
