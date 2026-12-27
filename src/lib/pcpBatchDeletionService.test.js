import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), storageFrom: vi.fn(), remove: vi.fn(), context: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc, from: mocks.from, storage: { from: mocks.storageFrom } } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.context }));
import { deletePcpImportBatch, getPendingPcpCleanupBatchIds, refreshAfterPcpBatchDeletion, resumePcpBatchCleanup } from './pcpBatchDeletionService';

const batchId = '00000000-0000-4000-8000-000000000124';
const scope = { sectorId: 'sector-lsm', sectorGeneration: 4 };
const deleted = { success: true, batch_id: batchId, mode: 'hard_deleted', had_production: false, deleted_pieces: 2701, deleted_lots: 26, deleted_orders: 26, storage_cleanup: [] };
const cancelled = { ...deleted, mode: 'cancelled_preserving_history', had_production: true, preserved_readings: 352 };
let verification;
beforeEach(() => {
  vi.clearAllMocks(); mocks.context = { id: scope.sectorId, generation: scope.sectorGeneration };
  localStorage.clear();
  verification = { data: null, error: null };
  mocks.rpc.mockResolvedValue({ data: deleted, error: null });
  mocks.from.mockImplementation(table => {
    if (table !== 'promob_import_batches') throw new Error(`Client cascade forbidden: ${table}`);
    const query = { select: vi.fn(() => query), eq: vi.fn(() => query), maybeSingle: vi.fn(async () => verification) };
    return query;
  });
  mocks.storageFrom.mockReturnValue({ remove: mocks.remove });
  mocks.remove.mockImplementation(async paths => ({ data: paths.map(name => ({ name })), error: null }));
});

describe('retomada de limpeza de importações já excluídas', () => {
  const actorScope = { ...scope, userId: 'same-actor' };
  const withFile = { ...deleted, storage_cleanup: [{ bucket: 'productive-backups', path: 'only-server.csv' }] };
  async function leavePending() {
    mocks.rpc.mockResolvedValue({ data: withFile, error: null });
    mocks.remove.mockResolvedValue({ data: [], error: null });
    await deletePcpImportBatch(batchId, actorScope);
    mocks.rpc.mockClear(); mocks.remove.mockClear();
  }
  it('guarda somente ID por usuário/setor antes do primeiro pedido Storage', async () => {
    mocks.rpc.mockResolvedValue({ data: withFile, error: null });
    mocks.remove.mockImplementation(async () => {
      expect(getPendingPcpCleanupBatchIds(actorScope)).toEqual([batchId]);
      return { data: [], error: null };
    });
    await deletePcpImportBatch(batchId, actorScope);
    const value = localStorage.getItem(localStorage.key(0));
    expect(JSON.parse(value)).toEqual([batchId]);
    expect(value).not.toContain('only-server'); expect(value).not.toContain('password');
  });
  it('recupera a pendência após nova leitura e usa exclusivamente o replay protegido', async () => {
    await leavePending();
    expect(getPendingPcpCleanupBatchIds({ ...actorScope })).toEqual([batchId]);
    mocks.rpc.mockResolvedValue({ data: { ...withFile, idempotent: true }, error: null });
    mocks.remove.mockImplementation(async paths => ({ data: paths.map(name => ({ name })), error: null }));
    expect(await resumePcpBatchCleanup(batchId, actorScope)).toMatchObject({ verified: true, storage: { pending: 0 } });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('resume_deleted_pcp_cleanup_v1', { p_batch_id: batchId });
    expect(getPendingPcpCleanupBatchIds(actorScope)).toEqual([]);
  });
  it('não usa a fila de outro usuário nem de outro setor', async () => {
    await leavePending();
    expect(getPendingPcpCleanupBatchIds({ ...actorScope, userId: 'other-actor' })).toEqual([]);
    expect(getPendingPcpCleanupBatchIds({ ...actorScope, sectorId: 'sector-cs' })).toEqual([]);
    await expect(resumePcpBatchCleanup(batchId, { ...actorScope, userId: 'other-actor' })).rejects.toThrow('Não há uma pendência');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('revogação no servidor mantém pendência e impede qualquer remoção', async () => {
    await leavePending();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Permissão revogada' } });
    await expect(resumePcpBatchCleanup(batchId, actorScope)).rejects.toThrow('Permissão revogada');
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(getPendingPcpCleanupBatchIds(actorScope)).toEqual([batchId]);
  });
  it('IDs locais adulterados nunca chamam o RPC de exclusão de um lote ativo', async () => {
    await leavePending();
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'A importação ainda existe' } });
    await expect(resumePcpBatchCleanup(batchId, actorScope)).rejects.toThrow('ainda existe');
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('resume_deleted_pcp_cleanup_v1', { p_batch_id: batchId });
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it('falha desconhecida da exclusão inicial não cria uma fila que afirme lote excluído', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'network' } });
    await expect(deletePcpImportBatch(batchId, actorScope)).rejects.toThrow('network');
    expect(getPendingPcpCleanupBatchIds(actorScope)).toEqual([]);
  });
  it('lote cancelado ou recibo divergente não é aceito como retomada de hard delete', async () => {
    await leavePending();
    mocks.rpc.mockResolvedValue({ data: cancelled, error: null });
    await expect(resumePcpBatchCleanup(batchId, actorScope)).rejects.toThrow('recibo de importação já excluída');
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});

