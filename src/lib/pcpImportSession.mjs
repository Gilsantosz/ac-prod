/** In-memory, per-account/per-sector job state. Route unmounts only unsubscribe. */
export const PCP_IMPORT_CANCELLED = 'PCP_IMPORT_CANCELLED';
export function createPcpImportSession(ownerId, sectorId) {
  const initial = () => ({ files: [], images: [], imageBusy: false, fileItems: [], activeFileIndex: 0,
    loading: false, importing: false, importProgress: { processed: 0, total: 0 },
    imageProgress: null, cancelRequested: false, outcome: null });
  let state = initial(), activeRun = null;
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };
  const set = (field, value) => {
    const next = typeof value === 'function' ? value(state[field]) : value;
    if (Object.is(next, state[field])) return;
    state = { ...state, [field]: next }; notify();
  };
  return {
    ownerId, sectorId,
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set,
    clear() {
      if (state.importing || state.loading || state.imageBusy) return false;
      state = initial(); notify(); return true;
    },
    begin(assertContext = () => {}) {
      if (activeRun || state.importing || state.loading || state.imageBusy) return null;
      assertContext();
      const run = { error: null }; activeRun = run;
      state = { ...state, importing: true, cancelRequested: false, outcome: null,
        imageProgress: state.images.length ? { phase: 'waiting', selected: state.images.length, completed: 0, total: null } : null };
      const beforeUnload = (event) => { event.preventDefault(); event.returnValue = ''; };
      globalThis.addEventListener?.('beforeunload', beforeUnload);
      notify();
      return {
        isCancelled: () => state.cancelRequested,
        assertContext() {
          if (run.error) throw run.error;
          if (activeRun !== run) throw new Error('A execução desta importação já terminou.');
          assertContext();
        },
        check() {
          this.assertContext();
          if (state.cancelRequested) throw Object.assign(new Error('Importação cancelada pelo usuário. Dados já confirmados foram preservados.'), { code: PCP_IMPORT_CANCELLED });
        },
        finish(outcome) {
          if (activeRun !== run) return;
          activeRun = null;
          globalThis.removeEventListener?.('beforeunload', beforeUnload);
          state = { ...state, importing: false, outcome }; notify();
        },
      };
    },
    requestCancel() {
      if (!activeRun) return false;
      set('cancelRequested', true); return true;
    },
    invalidate() {
      // Authentication loss is a pause, never a user cancellation or a retry under another account.
      if (activeRun) activeRun.error = Object.assign(new Error('Sessão alterada. Confirme seu acesso para continuar a importação.'), { code: 'PCP_IMPORT_SESSION_CHANGED' });
    },
  };
}
const sessions = new Map();
export function getPcpImportSession(ownerId, sectorId) {
  if (!ownerId) return createPcpImportSession(null, sectorId);
  const key = JSON.stringify([ownerId, sectorId || null]);
  if (!sessions.has(key)) sessions.set(key, createPcpImportSession(ownerId, sectorId));
  return sessions.get(key);
}
export function invalidatePcpImportSessions(currentOwnerId) {
  for (const [key, session] of sessions) {
    if (session.ownerId !== currentOwnerId) {
      session.invalidate();
      sessions.delete(key);
    }
  }
}
