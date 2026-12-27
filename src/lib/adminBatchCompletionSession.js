import { applyAdminBatchCompletionChunk, assertAdminBatchCompletionScope, getAdminBatchCompletion, stopAdminBatchCompletion, refreshAfterAdminBatchCompletion } from './adminBatchCompletionService';

const sessions = new Map();
export const BACKGROUND_POLL_MS = 2000;
export const WATCH_MAX_WAIT_MS = 10000;
// Without a server answer (offline, suspended tab, network dropped) the request
// outcome is unknown. The server worker owns the job, so the screen only reads.
export const isConnectionFailure = error => !error?.code && (error?.name === 'TypeError' || error?.name === 'AbortError'
  || /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(error?.message || ''));
// Waits, but wakes early when the tab is visible again or the connection returns.
export function waitOrWake(milliseconds) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); globalThis.removeEventListener?.('online', done); globalThis.document?.removeEventListener?.('visibilitychange', visible); resolve(); };
    const visible = () => { if (globalThis.document?.visibilityState !== 'hidden') done(); };
    const timer = setTimeout(done, milliseconds);
    globalThis.addEventListener?.('online', done);
    globalThis.document?.addEventListener?.('visibilitychange', visible);
  });
}
/** The database owns the job. This in-memory runner survives route changes;
 * reloading a document never starts or resumes a mutation automatically. */
