import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPcpBatchDeletionService, describePcpBatchDeletion, describePcpBatchDeletionError } from '../../src/lib/pcpBatchDeletion.mjs';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const batch = id(1);
function fixture({ files = 2, mode = 'hard_deleted', rpcError, storageError, confirmationError, remaining = 0, malformed = false, falseSuccess = false } = {}) {
  const calls = [];let locks = 0;
  const queue = Array.from({ length: files }, (_, i) => ({ id: id(i + 10), batch_id: batch, bucket_id: 'pcp-piece-images', storage_path: `${batch}/image-${i}.bmp` }));
  if (malformed) queue[0].storage_path = `${id(2)}/wrong.bmp`;
  const client = {
    from() { throw new Error('Unsafe table fallback must never run'); },
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'delete_promob_import_batch') return { data: { success: !falseSuccess, batch_id: batch, mode }, error: rpcError };
      if (name === 'list_pcp_storage_cleanup') return { data: queue.slice(0, 100) };
      if (name === 'confirm_pcp_storage_cleanup') {
        if (confirmationError) return { error: confirmationError };
        if (!remaining) for (let i = queue.length - 1; i >= 0; i--) if (args.p_ids.includes(queue[i].id)) queue.splice(i, 1);
        return { data: remaining };
      }
      throw new Error(name);
    },
    storage: { from: bucket => ({ remove: async paths => { calls.push({ name: 'storage.remove', bucket, paths });return { error: storageError }; } }) },
  };
  const service = createPcpBatchDeletionService(client, { beginLocalWrite: () => { locks++;return { finish: () => { locks--; } }; } });
  return { service, calls, queue, locks: () => locks, client };
}
test('RPC denial throws, does not remove storage or fall back to table deletion', async () => {
  const f = fixture({ rpcError: new Error('denied') });await assert.rejects(f.service.deleteBatch(batch), /denied/);
  assert.deepEqual(f.calls.map(c => c.name), ['delete_promob_import_batch']);assert.equal(f.locks(), 0);
});
test('Existing backup retention denial stays atomic and produces a readable UI explanation', async () => {
  const error = { code: 'P0001', message: 'Backup não pode ser excluído antes de 17/10/2030.\n      Apenas administradores podem forçar exclusão antecipada.' };
  const f = fixture({ rpcError: error });
  await assert.rejects(f.service.deleteBatch(batch), received => received === error);
  assert.deepEqual(f.calls.map(c => c.name), ['delete_promob_import_batch']);assert.equal(f.locks(), 0);
  const message = describePcpBatchDeletionError(error);
  assert.match(message, /backup protegido até 17\/10\/2030/);
  assert.match(message, /O lote, seus dados e arquivos foram mantidos/);
  assert.match(message, /exige um administrador/);
  assert.equal(describePcpBatchDeletionError(new Error('denied')), 'Falha ao excluir importação: denied');
});
test('Cancellation keeps files and truthfully describes preserved history', async () => {
  const f = fixture({ mode: 'cancelled_preserving_history' });const result = await f.service.deleteBatch(batch);
  assert.deepEqual(f.calls.map(c => c.name), ['delete_promob_import_batch']);assert.match(describePcpBatchDeletion(result), /cancelado.*preservados/);assert.equal(f.locks(), 0);
});
test('Storage starts after committed RPC and drains 250 images in chunks of 100/100/50', async () => {
  const f = fixture({ files: 250 });const result = await f.service.deleteBatch(batch);
  assert.equal(f.calls[0].name, 'delete_promob_import_batch');assert.deepEqual(f.calls.filter(c => c.name === 'storage.remove').map(c => c.paths.length), [100, 100, 50]);
  assert.equal(result.cleanup.complete, true);assert.equal(result.cleanup.removed, 250);assert.equal(f.queue.length, 0);assert.equal(f.locks(), 0);
});
for (const failure of [{ storageError: new Error('offline') }, { confirmationError: new Error('expired session') }, { remaining: 1 }]) {
  test(`Partial cleanup remains durable and never reports all files removed: ${Object.keys(failure)[0]}`, async () => {
    const f = fixture(failure);const result = await f.service.deleteBatch(batch);
    assert.equal(result.mode, 'hard_deleted');assert.equal(result.cleanup.complete, false);assert.equal(f.queue.length, 2);
    assert.match(describePcpBatchDeletion(result), /pendente/);assert.equal(f.locks(), 0);
  });
}
test('Fresh client can retry persistent manifest without replaying deletion', async () => {
  const f = fixture();await f.service.retryCleanup();assert.equal(f.calls.some(c => c.name === 'delete_promob_import_batch'), false);assert.equal(f.queue.length, 0);
});
test('Malformed cross-batch image path aborts storage processing', async () => {
  const f = fixture({ malformed: true });const result = await f.service.deleteBatch(batch);assert.equal(result.cleanup.complete, false);
  assert.equal(f.calls.some(c => c.name === 'storage.remove'), false);
});
test('Malformed/no success RPC result fails closed', async () => {
  const f = fixture({ falseSuccess: true });await assert.rejects(f.service.deleteBatch(batch), /não reconhecida/);
  assert.equal(f.calls.some(c => c.name === 'storage.remove'), false);
});
test('UI requires accurate confirmation and shows a resumable cleanup affordance', async () => {
  const source = await readFile('src/pages/PromobIntegration.jsx', 'utf8');
  assert(source.includes('Concluir limpeza de arquivos'));assert(source.includes('Excluir lote'));assert(source.includes('disabled={!canDeleteBatch || isDeletingBatch || isCleaningFiles}'));assert(source.includes('histórico, o original e as imagens serão preservados'));
  assert(!source.includes('executando deleção em cascata'));assert(!source.includes(".delete().eq('order_code'"));
  assert(source.includes('toast.error(describePcpBatchDeletionError(err))'));
});
test('SQL serializes original references and image uploads; storage catalog is never deleted by SQL', async () => {
  const sql = await readFile('supabase/migrations/20261017172500_pcp_deletion_storage_manifest.sql', 'utf8');
  assert.equal((sql.match(/pg_advisory_xact_lock\(hashtextextended\('pcp-cleanup\/productive-backups\//g) || []).length, 2);
  assert(sql.indexOf('pg_advisory_xact_lock') < sql.indexOf('with candidates as'));
  assert(!/lock table/i.test(sql));assert(sql.includes('private.guard_pcp_auxiliary_delete'));assert(sql.includes('for key share'));assert(!/delete\s+from\s+storage\.objects/i.test(sql));
  assert(sql.includes('p.lot_id=any(lots) or p.pcp_import_batch_id=p_batch_id) and not(p.id=any(pieces))'));
  assert(sql.startsWith("begin;\n-- Bound DDL waits too:"));
  assert(sql.includes("set local lock_timeout = '2s';"));assert(sql.includes("set local statement_timeout = '30s';"));
});
