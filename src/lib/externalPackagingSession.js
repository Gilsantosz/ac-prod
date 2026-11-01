import { applyExternalPackagingChunk, loadExternalPackaging, stopExternalPackaging } from './externalPackagingService';
import { invalidateExternalPackagingQueries } from './externalPackagingInvalidation.mjs';
import { externalPackagingRetryDelay, isExternalPackagingTransientFailure } from './externalPackagingRetry.mjs';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';

const sessions = new Map();
const activeImports = new Map();
const actorKey = user => JSON.stringify([user?.id, user?.role, user?.active !== false, user?.permission_version, user?.permissions]);
export const externalPackagingScope = (user, context, getActor = () => user) => ({
  accountId: user?.id, sectorId: context?.id, generation: context?.generation, actorKey: actorKey(user), getActor,
});
export function assertExternalPackagingScope(scope) {
  const actor = scope?.getActor?.(), current = sectorRuntime.snapshot();
  if (!actor?.id || actor.active === false || actor.id !== scope.accountId || actorKey(actor) !== scope.actorKey
    || !current.enabled || current.frozen || current.context?.accountId !== scope.accountId
    || current.context?.id !== scope.sectorId || current.context?.generation !== scope.generation) {
    throw Object.assign(new Error('A conta, as permissões ou o setor mudou. O progresso confirmado está salvo; consulte antes de retomar.'), { code: 'EXTERNAL_PACKAGING_SCOPE_CHANGED' });
  }
}
const valid = (next, previous) => next && next.id === previous.id && next.total === previous.total
  && Number.isSafeInteger(next.processed) && next.processed >= previous.processed && next.processed <= next.total
  && ['applying', 'completed', 'stopped'].includes(next.state)
  && (next.state !== 'completed' || next.processed === next.total);

/** Only an explicitly confirmed/resumed job starts this runner. It is owned by
 * account/sector/batch, not by a route, and is never restored on document reload. */