export function createAdminBatchCompletionSession({ apply = applyAdminBatchCompletionChunk, get = getAdminBatchCompletion, stop = stopAdminBatchCompletion,
  assertScope = assertAdminBatchCompletionScope, refresh = refreshAfterAdminBatchCompletion,
  yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)),
  waitRetry = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), waitWatch = waitOrWake } = {}) {
  let state = { status: 'idle', job: null, error: '', refreshFailed: false }, running, paused = false;
  const listeners = new Set();
  const update = patch => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  const finish = async (job, scope, client, onCompleted) => {
    // The commit is authoritative; slow analytics must not keep production
    // looking active or prevent closing this dialog after the final receipt.
    update({ job, status: 'completed', error: '', refreshing: true });
    let fresh = false;
    try { fresh = await refresh(client); } catch { /* Preserve the confirmed commit and report only the refresh failure. */ }
    assertScope(scope);
    update({ refreshFailed: !fresh, refreshing: false });
    try { await onCompleted?.(job); } catch { update({ refreshFailed: true }); }
  };
  // Read-only follow-up of the job the server worker is completing. It never
  // sends a mutation, so connection drops are retried until the server answers.
  const watchLoop = async (job, scope, client, onCompleted) => {
    update({ status: 'watching', job, error: '', offline: false });
    let failures = 0;
    while (true) {
      assertScope(scope);
      if (paused) { update({ status: 'paused', offline: false }); return; }
      let saved;
      try { saved = await get(job.batch.id, scope); }
      catch (error) {
        if (error.code === 'ADMIN_BATCH_SCOPE_CHANGED') throw error;
        failures += 1;
        update({ offline: true });
        await waitWatch(Math.min(BACKGROUND_POLL_MS * 2 ** Math.min(failures, 3), WATCH_MAX_WAIT_MS));
        continue;
      }
      assertScope(scope);
      failures = 0;
      if (!saved || saved.job_id !== job.job_id || saved.total !== job.total || saved.processed < state.job.processed) {
        throw new Error('O encerramento salvo mudou. Consulte o estado antes de continuar.');
      }
      update({ job: saved, offline: false });
      if (saved.state === 'completed') { await finish(saved, scope, client, onCompleted); return; }
      if (saved.state === 'stopped') { update({ status: 'stopped', error: '' }); return; }
      if (saved.state !== 'applying') throw new Error('O servidor devolveu um estado divergente. Consulte o encerramento salvo.');
      await waitWatch(BACKGROUND_POLL_MS);
    }
  };
  const watch = (job, scope, client, onCompleted) => {
    if (running) return running;
    assertScope(scope);
    if (job.state !== 'applying') throw new Error('Consulte e confirme um encerramento antes de acompanhar.');
    paused = false;
    running = (async () => {
      try { await watchLoop(job, scope, client, onCompleted); }
      catch (error) { update({ status: error.code === 'ADMIN_BATCH_SCOPE_CHANGED' ? 'paused' : 'error', error: error.message }); }
      finally { update({ retrying: false, offline: false }); running = null; }
    })();
    return running;
  };
  const execute = (job, scope, client, onCompleted) => {
    if (running) return running;
    assertScope(scope);
    if (job.state !== 'applying') throw new Error('Consulte e confirme um encerramento antes de iniciar.');
    paused = false;
    update({ status: 'running', job, error: '', refreshFailed: false });
    running = (async () => {
      await Promise.resolve();
      let transientFailures = 0;
      try {
        while (state.job.state === 'applying') {
          assertScope(scope);
          if (paused) { update({ status: 'paused' }); return; }
          const previous = state.job;
          let confirmed;
          try {
            confirmed = await apply(previous, scope);
          } catch (error) {
            // No answer at all: the block may or may not have been saved. The
            // server worker continues the job, so only follow its progress.
            if (isConnectionFailure(error)) { await watchLoop(previous, scope, client, onCompleted); return; }
            // These server codes confirm cancellation/rollback or that no pool
            // connection was acquired. An uncertain network response still
            // requires explicit resume; never retry it as a new mutation.
            if (!['57014', '55P03', 'PGRST003'].includes(error.code) || transientFailures >= 2) throw error;
            transientFailures += 1;
            update({ retrying: true });
            await waitRetry(transientFailures * 500);
            assertScope(scope);
            if (paused) { update({ status: 'paused', retrying: false }); return; }
            const saved = await get(previous.batch.id, scope);
            assertScope(scope);
            if (!saved || saved.job_id !== previous.job_id || saved.total !== previous.total
              || saved.processed < previous.processed || !['applying', 'completed'].includes(saved.state)) {
              throw new Error('O encerramento salvo mudou. Consulte o estado antes de retomar.');
            }
            update({ job: saved, retrying: false });
            if (saved.state === 'completed') { await finish(saved, scope, client, onCompleted); return; }
            continue;
          }
          assertScope(scope);
          if (!['applying', 'completed', 'stopped'].includes(confirmed.state) || confirmed.total !== previous.total) throw new Error('O servidor devolveu um estado divergente. Consulte o encerramento salvo.');
          if (confirmed.processed < previous.processed) throw new Error('O bloco não confirmou avanço. Consulte o estado salvo para retomar.');
          // The server worker holds the batch: show its saved progress and poll.
          if (confirmed.background === true && confirmed.state === 'applying') {
            update({ job: confirmed });
            await waitRetry(BACKGROUND_POLL_MS);
            continue;
          }
          if (confirmed.state === 'applying' && confirmed.processed === previous.processed) throw new Error('O bloco não confirmou avanço. Consulte o estado salvo para retomar.');
          update({ job: confirmed });
          if (confirmed.state === 'stopped') throw new Error(confirmed.last_error || 'O encerramento foi interrompido. Gere uma nova prévia para conferir as pendências.');
          if (confirmed.state === 'completed') {
            await finish(confirmed, scope, client, onCompleted);
            return;
          }
          await yieldControl();
        }
      } catch (error) {
        update({ status: error.code === 'ADMIN_BATCH_SCOPE_CHANGED' ? 'paused' : 'error', error: error.message });
      } finally { update({ retrying: false, offline: false }); running = null; }
    })();
    return running;
  };
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    start: execute,
    watch,
    pause() { paused = true; },
    reset() { if (running) return false; update({ status: 'idle', job: null, error: '', refreshFailed: false }); return true; },
    async stop(job, scope) {
      paused = true;
      if (running) await running;
      assertScope(scope);
      const latest = await get(job.batch.id, scope);
      assertScope(scope);
      if (!latest || latest.job_id !== job.job_id) throw new Error('O encerramento salvo mudou. Abra uma nova prévia.');
      if (latest.state === 'completed') throw new Error('O encerramento já foi concluído. Atualize o Histórico.');
      const confirmed = await stop(latest, scope);
      assertScope(scope);
      if (confirmed.state !== 'stopped') throw new Error('O servidor não confirmou a interrupção. Consulte o estado salvo.');
      update({ job: confirmed, status: 'stopped', error: '', refreshFailed: false });
    },
    async resume(job, scope, client, onCompleted) {
      if (running) return running;
      assertScope(scope);
      const latest = await get(job.batch.id, scope);
      assertScope(scope);
      if (!latest || latest.job_id !== job.job_id) throw new Error('O encerramento salvo mudou. Abra uma nova prévia.');
      if (latest.state === 'completed') {
        await finish(latest, scope, client, onCompleted);
        return;
      }
      return execute(latest, scope, client, onCompleted);
    },
  };
}
export function getAdminBatchCompletionSession(scope, batchId) {
  const key = JSON.stringify([scope.accountId, scope.sectorId, scope.generation, scope.actorKey, batchId]);
  if (!sessions.has(key)) sessions.set(key, createAdminBatchCompletionSession());
  return sessions.get(key);
}
