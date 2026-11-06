import { pcpImportPersistence } from './pcpImportPersistence';
import { withPcpImportLock } from './pcpImportLock';
const executeJob = async options => (await import('./pcpImportJob')).runPcpImportJob(options);

const sessions = new Map();
const emptyProgress = () => ({ currentFileIndex: 0, currentFileName: '', processed: 0, total: 0 });
const initial = () => ({ files: [], images: [], fileItems: [], activeFileIndex: 0, loading: false, importing: false,
  importProgress: emptyProgress(), status: 'idle', error: '', restored: false, restoring: true, jobId: null, knownJobId: null, checkpointRevision: 0, payloadRevision: 0, preparationProgress: null, lastCompletion: null });
const itemState = item => ({ id: item.id, preview: Object.fromEntries(Object.entries(item.preview || {}).filter(([key]) =>
  ['import_batch_id', 'raw_xml_storage_path', 'retention_until', 'committed', 'processed_rows', 'import_error', 'batch_creation_uncertain', 'image_upload_result', 'image_upload_complete', 'load_upload_complete',
    'durable_job_id', 'durable_file_hash', 'durable_receipt'].includes(key))) });

/** A session owns its runner, not a mounted route. Durable payload is written
 * once; acknowledgements persist only small checkpoints, never all CSV rows. */
