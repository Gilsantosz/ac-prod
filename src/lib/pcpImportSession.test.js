import { describe, expect, it, vi } from 'vitest';
import { createPcpImportSession } from './pcpImportSession';

vi.mock('./pcpImportPersistence', () => ({ pcpImportPersistence: {} }));
vi.mock('./pcpImportLock', () => ({ withPcpImportLock: vi.fn() }));

const key = '["account-a","sector-a"]';
const scope = { accountId: 'account-a', sectorId: 'sector-a', generation: 1 };
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const paused = () => Object.assign(new Error('Pausa confirmada.'), { code: 'PCP_IMPORT_PAUSED' });
const copyCheckpoint = value => value && JSON.parse(JSON.stringify(value));
function copyPayload(value) {
  return value && { ...value, files: [...value.files], images: [...value.images],
    fileItems: value.fileItems.map(item => ({ ...item, preview: item.preview && { ...item.preview, validRows: item.preview.validRows?.map(row => ({ ...row })) } })) };
}
function fixture(name = '15955.csv', count = 100) {
  const file = new File(['original'], name, { type: 'text/csv' });
  return { id: name, file, preview: { validRows: Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, piece_id: `piece-${i}` })),
    order_code: '149567', lot_code: '15955', processed_rows: 0, committed: false } };
}
function saved(item = fixture(), { jobId = 'job-a', revision = 4, payloadRevision = 0, status = 'paused', processed = 50 } = {}) {
  return { version: 1, jobId, payloadRevision, files: [item.file], images: [], fileItems: [item],
    checkpoint: { version: 1, jobId, revision, payloadRevision, status, error: '',
      importProgress: { currentFileIndex: 1, currentFileName: item.file.name, processed, total: item.preview.validRows.length },
      items: [{ id: item.id, preview: { import_batch_id: 'batch-a', raw_xml_storage_path: 'a/original.csv', processed_rows: processed, committed: false } }] } };
}
function persistence(initial = null) {
  let payload = initial && copyPayload(initial);
  let checkpoint = copyCheckpoint(initial?.checkpoint);
  const api = {
    load: vi.fn(async () => payload && { ...copyPayload(payload), checkpoint: copyCheckpoint(checkpoint) }),
    savePayload: vi.fn(async (_key, value) => { payload = copyPayload(value); }),
    saveCheckpoint: vi.fn(async (_key, value) => { checkpoint = copyCheckpoint(value); }),
    replaceDraft: vi.fn(async (_key, nextPayload, nextCheckpoint) => {
      payload = copyPayload(nextPayload);
      checkpoint = copyCheckpoint(nextCheckpoint);
    }),
    clear: vi.fn(async () => { payload = null; checkpoint = null; }),
    replace(value) { payload = value && copyPayload(value); checkpoint = copyCheckpoint(value?.checkpoint); },
    read: () => payload && { ...copyPayload(payload), checkpoint: copyCheckpoint(checkpoint) },
  };
  return api;
}
function create(options = {}) {
  const store = options.persistence || persistence();
  const execute = options.execute || vi.fn(async ({ items }) => { items.forEach(item => { item.preview.committed = true; item.preview.processed_rows = item.preview.validRows.length; }); });
  const runExclusive = options.runExclusive || vi.fn(async (_key, operation) => operation());
  return { session: createPcpImportSession(key, { ...options, persistence: store, execute, runExclusive }), store, execute, runExclusive };
}
async function prepare(session, item = fixture()) {
  await session.hydrate();
  session.set('files', [item.file]);
  session.set('fileItems', [item]);
  return item;
}

