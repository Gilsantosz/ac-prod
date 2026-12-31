import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// IndexedDB mínimo: o bastante para a fila de coleta ler, gravar e percorrer os índices.
const store = new Map();
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
const request = (run) => { const req = {}; setTimeout(() => { req.result = run(); req.onsuccess?.({ target: req }); }, 0); return req; };
const cursor = (values) => {
  const req = {}; let position = 0;
  const emit = () => setTimeout(() => {
    const value = values[position];
    req.onsuccess?.({ target: { result: value ? { value, primaryKey: value.client_event_id, continue: () => { position += 1; emit(); } } : null } });
  }, 0);
  emit(); return req;
};
const db = {
  transaction: () => {
    const tx = {}; setTimeout(() => tx.oncomplete?.(), 25);
    const index = {
      getAll: (status) => request(() => [...store.values()].filter(item => item.status === status)),
      openCursor: (range) => cursor([...store.values()].filter(item => item.status === range.lower[0]
        && (range.lower.length < 3 || item.source_mode === range.lower[1]))),
    };
    tx.objectStore = () => ({ put: item => { store.set(item.client_event_id, item); return request(() => null); },
      get: id => request(() => store.get(id)), getAll: () => request(() => [...store.values()]), index: () => index });
    return tx;
  },
};
vi.stubGlobal('indexedDB', { open: () => { const req = { result: db }; setTimeout(() => req.onsuccess?.({ target: req }), 0); return req; } });

const { sectorRuntime } = await import('@/lib/sectorWorkspaceRuntime.mjs');
const { getPendingCollectionEvents, getQueueStats, getUnresolvedCollectionEvents, processCollectionEvent, retryErrors } = await import('@/lib/collectionEventQueue');
const { flushCollectionMicroBatchQueue } = await import('@/lib/collectionMicroBatchQueue');

const LSM = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', active: true, cells: [{ name: 'Corte' }] };
const CS = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', active: true, cells: [{ name: 'Corte ‹CS›' }] };
const reading = (id, sector, extra = {}) => store.set(id, { client_event_id: id, sector_id: sector?.id, status: 'pending', source_mode: 'live',
  event_kind: 'production_stage', pipeline_version: 3, cell_name: 'Corte', operator_session_id: id, created_at_client: `2026-12-30T10:00:0${store.size}.000Z`, ...extra });
const ids = events => events.map(event => event.client_event_id).sort();
const approve = sent => async batch => { sent.push(...ids(batch)); return batch.map(event => ({ client_event_id: event.client_event_id, status_sincronizacao: 'sincronizada', collection_state: 'approved', result: { status: 'approved' } })); };

describe('leituras guardadas no aparelho pertencem ao setor em que foram feitas', () => {
  beforeEach(() => { store.clear(); sectorRuntime.reset(); sectorRuntime.enable(); });
  afterEach(() => sectorRuntime.reset());

  it('no CS não envia, não conta e não reprocessa as leituras do LSM', async () => {
    reading('lsm-1', LSM); reading('lsm-erro', LSM, { status: 'error', sync_started_at: '2026-12-30T10:00:00.000Z' }); reading('cs-1', CS, { cell_name: 'Corte ‹CS›' });
    sectorRuntime.activate(CS);
    expect(ids(await getPendingCollectionEvents())).toEqual(['cs-1']);
    expect(await getUnresolvedCollectionEvents()).toHaveLength(0);
    expect(await getQueueStats()).toMatchObject({ total: 1, pending: 1, error: 0 });
    expect(await retryErrors()).toBe(0);
    const sent = [];
    await flushCollectionMicroBatchQueue(approve(sent));
    expect(sent).toEqual(['cs-1']);
    expect(store.get('lsm-1').status).toBe('pending'); expect(store.get('lsm-erro').status).toBe('error');
    await expect(processCollectionEvent('lsm-1', vi.fn())).rejects.toThrow('outro setor');
    expect(store.get('lsm-1').status).toBe('pending');
  });

  it('ao voltar ao LSM as leituras guardadas são enviadas, inclusive as que tinham falhado', async () => {
    reading('lsm-1', LSM); reading('lsm-erro', LSM, { status: 'error' });
    sectorRuntime.activate(CS); sectorRuntime.activate(LSM);
    expect(await retryErrors()).toBe(1);
    const sent = [];
    await flushCollectionMicroBatchQueue(approve(sent));
    expect(sent.sort()).toEqual(['lsm-1', 'lsm-erro']);
    expect([...store.values()].every(event => event.status === 'synced')).toBe(true);
  });

  it('a troca de setor espera o lote em envio, e o que sobrou não sai pelo setor novo', async () => {
    reading('lsm-1', LSM); reading('lsm-2', LSM);
    sectorRuntime.activate(LSM);
    const sent = [];
    await flushCollectionMicroBatchQueue(async (batch) => {
      expect(() => sectorRuntime.freeze()).toThrow('Conclua o salvamento');
      const result = await approve(sent)(batch);
      setTimeout(() => sectorRuntime.activate(CS), 0); // a pessoa troca de setor assim que o primeiro lote acaba
      return result;
    });
    expect(sent).toHaveLength(1);
    expect([...store.values()].filter(event => event.status === 'pending')).toHaveLength(1);
    expect(sectorRuntime.snapshot().writes).toBe(0);
  });
});