export function createPcpImportSession(key, { persistence = pcpImportPersistence, execute = executeJob, runExclusive = withPcpImportLock, resetOnComplete = false, progressIntervalMs = 100 } = {}) {
  let state = initial(), hydration, running, pauseRequested = false;
  let discardingDeletedBatch = false;
  let payloadDirty = true, payloadJobId = null, checkpointTail = Promise.resolve();
  let pendingProgress, progressTimer, lastProgressAt = -Infinity;
  const listeners = new Set();
  const update = patch => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  const flushProgress = () => {
    if (progressTimer != null) { clearTimeout(progressTimer); progressTimer = null; }
    if (pendingProgress) { const progress = pendingProgress; pendingProgress = null; lastProgressAt = Date.now(); update({ importProgress: progress }); }
  };
  const publishProgress = progress => {
    pendingProgress = progress;
    const remaining = progressIntervalMs - (Date.now() - lastProgressAt);
    if (remaining <= 0) flushProgress();
    else if (progressTimer == null) progressTimer = setTimeout(flushProgress, remaining);
  };
  const completion = () => ({ id: state.jobId, completedAt: new Date().toISOString(),
    batches: state.fileItems.map(item => ({ id: item.preview?.import_batch_id, name: item.file?.name,
      pieces: item.preview?.validRows?.length || 0, loadOrders: item.preview?.load_upload_complete ? item.preview.loadRows.length : 0, imageReport: item.preview?.image_upload_result,
      rejectedLines: item.preview?.error_lines || 0, readError: item.error || null })), progress: state.importProgress });
  const resetCompletedForm = receipt => update({ ...initial(), restoring: false, importing: state.importing, status: 'completed',
    knownJobId: state.knownJobId, checkpointRevision: state.checkpointRevision, payloadRevision: state.payloadRevision, lastCompletion: receipt });
  const checkpoint = () => {
    const pending = checkpointTail.then(async () => {
      flushProgress();
      const revision = state.checkpointRevision + 1;
      await persistence.saveCheckpoint(key, { version: 1, jobId: state.jobId, revision, payloadRevision: state.payloadRevision, status: state.status, error: state.error,
        importProgress: state.importProgress, items: state.fileItems.map(itemState) });
      update({ checkpointRevision: revision });
    });
    checkpointTail = pending.catch(() => {});
    return pending;
  };
  const restore = saved => {
    payloadDirty = !saved; payloadJobId = saved?.jobId || null;
    if (!saved) { update({ ...initial(), restoring: false, importing: state.importing }); return; }
    if (saved.version !== 1) return;
    const savedState = saved.checkpoint?.version === 1 && saved.jobId && saved.checkpoint.jobId === saved.jobId ? saved.checkpoint : null;
    const byId = new Map((savedState?.items || []).map(item => [item.id, item.preview]));
    update({ jobId: saved.jobId || null, knownJobId: saved.jobId || null, checkpointRevision: Number(savedState?.revision || 0), payloadRevision: Number(saved.payloadRevision || 0), files: saved.files || [], images: saved.images || [],
      fileItems: (saved.fileItems || []).map(item => ({ ...item, preview: item.preview && { ...item.preview, ...byId.get(item.id) } })),
      importProgress: savedState?.importProgress || emptyProgress(),
      status: savedState?.status === 'running' ? 'paused' : savedState?.status || 'paused',
      error: savedState?.error || '', restored: true, preparationProgress: null });
    if (resetOnComplete && state.status === 'completed') resetCompletedForm(completion());
  };
  const assertLatest = async (expectedJobId, expectedRevision, expectedPayloadRevision) => {
    // Older deployed tabs can still replace v1 payloads without metadata.
    // Read the durable payload under the browser lock before skipping a write.
    const latest = await persistence.load(key);
    const revision = latest?.checkpoint?.jobId === latest?.jobId ? Number(latest?.checkpoint?.revision || 0) : 0;
    if ((latest?.jobId || null) !== expectedJobId || revision !== expectedRevision || Number(latest?.payloadRevision || 0) !== expectedPayloadRevision) {
      restore(latest);
      throw Object.assign(new Error('A importação foi atualizada em outra aba. O progresso atual foi recuperado; confira os dados e retome novamente.'), { code: 'PCP_IMPORT_JOB_CHANGED' });
    }
  };
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(field, value) {
      const next = typeof value === 'function' ? value(state[field]) : value;
      if (Object.is(next, state[field])) return;
      if (['files', 'images', 'fileItems'].includes(field) && next !== state[field]) payloadDirty = true;
      update({ [field]: next,
        ...(field === 'fileItems' && !running ? { jobId: null, status: 'idle', error: '', restored: false, lastCompletion: null } : {}) });
    },
    async hydrate() {
      if (hydration) return hydration;
      hydration = (async () => {
        const saved = await persistence.load(key);
        if (!saved || saved.version !== 1 || state.files.length || running) return;
        restore(saved);
      })().catch(error => { update({ error: error.message }); }).finally(() => update({ restoring: false }));
      return hydration;
    },
    start(scope, callbacks = {}) {
      if (running) return running;
      if (discardingDeletedBatch) return Promise.resolve();
      pauseRequested = false;
      const expectedJobId = state.knownJobId, expectedRevision = state.checkpointRevision, expectedPayloadRevision = state.payloadRevision;
      const items = state.fileItems.filter(item => item.preview?.validRows?.length
        && (!item.preview.committed || (state.images.length && !item.preview.image_upload_complete)
        || (item.preview.loadRows?.length && !item.preview.load_upload_complete)));
      if (!items.length) return Promise.resolve();
      update({ importing: true, status: 'running', error: '', restored: false,
        importProgress: { ...(state.jobId ? state.importProgress : emptyProgress()),
          currentFileName: items[0].file?.name || '', phase: 'starting' },
        jobId: state.jobId || globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}` });
      running = (async () => {
        let completedReceipt;
        try {
          await runExclusive(key, async () => {
            let payloadSaved = false;
            try {
              await assertLatest(expectedJobId, expectedRevision, expectedPayloadRevision);
              if (payloadDirty || payloadJobId !== state.jobId) {
                const payloadRevision = state.payloadRevision + 1;
                const payload = { version: 1, jobId: state.jobId, payloadRevision, files: state.files, images: state.images, fileItems: state.fileItems };
                await persistence.savePayload(key, payload);
                payloadDirty = state.files !== payload.files || state.images !== payload.images || state.fileItems !== payload.fileItems; payloadJobId = state.jobId;
                update({ payloadRevision });
              }
              payloadSaved = true;
              update({ knownJobId: state.jobId });
              await checkpoint();
              await execute({ items, images: state.images, scope, ...callbacks, shouldPause: () => pauseRequested,
                onProgress: publishProgress,
                onCheckpoint: async progress => {
                  if (progress) publishProgress(progress);
                  flushProgress();
                  update({ fileItems: [...state.fileItems] });
                  await checkpoint();
                } });
              const pendingImages = state.images.length && items.some(item => !item.preview.image_upload_complete);
              update({ status: pendingImages ? 'paused' : 'completed',
                error: pendingImages ? 'Produção importada; há imagens pendentes. Retome para reenviar somente as imagens necessárias.' : '', fileItems: [...state.fileItems] });
            } catch (error) {
              update({ status: error.code === 'PCP_IMPORT_PAUSED' ? 'paused' : 'failed', error: error.message, fileItems: [...state.fileItems] });
            } finally {
              // Persist terminal state before releasing the browser-owned lock.
              if (payloadSaved) try { await checkpoint(); } catch (error) { update({ status: 'failed', error: error.message }); }
            }
            if (state.status === 'completed') {
              completedReceipt = completion();
              if (resetOnComplete) {
                // The terminal checkpoint is already durable. Clear large blobs
                // only after success, under the same cross-tab ownership lock.
                try { await persistence.clear(key); payloadDirty = true; payloadJobId = null; update({ knownJobId: null, checkpointRevision: 0, payloadRevision: 0 }); }
                catch { /* Keep the receipt identity so the next job still checks ownership. */ }
                resetCompletedForm(completedReceipt);
              } else update({ lastCompletion: completedReceipt });
            }
          });
          if (completedReceipt) {
            // Route-owned notifications are optional; a disposed view or an
            // asynchronous refresh failure cannot invalidate durable production.
            void Promise.resolve().then(() => callbacks.onComplete?.(completedReceipt)).catch(() => {});
          }
        } catch (error) {
          // A tab without ownership must never overwrite another tab's checkpoint.
          update({ status: 'failed', error: error.message });
        } finally {
          flushProgress();
          running = null;
          update({ importing: false });
        }
      })();
      return running;
    },
    pause() { if (running) { pauseRequested = true; update({ error: 'Pausa solicitada. Aguardando confirmação do bloco em andamento.' }); } },
    async discardDeletedBatch(batchId) {
      const belongsToDeletedBatch = item => item.preview?.import_batch_id === batchId;
      if (!batchId || !state.fileItems.some(belongsToDeletedBatch)) return true;
      if (running || state.loading || discardingDeletedBatch) return false;
      discardingDeletedBatch = true;
      try {
        return await runExclusive(key, async () => {
          await assertLatest(state.knownJobId, state.checkpointRevision, state.payloadRevision);
          if (state.loading) return false;
          const removedFiles = new Set(state.fileItems.filter(belongsToDeletedBatch).map(item => item.file.name));
          if (!removedFiles.size) return true;
          const fileItems = state.fileItems.filter(item => !belongsToDeletedBatch(item));
          if (!fileItems.length) {
            await persistence.clear(key);
            payloadDirty = true;
            payloadJobId = null;
            flushProgress();
            update({ ...initial(), restoring: false });
            return true;
          }

          // Preserve the surviving items and their checkpoints. Increment the
          // payload revision so another tab cannot restore the deleted file.
          const files = state.files.filter(file => !removedFiles.has(file.name));
          const payloadRevision = state.payloadRevision + 1;
          const revision = state.checkpointRevision + 1;
          const importProgress = emptyProgress();
          await persistence.replaceDraft(key, { version: 1, jobId: state.jobId, payloadRevision,
            files, images: state.images, fileItems }, { version: 1, jobId: state.jobId, revision, payloadRevision,
            status: state.status, error: '', importProgress, items: fileItems.map(itemState) });
          payloadDirty = false;
          payloadJobId = state.jobId;
          flushProgress();
          update({ files, fileItems, payloadRevision, checkpointRevision: revision, activeFileIndex: 0, error: '', importProgress });
          return true;
        });
      } finally {
        discardingDeletedBatch = false;
      }
    },
    async clear() { if (running) return false; return runExclusive(key, async () => { await assertLatest(state.knownJobId, state.checkpointRevision, state.payloadRevision); await persistence.clear(key); payloadDirty = true; payloadJobId = null; flushProgress(); update({ ...initial(), restoring: false }); return true; }); },
  };
}
export function getPcpImportSession(accountId, sectorId) {
  const key = JSON.stringify([accountId || '', sectorId || '']);
  if (!sessions.has(key)) sessions.set(key, createPcpImportSession(key, { resetOnComplete: true }));
  return sessions.get(key);
}


