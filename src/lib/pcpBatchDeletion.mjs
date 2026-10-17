const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKETS = new Set(['pcp-piece-images', 'productive-backups']);

/** Object storage is deliberately called only after the database commits its receipt. */
export function createPcpBatchDeletionService(client, runtime) {
  async function listPending(batchId = null, signal) {
    const request = client.rpc('list_pcp_storage_cleanup', { p_batch_id: batchId, p_limit: 100 });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Não foi possível verificar os arquivos pendentes.');
    return data;
  }

  async function drain(batchId = null) {
    let removed = 0;
    for (;;) {
      const pending = await listPending(batchId);
      if (!pending.length) return { complete: true, removed };
      // Reject malformed/unexpected paths before sending any removal request.
      if (pending.length > 100 || pending.some(file => !UUID.test(file.id) || !UUID.test(file.batch_id)
        || (batchId && file.batch_id !== batchId) || !BUCKETS.has(file.bucket_id)
        || typeof file.storage_path !== 'string' || !file.storage_path
        || (file.bucket_id === 'pcp-piece-images' && !file.storage_path.startsWith(`${file.batch_id}/`)))) {
        throw new Error('Manifesto de limpeza inválido. Nenhum arquivo desta página foi removido.');
      }
      for (const bucket of new Set(pending.map(file => file.bucket_id))) {
        const group = pending.filter(file => file.bucket_id === bucket);
        const { error } = await client.storage.from(bucket).remove(group.map(file => file.storage_path));
        if (error) throw error;
        const { data: remaining, error: confirmError } = await client.rpc('confirm_pcp_storage_cleanup', {
          p_ids: group.map(file => file.id),
        });
        if (confirmError) throw confirmError;
        if (typeof remaining !== 'number' || remaining !== 0) {
          throw new Error('Há arquivos ainda presentes ou protegidos. A limpeza permanece pendente para nova tentativa.');
        }
        removed += group.length;
      }
    }
  }

  async function retryCleanup(batchId = null) {
    const guard = runtime.beginLocalWrite();
    try { return await drain(batchId); } finally { guard.finish(); }
  }

  async function deleteBatch(batchId) {
    if (!UUID.test(batchId)) throw new Error('Identificador do lote inválido.');
    const guard = runtime.beginLocalWrite();
    try {
      const { data, error } = await client.rpc('delete_promob_import_batch', { p_batch_id: batchId });
      if (error) throw error; // Never fall back to client-side table deletion.
      if (!data?.success || data.batch_id !== batchId
        || !['hard_deleted', 'cancelled_preserving_history'].includes(data.mode)) {
        throw new Error('Resposta da exclusão não reconhecida. Atualize o histórico para conferir o lote.');
      }
      if (data.mode === 'cancelled_preserving_history') return { ...data, cleanup: { complete: true, removed: 0 } };
      try { return { ...data, cleanup: await drain(batchId) }; }
      catch (cleanupError) {
        // The committed deletion is real; report its separate pending storage
        // outcome, and leave the durable manifest available after page reload.
        return { ...data, cleanup: { complete: false, message: cleanupError.message || 'Limpeza pendente.' } };
      }
    } finally { guard.finish(); }
  }
  return { deleteBatch, listPending, retryCleanup };
}

export function describePcpBatchDeletion(result) {
  if (result.mode === 'cancelled_preserving_history') {
    return 'Lote cancelado. As coletas já realizadas, o arquivo original e as imagens foram preservados no histórico.';
  }
  if (!result.cleanup.complete) return 'Lote excluído. A remoção dos arquivos e imagens está pendente; use “Concluir limpeza de arquivos” no histórico.';
  return result.preserved_shared_files > 0
    ? 'Lote e seus arquivos exclusivos excluídos. Arquivos compartilhados com outros lotes foram preservados.'
    : 'Lote, arquivos e imagens excluídos. Os KPIs foram atualizados.';
}

export function describePcpBatchDeletionError(error) {
  const message = error?.message || 'Não foi possível confirmar a exclusão.';
  const retention = /^Backup não pode ser excluído antes de (\d{2}\/\d{2}\/\d{4})\./.exec(message);
  if (retention) {
    return `Exclusão bloqueada: há um backup protegido até ${retention[1]}. O lote, seus dados e arquivos foram mantidos. A exclusão antecipada exige um administrador.`;
  }
  return `Falha ao excluir importação: ${message}`;
}