describe('atomic PCP batch deletion', () => {
  it.each(['42501', '57014', 'PGRST202', '42883', '500'])('propagates RPC %s without storage cleanup or a client cascade', async code => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: `RPC failed ${code}` } });
    await expect(deletePcpImportBatch(batchId, scope)).rejects.toThrow(`RPC failed ${code}`);
    expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.storageFrom).not.toHaveBeenCalled();
  });

  it.each([null, true, [], {}, { ...deleted, success: false }, { ...deleted, mode: 'deleted' },
    { ...deleted, batch_id: 'different-batch' }, { ...deleted, had_production: undefined },
    { ...deleted, mode: 'cancelled_preserving_history', had_production: false }])('rejects an unconfirmed response %j', async result => {
    mocks.rpc.mockResolvedValue({ data: result, error: null });
    await expect(deletePcpImportBatch(batchId, scope)).rejects.toThrow('O servidor não confirmou');
    expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('verifies the DB result before cleaning only the server manifest', async () => {
    const events = []; let finishRpc;
    mocks.rpc.mockImplementation(() => new Promise(resolve => { finishRpc = result => { events.push('committed'); resolve(result); }; }));
    mocks.from.mockImplementation(table => {
      events.push(`verify:${table}`);
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) }; return query;
    });
    mocks.remove.mockImplementation(async paths => { events.push('storage'); return { data: paths.map(name => ({ name })), error: null }; });
    const pending = deletePcpImportBatch(batchId, scope);
    expect(mocks.remove).not.toHaveBeenCalled();
    finishRpc({ data: { ...deleted, storage_cleanup: [{ bucket: 'productive-backups', path: '2026/10/server-original.csv' }] }, error: null });
    expect(await pending).toMatchObject({ verified: true, storage: { requested: 1, removed: 1, pending: 0 } });
    expect(events).toEqual(['committed', 'verify:promob_import_batches', 'storage']);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('delete_promob_import_batch', { p_batch_id: batchId });
  });

  it('preserves all files and productive history when cancellation is confirmed', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...cancelled, storage_cleanup: [{ bucket: 'productive-backups', path: 'never-remove.csv' }] }, error: null });
    verification = { data: { id: batchId, status: 'cancelled' }, error: null };
    expect(await deletePcpImportBatch(batchId, scope)).toMatchObject({ mode: 'cancelled_preserving_history', verified: true, preserved_readings: 352 });
    expect(mocks.storageFrom).not.toHaveBeenCalled();
  });

  it.each([{ data: { id: batchId, status: 'processed' }, error: null }, { data: null, error: { code: '42501' } }])('does not claim verification or remove files if the postflight disagrees: %j', async result => {
    verification = result;
    mocks.rpc.mockResolvedValue({ data: { ...deleted, storage_cleanup: [{ bucket: 'productive-backups', path: 'retained.csv' }] }, error: null });
    const response = await deletePcpImportBatch(batchId, scope);
    expect(response.verified).toBe(false); expect(response.warnings[0]).toContain('conferência do estado');
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('does not validate a cancellation whose header disappeared', async () => {
    mocks.rpc.mockResolvedValue({ data: cancelled, error: null });
    expect(await deletePcpImportBatch(batchId, scope)).toMatchObject({ verified: false });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('reports pending physical cleanup without inventing a failed DB deletion', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...deleted, storage_cleanup: [{ bucket: 'productive-backups', path: 'forbidden.csv' }] }, error: null });
    mocks.remove.mockResolvedValue({ data: null, error: { code: '403' } });
    const response = await deletePcpImportBatch(batchId, scope);
    expect(response).toMatchObject({ verified: true, mode: 'hard_deleted', storage: { requested: 1, removed: 0, pending: 1 } });
    expect(response.warnings[0]).toContain('1 arquivo(s)');
  });

  it('detects silent Storage omissions instead of counting requested paths as removed', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...deleted, storage_cleanup: [{ bucket: 'productive-backups', path: 'invisible.csv' }] }, error: null });
    mocks.remove.mockResolvedValue({ data: [], error: null });
    expect(await deletePcpImportBatch(batchId, scope)).toMatchObject({ storage: { pending: 1, removed: 0 } });
  });

  it('does not paginate business rows and cleans more than 1000 server targets in bounded chunks', async () => {
    const files = Array.from({ length: 1459 }, (_, index) => ({ bucket: 'pcp-piece-images', path: `${batchId}/${index}.bmp` }));
    mocks.rpc.mockResolvedValue({ data: { ...deleted, deleted_pieces: 50001, storage_cleanup: files }, error: null });
    expect(await deletePcpImportBatch(batchId, scope)).toMatchObject({ verified: true, storage: { requested: 1459, removed: 1459, pending: 0 } });
    expect(mocks.rpc).toHaveBeenCalledTimes(1); expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledTimes(15);
    expect(mocks.remove.mock.calls.every(([paths]) => paths.length <= 100)).toBe(true);
    expect(mocks.remove.mock.calls.flatMap(([paths]) => paths)).toEqual(files.map(file => file.path));
  });

  it.each([undefined, [{ bucket: 'unknown', path: 'file' }], [{ bucket: 'productive-backups', path: '../outside.csv' }],
    [{ bucket: 'pcp-piece-images', path: 'foreign-batch/drawing.bmp' }]])('preserves files for an absent or invalid server manifest %j', async storage_cleanup => {
    mocks.rpc.mockResolvedValue({ data: { ...deleted, storage_cleanup }, error: null });
    const response = await deletePcpImportBatch(batchId, scope);
    expect(response.verified).toBe(true); expect(response.warnings[0]).toContain('lista válida'); expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('refuses stale sector state before calling the RPC', async () => {
    mocks.context.generation += 1;
    await expect(deletePcpImportBatch(batchId, scope)).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not remove physical files when the sector changed while the RPC was in flight', async () => {
    mocks.rpc.mockImplementation(async () => { mocks.context = { id: 'other-sector', generation: 5 }; return { data: deleted, error: null }; });
    await expect(deletePcpImportBatch(batchId, scope)).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('refreshes the real operational/query families after commit and keeps inactive scopes inactive', async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    expect(await refreshAfterPcpBatchDeletion({ invalidateQueries })).toBe(true);
    const filter = invalidateQueries.mock.calls[0][0];
    for (const key of ['pcp-v3', 'pcp-history-images', 'order-consultation', 'pcp-batches', 'general-lot-tracking', 'lotIntegrityData', 'production-lots', 'dashboard-external-completion']) expect(filter.predicate({ queryKey: [key, 'LSM'] })).toBe(true);
    expect(filter.refetchType).toBe('active'); expect(filter.predicate({ queryKey: ['unrelated'] })).toBe(false);
    for (const key of ['production-daily-goals', 'productionDailyGoals', 'workday-calendar', 'machines-admin-list']) expect(filter.predicate({ queryKey: [key] })).toBe(false);
  });
});

describe('concorrência e repetição segura da exclusão', () => {
  it.each(['57014', '55P03', 'PGRST003'])('retoma somente rollback confirmado %s com o mesmo lote', async code => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'Operação temporariamente ocupada' } });
    await expect(deletePcpImportBatch(batchId, scope)).resolves.toMatchObject({ verified: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls.every(([name, payload]) => name === 'delete_promob_import_batch' && payload.p_batch_id === batchId)).toBe(true);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });
  it('limita tentativas e preserva o código sem remover arquivos após falha', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '55P03', message: 'Lote ocupado' } });
    await expect(deletePcpImportBatch(batchId, scope)).rejects.toMatchObject({ code: '55P03', message: 'Lote ocupado' });
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it.each(['42501', 'NETWORK_ERROR'])('não repete autorização negada ou resultado incerto %s', async code => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: 'Confira o estado salvo' } });
    await expect(deletePcpImportBatch(batchId, scope)).rejects.toMatchObject({ code });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it('um lote aguardando disputa não bloqueia a operação de outro lote', async () => {
    const other = '00000000-0000-4000-8000-000000000125';
    mocks.rpc.mockImplementationOnce(async () => ({ data: null, error: { code: '55P03', message: 'Lote ocupado' } }))
      .mockImplementation(async (_name, { p_batch_id }) => ({ data: { ...deleted, batch_id: p_batch_id }, error: null }));
    const waiting = deletePcpImportBatch(batchId, scope);
    await expect(deletePcpImportBatch(other, scope)).resolves.toMatchObject({ batch_id: other, verified: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    await expect(waiting).resolves.toMatchObject({ batch_id: batchId, verified: true });
  });
  it('interrompe repetição quando a conta muda', async () => {
    mocks.context.accountId = 'actor';
    mocks.rpc.mockImplementation(async () => {
      mocks.context.accountId = 'other';
      return { data: null, error: { code: '55P03', message: 'Lote ocupado' } };
    });
    await expect(deletePcpImportBatch(batchId, { ...scope, userId: 'actor' })).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});

