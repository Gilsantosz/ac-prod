import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { PRODUCTION_TABLE_QUERY_KEYS } from '@/lib/productionRealtimePolicy';
import { DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT } from '@/lib/dashboardExternalCompletionQuery';
import { invalidateConsultationIdentifierReads } from '@/lib/consultationIdentifierReadCache';
import { getPcpImportSession } from './pcpImportSession';
import { getPcpImageUploadSession } from './pcpImageUploadSession';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORAGE_CHUNK_SIZE = 100;
const STORAGE_BUCKETS = new Set(['productive-backups', 'pcp-piece-images']);
const CLEANUP_KEY = 'leoflow:pcp-deleted-cleanup:v1:';
const RETRYABLE_DATABASE_CODES = new Set(['57014', '55P03', 'PGRST003']);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
// Invalidate projections touched by deletion/cancellation. Configuration,
// goals and unrelated production entry reports are not changed by this RPC.
const changedTables = ['promob_import_batches', 'production_orders', 'production_lots', 'production_lot_items',
  'production_pieces', 'production_realtime_counters', 'production_cell_lot_states', 'production_cell_active_contexts',
  'occurrences', 'quality_nonconformities', 'replacement_orders', 'packing_volumes', 'packing_volume_items'];
const refreshRoots = new Set([
  ...changedTables.flatMap(table => PRODUCTION_TABLE_QUERY_KEYS[table].map(key => key[0])),
  'pcp-v3', 'pcp-batches', 'pcp-history-images', 'order-consultation', 'order-consultation-ongoing-lots',
  'lotIntegrityData', 'lotPiecesFull', 'problematicPieces', 'integrityAuditLogs', 'integrityLogsSearch',
  'lot-events', 'lot-readings', 'joinery-lots', 'joinery-monitor', 'packing-progress',
  DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT,
]);

function assertScope(scope) {
  const current = getWorkspaceContext();
  if (!scope?.sectorId || current?.id !== scope.sectorId || current?.generation !== scope.sectorGeneration
      || current?.accountId && scope.userId && current.accountId !== scope.userId) {
    throw Object.assign(new Error('O setor mudou. Atualize o histórico antes de excluir a importação.'), { code: 'SECTOR_CONTEXT_CHANGED' });
  }
}

const cleanupKey = (scope) => scope?.userId && scope?.sectorId
  ? `${CLEANUP_KEY}${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.sectorId)}` : null;

/** Only batch IDs are retained. No password, token, original document or
 * storage manifest is stored locally; replay authorization is server-side. */
export function getPendingPcpCleanupBatchIds(scope) {
  const key = cleanupKey(scope);
  if (!key) return [];
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(key) || '[]');
    return Array.isArray(parsed) ? [...new Set(parsed.filter(id => typeof id === 'string' && UUID.test(id)))] : [];
  } catch { return []; }
}