export function createExternalPackagingSession({ apply = applyExternalPackagingChunk, get = loadExternalPackaging,
  stop = stopExternalPackaging, assertScope = assertExternalPackagingScope, refresh = invalidateExternalPackagingQueries,
  waitRetry = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  random = Math.random, maxTotalRetries = 30, maxRetryWaitMs = 120000,
  now = Date.now, maxPreparationCheckpoints = 100, maxPreparationMs = 120000,
  yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)) } = {}) {
  let state = { status: 'idle', job: null, error: '', retrying: false, revision: 0 }, running = null, paused = false;
  const owner = {}, listeners = new Set();
  const update = patch => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const refreshInBackground = client => {
    if (!client) return;
    void Promise.resolve().then(() => refresh(client)).then(result => { if (result === false) update({ refreshFailed: true }); })
      .catch(() => { update({ refreshFailed: true }); });
  };
  const savedJob = async (previous, batchId, scope) => {
    const saved = await get(batchId, scope.sectorId);
    assertScope(scope);
    const latest = saved?.latest?.id === previous.id ? saved.latest : saved?.active?.id === previous.id ? saved.active : null;
    if (saved?.can_mutate !== true || !valid(latest, previous)) throw new Error('A conciliação salva ou o acesso ao lote mudou. Atualize antes de retomar.');
    return latest;
  };
  const execute = (initial, batchId, scope, client, resume = false) => {
    if (running) {
      if (initial?.id !== state.job?.id) throw new Error('Outra conciliação deste lote ainda está em processamento. Aguarde o bloco atual.');
      return running;
    }
    assertScope(scope);
    if (!initial?.id || !Number.isSafeInteger(initial.total) || !Number.isSafeInteger(initial.processed)
      || initial.processed < 0 || initial.total < initial.processed || !['applying', 'completed'].includes(initial.state)
      || initial.state === 'completed' && initial.processed !== initial.total) {
      throw new Error('Confirme uma conciliação ou consulte o progresso salvo antes de continuar.');
    }
    const claimKey = JSON.stringify([scope.accountId, scope.sectorId, initial.id]);
    if (activeImports.has(claimKey) && activeImports.get(claimKey) !== owner) {
      throw Object.assign(new Error('Este arquivo já está sendo processado. Aguarde o bloco atual e atualize o progresso.'), { code: 'EXTERNAL_PACKAGING_JOB_BUSY' });
    }
    activeImports.set(claimKey, owner);
    paused = false;
    update({ status: 'running', job: initial, error: '', retrying: false, refreshFailed: false });
    running = (async () => {
      await Promise.resolve();
      let job = initial, failures = 0, totalRetries = 0, retryWaitMs = 0, preparationCheckpoints = 0, preparationStarted = null;
      const preparationAdvanced = (next, previous) => Number.isSafeInteger(next.projection_prepared)
        && Number.isSafeInteger(next.projection_remaining) && next.projection_prepared > Number(previous.projection_prepared ?? -1)
        && next.projection_remaining >= 0 && next.projection_remaining < Number(previous.projection_remaining ?? 20001)
        && next.projection_prepared + next.projection_remaining <= 20000;
      try {
        if (resume) job = await savedJob(initial, batchId, scope);
        update({ job });
        while (job.state === 'applying') {
          assertScope(scope);
          if (paused) { update({ status: 'paused', job }); return job; }
          const previous = job;
          let confirmed;
          try { confirmed = await apply(previous.id, scope.sectorId); }
          catch (error) {
            assertScope(scope);
            if (!isExternalPackagingTransientFailure(error)) throw error;
            // A lost response is reconciled against the same import before a
            // retry; no new preview/confirmation or duplicate import is created.
            job = await savedJob(previous, batchId, scope);
            update({ job });
            if (job.state !== 'applying') break;
            if (paused) { update({ status: 'paused' }); return job; }
            if (totalRetries >= maxTotalRetries) throw error;
            totalRetries += 1;
            // An authoritative receipt can prove progress even when its ACK
            // was lost. That block needs no repeat or accumulated penalty.
            if (job.processed > previous.processed || preparationAdvanced(job, previous)) {
              failures = 0;
              update({ retrying: false, retryAttempt: 0 });
              await yieldControl();
              continue;
            }
            if (failures >= 3) throw error;
            failures += 1;
            const delay = externalPackagingRetryDelay(failures, error, { random });
            if (retryWaitMs + delay > maxRetryWaitMs) throw error;
            retryWaitMs += delay;
            update({ retrying: true, retryAttempt: failures });
            await waitRetry(delay);
            assertScope(scope);
            continue;
          }
          assertScope(scope);
          if (!valid(confirmed, previous)) throw new Error('O servidor não confirmou o bloco da mesma conciliação. Atualize o progresso salvo.');
          if (confirmed.state === 'applying' && confirmed.processed === previous.processed) {
            if (confirmed.preparing_projection !== true || !preparationAdvanced(confirmed, previous)) throw new Error('O processamento não avançou. Atualize a conciliação e use Retomar processamento.');
            preparationStarted ??= now();
            preparationCheckpoints += 1;
            if (preparationCheckpoints > maxPreparationCheckpoints || now() - preparationStarted > maxPreparationMs) {
              throw new Error('O preparo da consulta excedeu o orçamento desta execução. O progresso está salvo; consulte antes de retomar.');
            }
          }
          job = confirmed;
          failures = 0;
          update({ job, retrying: false, retryAttempt: 0 });
          if (paused && job.state === 'applying') { update({ status: 'paused' }); return job; }
          if (job.state === 'applying') await yieldControl();
        }
        update({ job, status: job.state === 'completed' ? 'completed' : 'stopped', error: '' });
        return job;
      } catch (error) {
        update({ job, status: error.code === 'EXTERNAL_PACKAGING_SCOPE_CHANGED' ? 'paused' : 'error', error: error.message });
        throw error;
      } finally {
        activeImports.delete(claimKey);
        running = null;
        update({ retrying: false, revision: state.revision + 1 });
        // The authoritative chunk receipt releases the executor before any
        // analytics refresh, and refresh does not depend on a mounted callback.
        try { assertScope(scope); refreshInBackground(client); } catch { /* A new scope must not receive old-scope invalidations. */ }
      }
    })();
    return running;
  };
  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => state,
    start: (job, batchId, scope, client) => execute(job, batchId, scope, client),
    resume: (job, batchId, scope, client) => execute(job, batchId, scope, client, true),
    pause() { paused = true; },
    async stop(job, batchId, scope, client) {
      paused = true;
      if (running) { try { await running; } catch { /* Read the authoritative state before stopping. */ } }
      assertScope(scope);
      const saved = await savedJob(job, batchId, scope);
      if (saved.state === 'completed') { update({ status: 'completed', job: saved, error: '' }); return saved; }
      const result = await stop(saved.id, scope.sectorId);
      assertScope(scope);
      if (!valid(result, saved) || result.state !== 'stopped') throw new Error('O servidor não confirmou a interrupção. Atualize o progresso salvo.');
      update({ status: 'stopped', job: result, error: '', revision: state.revision + 1 });
      refreshInBackground(client);
      return result;
    },
  };
}
export function getExternalPackagingSession(scope, batchId) {
  const key = JSON.stringify([scope.accountId, scope.sectorId, scope.generation, scope.actorKey, batchId]);
  if (!sessions.has(key)) sessions.set(key, createExternalPackagingSession());
  return sessions.get(key);
}