describe('Sessão durável de importação PCP', () => {
  it('remove só o lote excluído da retomada e libera o mesmo arquivo depois que os demais terminam', async () => {
    const removed = fixture('excluido.csv');
    const retained = fixture('preservado.csv');
    const snapshot = saved(removed);
    snapshot.files.push(retained.file);
    snapshot.fileItems.push(retained);
    snapshot.checkpoint.items.push({ id: retained.id, preview: { import_batch_id: 'batch-b', processed_rows: 25 } });
    const { session, store, execute } = create({ persistence: persistence(snapshot), resetOnComplete: true });
    const staleTab = create({ persistence: store });
    await session.hydrate();
    await staleTab.session.hydrate();

    await session.discardDeletedBatch('batch-a');

    expect(session.getSnapshot().files).toEqual([retained.file]);
    expect(store.read().checkpoint.items).toEqual([{ id: retained.id, preview: expect.objectContaining({ import_batch_id: 'batch-b', processed_rows: 25 }) }]);
    await staleTab.session.start(scope);
    expect(staleTab.execute).not.toHaveBeenCalled();
    expect(staleTab.session.getSnapshot().files).toEqual([retained.file]);
    await session.start(scope);
    expect(execute.mock.calls[0][0].items.map(item => item.id)).toEqual([retained.id]);

    await prepare(session, fixture(removed.file.name));
    await session.start(scope);
    expect(execute.mock.calls[1][0].items[0].preview.import_batch_id).toBeUndefined();
    expect(session.getSnapshot().status).toBe('completed');
  });

  it('libera a seleção depois da exclusão do único lote do rascunho pausado', async () => {
    const { session, store } = create({ persistence: persistence(saved()) });
    await session.hydrate();
    await session.discardDeletedBatch('batch-a');
    expect(session.getSnapshot()).toMatchObject({ files: [], fileItems: [], status: 'idle', knownJobId: null });
    expect(store.read()).toBeNull();
  });

  it('restaura o vínculo e hash do job servidor pelo checkpoint sem duplicar o payload do arquivo', async () => {
    const receipt = {job_id:'server-job-a',state:'queued',durable:true,processed:50,total:100};
    const execute = vi.fn(async ({items,onCheckpoint}) => {
      Object.assign(items[0].preview,{durable_job_id:receipt.job_id,durable_file_hash:'a'.repeat(64),durable_receipt:receipt,processed_rows:50});
      await onCheckpoint({phase:'server',durable:true,processed:50,total:100});
      throw paused();
    });
    const first=create({execute});await prepare(first.session);await first.session.start(scope);
    expect(first.store.read().checkpoint.items[0].preview).toMatchObject({durable_job_id:receipt.job_id,durable_file_hash:'a'.repeat(64),durable_receipt:receipt});
    expect(first.store.read().checkpoint.items[0].preview.validRows).toBeUndefined();
    const reopened=create({persistence:first.store});await reopened.session.hydrate();
    expect(reopened.session.getSnapshot().fileItems[0].preview).toMatchObject({durable_job_id:receipt.job_id,durable_file_hash:'a'.repeat(64),durable_receipt:receipt,processed_rows:50});
    expect(first.store.savePayload).toHaveBeenCalledOnce();
  });
  it('hidrata uma vez, recupera blocos confirmados por id e converte runner interrompido em pausa', async () => {
    const snapshot = saved(fixture(), { status: 'running', processed: 50 });
    snapshot.checkpoint.items.unshift({ id: 'outro-arquivo', preview: { processed_rows: 99 } });
    const { session, store } = create({ persistence: persistence(snapshot) });

    await Promise.all([session.hydrate(), session.hydrate()]);

    const state = session.getSnapshot();
    expect(store.load).toHaveBeenCalledExactlyOnceWith(key);
    expect(state).toMatchObject({ jobId: 'job-a', knownJobId: 'job-a', checkpointRevision: 4, status: 'paused', restored: true, restoring: false });
    expect(state.fileItems[0].preview).toMatchObject({ import_batch_id: 'batch-a', processed_rows: 50, committed: false });
    expect(state.fileItems[0].preview.validRows).toHaveLength(100);
    expect(store.savePayload).not.toHaveBeenCalled();
    expect(store.saveCheckpoint).not.toHaveBeenCalled();
  });

  it('ignora checkpoint de outro job e preserva a seleção atual durante hidratação lenta', async () => {
    const snapshot = saved();
    snapshot.checkpoint.jobId = 'outro-job';
    const first = create({ persistence: persistence(snapshot) });
    await first.session.hydrate();
    expect(first.session.getSnapshot().checkpointRevision).toBe(0);
    expect(first.session.getSnapshot().fileItems[0].preview.processed_rows).toBe(0);

    const pending = deferred();
    const store = persistence(snapshot);
    store.load.mockReturnValueOnce(pending.promise);
    const { session } = create({ persistence: store });
    const hydration = session.hydrate();
    const local = fixture('local.csv');
    session.set('files', [local.file]);
    session.set('fileItems', [local]);
    pending.resolve(snapshot);
    await hydration;
    expect(session.getSnapshot().fileItems[0]).toBe(local);
    expect(session.getSnapshot().files).toEqual([local.file]);
    expect(session.getSnapshot().restoring).toBe(false);
  });

  it('grava o payload só uma vez ao pausar e retomar sem trocar arquivos', async () => {
    const execute = vi.fn()
      .mockImplementationOnce(async ({ items, onCheckpoint }) => {
        items[0].preview.import_batch_id = 'batch-a';
        items[0].preview.processed_rows = 50;
        await onCheckpoint({ processed: 50, total: 100 });
        throw paused();
      })
      .mockImplementationOnce(async ({ items, onCheckpoint }) => {
        expect(items[0].preview.processed_rows).toBe(50);
        items[0].preview.processed_rows = 100;
        items[0].preview.committed = true;
        await onCheckpoint({ processed: 100, total: 100 });
      });
    const { session, store } = create({ execute });
    await prepare(session);

    await session.start(scope);
    expect(session.getSnapshot()).toMatchObject({ status: 'paused', importing: false });
    expect(store.read().checkpoint).toMatchObject({ status: 'paused', importProgress: { processed: 50 } });
    const firstJob = session.getSnapshot().jobId;
    await session.start(scope);

    expect(execute).toHaveBeenCalledTimes(2);
    expect(store.savePayload).toHaveBeenCalledTimes(1);
    expect(store.load).toHaveBeenCalledTimes(3);
    expect(session.getSnapshot()).toMatchObject({ jobId: firstJob, status: 'completed', importing: false });
    expect(store.read().checkpoint).toMatchObject({ status: 'completed', importProgress: { processed: 100 }, items: [{ preview: { committed: true, processed_rows: 100 } }] });
    expect(store.read().checkpoint.items[0].preview.validRows).toBeUndefined();
  });

  it('verifica o payload salvo sob o lock na retomada sem regravar os arquivos', async () => {
    const { session, store, execute } = create({ persistence: persistence(saved()) });
    await session.hydrate();
    store.load.mockClear();

    await session.start(scope);

    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][0].items[0].preview.processed_rows).toBe(100);
    expect(store.load).toHaveBeenCalledExactlyOnceWith(key);
    expect(store.savePayload).not.toHaveBeenCalled();
    expect(store.read().checkpoint.status).toBe('completed');
  });

  it.each(['files', 'images', 'fileItems'])('persiste novamente quando %s muda antes da retomada', async (field) => {
    const execute = vi.fn().mockRejectedValue(paused());
    const { session, store } = create({ execute });
    const item = await prepare(session);
    await session.start(scope);
    const replacements = { files: [new File(['novo'], 'revisado.csv')], images: [new File(['imagem'], 'piece.png')], fileItems: [{ ...item, id: 'novo-item' }] };
    session.set(field, replacements[field]);

    await session.start(scope);

    expect(store.savePayload).toHaveBeenCalledTimes(2);
    expect(store.savePayload.mock.calls[1][1][field]).toBe(replacements[field]);
  });

  it.each(['files', 'images', 'fileItems'])('não regrava payload quando set de %s mantém a mesma referência', async (field) => {
    const { session, store } = create({ execute: vi.fn().mockRejectedValue(paused()) });
    await prepare(session);
    await session.start(scope);
    const existing = session.getSnapshot()[field];
    const jobId = session.getSnapshot().jobId;
    session.set(field, current => current);
    expect(session.getSnapshot()[field]).toBe(existing);

    await session.start(scope);

    expect(session.getSnapshot().jobId).toBe(jobId);
    expect(store.savePayload).toHaveBeenCalledTimes(1);
  });

  it.each(['job', 'revision', 'payloadRevision'])('recupera alteração de %s feita por outra aba antes de qualquer escrita', async (change) => {
    const { session, store, execute } = create({ persistence: persistence(saved()) });
    await session.hydrate();
    store.load.mockClear();
    const revision = change === 'payloadRevision' ? 4 : 8;
    const newer = saved(fixture('outro.csv'), { jobId: change === 'job' ? 'job-b' : 'job-a', revision, payloadRevision: change === 'payloadRevision' ? 1 : 0, processed: 75 });
    store.replace(newer);

    await session.start(scope);

    expect(store.load).toHaveBeenCalledExactlyOnceWith(key);
    expect(store.savePayload).not.toHaveBeenCalled();
    expect(store.saveCheckpoint).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ jobId: newer.jobId, checkpointRevision: revision, status: 'failed', error: expect.stringContaining('outra aba') });
    expect(session.getSnapshot().fileItems[0].file.name).toBe('outro.csv');
    expect(session.getSnapshot().fileItems[0].preview.processed_rows).toBe(75);
  });

  it('detecta quando uma aba antiga reescreve o payload e cai antes de atualizar o checkpoint', async () => {
    const store = persistence(saved(fixture(), { payloadRevision: 1 }));
    const { session } = create({ persistence: store });
    await session.hydrate();
    store.load.mockClear();
    const legacyWrite = saved(fixture('legacy.csv'), { payloadRevision: 0 });
    store.replace(legacyWrite);

    await session.start(scope);

    expect(store.load).toHaveBeenCalledExactlyOnceWith(key);
    expect(store.savePayload).not.toHaveBeenCalled();
    expect(store.saveCheckpoint).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ status: 'failed', checkpointRevision: 4, payloadRevision: 0, error: expect.stringContaining('outra aba') });
    expect(session.getSnapshot().fileItems[0].file.name).toBe('legacy.csv');
  });

  it('não recria uma importação apagada por uma aba antiga depois da hidratação', async () => {
    const { session, store, execute } = create({ persistence: persistence(saved()) });
    await session.hydrate();
    store.load.mockClear();
    store.replace(null);

    await session.start(scope);

    expect(store.load).toHaveBeenCalledExactlyOnceWith(key);
    expect(execute).not.toHaveBeenCalled();
    expect(store.savePayload).not.toHaveBeenCalled();
    expect(store.saveCheckpoint).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ jobId: null, knownJobId: null, files: [], fileItems: [], status: 'failed', error: expect.stringContaining('outra aba') });
  });

  it('mantém o runner após sair da rota, pausa depois do bloco confirmado e persiste antes de soltar o lock', async () => {
    const block = deferred();
    const started = deferred();
    const store = persistence();
    const onComplete = vi.fn();
    const execute = vi.fn(async ({ items, shouldPause, onCheckpoint, onProgress }) => {
      started.resolve();
      await block.promise;
      items[0].preview.processed_rows = 50;
      await onCheckpoint({ processed: 50, total: 100 });
      onProgress({ processed: 50, total: 100 });
      expect(shouldPause()).toBe(true);
      throw paused();
    });
    const runExclusive = vi.fn(async (_key, operation) => {
      await operation();
      expect(store.read().checkpoint).toMatchObject({ status: 'paused', items: [{ preview: { processed_rows: 50 } }] });
    });
    const { session } = create({ persistence: store, execute, runExclusive });
    await prepare(session);
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);
    const run = session.start(scope, { onComplete });
    await started.promise;
    expect(session.start(scope)).toBe(run);
    unsubscribe();
    const callsAtUnmount = listener.mock.calls.length;
    session.pause();
    block.resolve();
    await run;

    expect(listener).toHaveBeenCalledTimes(callsAtUnmount);
    expect(execute).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ importing: false, status: 'paused' });
    expect(store.read().checkpoint.importProgress.processed).toBe(50);
  });

  it('não escreve checkpoints quando a outra aba é dona do lock', async () => {
    const { session, store, execute } = create({ runExclusive: vi.fn().mockRejectedValue(new Error('Importação em outra aba.')) });
    await prepare(session);
    store.load.mockClear();

    await session.start(scope);

    expect(execute).not.toHaveBeenCalled();
    expect(store.load).not.toHaveBeenCalled();
    expect(store.savePayload).not.toHaveBeenCalled();
    expect(store.saveCheckpoint).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ status: 'failed', importing: false, error: 'Importação em outra aba.' });
  });

  it('mantém sucesso confirmado mesmo se a notificação de conclusão falhar depois da saída da rota', async () => {
    const { session, store } = create({ resetOnComplete: true });
    await prepare(session);
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);
    unsubscribe();
    const onComplete = vi.fn(() => { throw new Error('A rota foi desmontada.'); });

    await session.start(scope, { onComplete });

    expect(onComplete).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
    expect(store.clear).toHaveBeenCalledExactlyOnceWith(key);
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', importing: false, files: [], images: [], fileItems: [], knownJobId: null,
      lastCompletion: { batches: [{ name: '15955.csv', pieces: 100 }] } });
  });

  it('finaliza a importação sem esperar notificação assíncrona e absorve sua rejeição tardia', async () => {
    const { session, store } = create();
    await prepare(session);
    let rejectNotification;
    const notification = new Promise((_resolve, reject) => { rejectNotification = reject; });
    const onComplete = vi.fn(() => notification);

    await session.start(scope, { onComplete });

    expect(onComplete).toHaveBeenCalledOnce();
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', importing: false });
    expect(store.read().checkpoint.status).toBe('completed');
    rejectNotification(new Error('A atualização assíncrona da rota falhou.'));
    await Promise.resolve();
    await Promise.resolve();
    expect(session.getSnapshot().status).toBe('completed');
  });

  it.each(['checkpoint', 'terminal'])('limita notificações de imagem e confirma o último progresso no %s', async (flushAt) => {
    vi.useFakeTimers();
    try {
      const listener = vi.fn();
      const execute = vi.fn(async ({ items, onProgress, onCheckpoint }) => {
        const beforeBurst = listener.mock.calls.length;
        for (let completed = 1; completed <= 1_000; completed++) {
          onProgress({ phase: 'images', processed: 100, total: 100, imagesProcessed: completed, imagesTotal: 1_000 });
        }
        expect(listener.mock.calls.length - beforeBurst).toBeLessThan(10);
        Object.assign(items[0].preview, { committed: true, processed_rows: 100, image_upload_complete: true });
        if (flushAt === 'checkpoint') await onCheckpoint({ phase: 'images', processed: 100, total: 100, imagesProcessed: 1_000, imagesTotal: 1_000 });
      });
      const { session, store } = create({ execute, progressIntervalMs: 40 });
      await prepare(session);
      session.subscribe(listener);

      await session.start(scope);

      expect(session.getSnapshot()).toMatchObject({ status: 'completed', importProgress: { imagesProcessed: 1_000 } });
      expect(store.read().checkpoint).toMatchObject({ status: 'completed', importProgress: { imagesProcessed: 1_000 } });
      const atCompletion = listener.mock.calls.length;
      await vi.advanceTimersByTimeAsync(200);
      expect(listener).toHaveBeenCalledTimes(atCompletion);
      expect(store.savePayload).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('serializa checkpoints concorrentes sem duplicar revisão nem regredir o estado durável', async () => {
    const store = persistence();
    const entered = deferred();
    const released = deferred();
    const save = store.saveCheckpoint.getMockImplementation();
    store.saveCheckpoint.mockImplementation(async (storageKey, value) => {
      if (value.revision === 2) { entered.resolve(); await released.promise; }
      await save(storageKey, value);
    });
    const execute = vi.fn(async ({ items, onCheckpoint }) => {
      const first = onCheckpoint({ processed: 25, total: 100 });
      items[0].preview.processed_rows = 50;
      const second = onCheckpoint({ processed: 50, total: 100 });
      await Promise.all([first, second]);
      Object.assign(items[0].preview, { committed: true, processed_rows: 100 });
    });
    const { session } = create({ persistence: store, execute });
    await prepare(session);

    const pending = session.start(scope);
    await entered.promise;
    expect(store.saveCheckpoint.mock.calls.map(([, checkpoint]) => checkpoint.revision)).toEqual([1, 2]);
    released.resolve();
    await pending;

    expect(store.saveCheckpoint.mock.calls.map(([, checkpoint]) => checkpoint.revision)).toEqual([1, 2, 3, 4]);
    expect(store.read().checkpoint).toMatchObject({ revision: 4, status: 'completed', items: [{ preview: { processed_rows: 100, committed: true } }] });
    expect(store.savePayload).toHaveBeenCalledTimes(1);
  });
});