function rememberCleanup(batchId, scope, pending) {
  const key = cleanupKey(scope);
  if (!key) return true;
  try {
    if (!globalThis.localStorage) return false;
    const ids = getPendingPcpCleanupBatchIds(scope).filter(id => id !== batchId);
    if (pending) ids.push(batchId);
    if (ids.length) globalThis.localStorage.setItem(key, JSON.stringify(ids));
    else globalThis.localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

function confirmedResult(data, batchId) {
  if (!data || Array.isArray(data) || data.success !== true || data.batch_id !== batchId
      || !['hard_deleted', 'cancelled_preserving_history'].includes(data.mode)
      || data.had_production !== (data.mode === 'cancelled_preserving_history')) {
    throw Object.assign(new Error('O servidor não confirmou a exclusão ou o cancelamento. Atualize o histórico para conferir o estado salvo. Nenhum arquivo físico foi removido.'), { code: 'PCP_DELETE_RESULT_UNCONFIRMED' });
  }
  return data;
}

function cleanupManifest(data, batchId) {
  if (!Array.isArray(data.storage_cleanup)) return null;
  const unique = new Map();
  for (const file of data.storage_cleanup) {
    if (!file || !STORAGE_BUCKETS.has(file.bucket) || typeof file.path !== 'string' || !file.path.trim()
        || file.path.length > 2048 || file.path.startsWith('/') || file.path.split('/').includes('..')
        || (file.bucket === 'pcp-piece-images' && file.path.split('/')[0] !== batchId)) return null;
    unique.set(`${file.bucket}\n${file.path}`, { bucket: file.bucket, path: file.path });
  }
  return [...unique.values()];
}

async function performBatchOperation(batchId, scope, cleanupOnly) {
  if (!UUID.test(batchId || '')) throw new Error('Importação PCP inválida. Atualize o histórico.');
  assertScope(scope);
  let data;
  for (let attempt = 0; ; attempt += 1) {
    assertScope(scope);
    const response = await supabase.rpc(cleanupOnly ? 'resume_deleted_pcp_cleanup_v1' : 'delete_promob_import_batch', { p_batch_id: batchId });
    assertScope(scope);
    if (!response.error) { data = response.data; break; }
    // These codes confirm rollback/no pool connection. Never replay an
    // uncertain network response as a fresh deletion. UUID and scope stay fixed.
    if (!RETRYABLE_DATABASE_CODES.has(response.error.code) || attempt >= 2) {
      throw Object.assign(new Error(response.error.message || 'Não foi possível excluir ou cancelar esta importação.'), { code: response.error.code });
    }
    await wait((attempt + 1) * 500);
  }
  const result = confirmedResult(data, batchId);
  if (cleanupOnly && result.mode !== 'hard_deleted') {
    throw new Error('O servidor não confirmou um recibo de importação já excluída. A limpeza não foi iniciada.');
  }
  const warnings = [];
  let verification;
  try {
    verification = await supabase.from('promob_import_batches').select('id,status').eq('id', batchId).maybeSingle();
  } catch (failure) {
    verification = { error: failure };
  }
  assertScope(scope);
  const verified = !verification.error && (result.mode === 'hard_deleted'
    ? verification.data === null
    : verification.data?.id === batchId && verification.data.status === 'cancelled');
  if (!verified) {
    warnings.push('O servidor respondeu à operação, mas a conferência do estado não foi concluída. Atualize o histórico antes de repetir. Nenhum arquivo físico foi removido.');
    return { ...result, verified: false, warnings, storage: { requested: 0, removed: 0, pending: 0 } };
  }
  // A cancellation retains originals, drawings and all collected history.
  if (result.mode === 'cancelled_preserving_history') {
    return { ...result, verified: true, warnings, storage: { requested: 0, removed: 0, pending: 0 } };
  }
  // Preserve the committed cleanup receipt before any local draft I/O.
  if (!rememberCleanup(batchId, scope, true)) warnings.push('Não foi possível guardar a pendência de limpeza neste navegador. Mantenha esta tela aberta até concluir a remoção dos arquivos.');
  const localSessions = [getPcpImportSession, getPcpImageUploadSession].map(async getSession => {
    const session = getSession(scope.userId, scope.sectorId);
    await session.hydrate();
    assertScope(scope);
    return session.discardDeletedBatch(batchId);
  });
  if ((await Promise.allSettled(localSessions)).some(outcome => outcome.status === 'rejected' || outcome.value === false)) {
    warnings.push('A importação foi excluída. Se a seleção antiga continuar no PCP, cancele a retomada antes de selecionar o arquivo novamente.');
  }
  assertScope(scope);
  const files = cleanupManifest(result, batchId);
  if (files === null) {
    warnings.push('A importação foi excluída. Os arquivos físicos foram preservados porque o servidor não forneceu uma lista válida para limpeza.');
    return { ...result, verified: true, warnings, storage: { requested: 0, removed: 0, pending: 0 } };
  }
  let removed = 0;
  for (const bucket of STORAGE_BUCKETS) {
    const paths = files.filter(file => file.bucket === bucket).map(file => file.path);
    for (let offset = 0; offset < paths.length; offset += STORAGE_CHUNK_SIZE) {
      assertScope(scope);
      const chunk = paths.slice(offset, offset + STORAGE_CHUNK_SIZE);
      try {
        const response = await supabase.storage.from(bucket).remove(chunk);
        assertScope(scope);
        if (response.error) continue;
        // Storage may silently omit objects denied by its policies. Count only
        // names confirmed by the API, never the number of requested paths.
        const confirmed = new Set((Array.isArray(response.data) ? response.data : [])
          .map(file => file.name).filter(name => chunk.includes(name)));
        removed += confirmed.size;
      } catch (failure) {
        if (failure.code === 'SECTOR_CONTEXT_CHANGED') throw failure;
      }
    }
  }
  const pending = files.length - removed;
  if (pending) warnings.push(`A importação foi excluída. ${pending} arquivo(s) físico(s) ainda não tiveram a remoção confirmada; a limpeza precisa ser concluída.`);
  else if (!rememberCleanup(batchId, scope, false)) warnings.push('Os arquivos foram removidos, mas a pendência local não pôde ser atualizada. Uma nova tentativa apenas confere o recibo já concluído.');
  return { ...result, verified: true, warnings, storage: { requested: files.length, removed, pending } };
}

/** The server alone chooses the cascade and preserves collected history. No client-side table deletion. */
export function deletePcpImportBatch(batchId, scope) {
  return performBatchOperation(batchId, scope, false);
}

/** Local IDs are untrusted. This separate RPC can replay an existing deletion
 * receipt only; even a forged local ID can never initiate batch deletion. */
export function resumePcpBatchCleanup(batchId, scope) {
  if (!scope?.userId || !getPendingPcpCleanupBatchIds(scope).includes(batchId)) {
    return Promise.reject(new Error('Não há uma pendência de limpeza registrada para este usuário e setor.'));
  }
  return performBatchOperation(batchId, scope, true);
}

export async function refreshAfterPcpBatchDeletion(queryClient) {
  invalidateConsultationIdentifierReads();
  try {
    await queryClient.invalidateQueries({ predicate: query => refreshRoots.has(query.queryKey?.[0]), refetchType: 'active' });
    return true;
  } catch {
    return false;
  }
}

