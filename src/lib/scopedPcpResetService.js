import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { refreshAfterPcpBatchDeletion } from '@/lib/pcpBatchDeletionService';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const KEY = 'leoflow:scoped-pcp-reset:v1:';
export function captureResetScope(userId) {
  const workspace = getWorkspaceContext();
  return { userId, sectorId: workspace?.id, generation: workspace?.generation };
}
export function assertResetScope(scope) {
  const current = getWorkspaceContext();
  if (!scope?.userId || !scope?.sectorId || current?.id !== scope.sectorId || current?.generation !== scope.generation || (current?.accountId && current.accountId !== scope.userId)) throw new Error('O setor mudou. Feche a janela e confira novamente a seleção.');
}
const key = scope => `${KEY}${scope.userId}:${scope.sectorId}`;
export function pendingResetReceipts(scope) {
  try { const ids = JSON.parse(localStorage.getItem(key(scope)) || '[]'); return Array.isArray(ids) ? ids.filter(id => UUID.test(id)) : []; } catch { return []; }
}
function remember(scope, id, pending) {
  try { const ids = pendingResetReceipts(scope).filter(value => value !== id); if (pending) ids.push(id); localStorage.setItem(key(scope), JSON.stringify(ids)); } catch { /* The receipt remains in the server audit. */ }
}
function validateSelection(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => !UUID.test(id)) || new Set(ids).size !== ids.length) throw new Error('Selecione de 1 a 20 lotes distintos.');
}
export async function listResetLots(scope) {
  assertResetScope(scope);
  const rows = [];
  for (let start = 0; start < 5000; start += 500) {
    const { data, error } = await supabase.from('promob_import_batches').select('id,general_lot_code,file_name,status,imported_at,total_parts').order('imported_at', { ascending: false }).range(start, start + 499);
    assertResetScope(scope); if (error) throw error;
    rows.push(...(data || [])); if ((data || []).length < 500) return rows;
  }
  throw new Error('Há mais de 5.000 importações. Refine a consulta no histórico antes de continuar.');
}
export async function previewResetLots(ids, scope) {
  validateSelection(ids); assertResetScope(scope);
  const { data, error } = await supabase.rpc('preview_pcp_lot_reset_v1', { p_batch_ids: ids });
  assertResetScope(scope); if (error) throw error;
  if (!data?.fingerprint || !Array.isArray(data.lots) || data.lots.length !== ids.length || !Array.isArray(data.batch_ids) || data.batch_ids.some(id => !ids.includes(id))) throw new Error('A prévia dos lotes não foi confirmada pelo servidor.');
  return data;
}
export async function cleanupResetReceipt(id, scope) {
  assertResetScope(scope);
  const { data, error } = await supabase.rpc('get_pcp_reset_cleanup_v1', { p_request_id: id });
  assertResetScope(scope); if (error) throw error;
  if (data?.success !== true || data.mode !== 'scoped_reset' || data.request_id !== id || !Array.isArray(data.storage_cleanup)) throw new Error('A exclusão não foi confirmada. Nenhum arquivo será removido.');
  const files = data.storage_cleanup;
  if (files.some(file => !['productive-backups', 'pcp-piece-images'].includes(file.bucket) || typeof file.path !== 'string' || !file.path.trim() || file.path.startsWith('/') || file.path.split('/').includes('..'))) throw new Error('O manifesto de arquivos não foi confirmado.');
  remember(scope, id, true);
  for (const bucket of ['productive-backups', 'pcp-piece-images']) {
    const paths = [...new Set(files.filter(file => file.bucket === bucket).map(file => file.path))];
    for (let start = 0; start < paths.length; start += 100) {
      assertResetScope(scope);
      const { error: removeError } = await supabase.storage.from(bucket).remove(paths.slice(start, start + 100));
      assertResetScope(scope); if (removeError) throw removeError;
    }
  }
  const { data: remaining, error: verifyError } = await supabase.rpc('get_pcp_reset_cleanup_v1', { p_request_id: id });
  assertResetScope(scope); if (verifyError) throw verifyError;
  if (!Array.isArray(remaining?.storage_cleanup) || remaining.storage_cleanup.length) throw new Error('Os registros foram excluídos; ainda há arquivos pendentes. Use Retomar limpeza de arquivos.');
  remember(scope, id, false);
  return data;
}
export async function applyResetLots(preview, requestId, scope) {
  validateSelection(preview.batch_ids); assertResetScope(scope);
  if (!preview.can_apply || !UUID.test(requestId)) throw new Error('Gere uma prévia válida antes de excluir.');
  // Retain only the request ID before sending: a timeout can happen after COMMIT.
  // Recovery only reads the receipt and cleans its committed manifest.
  remember(scope, requestId, true);
  const { data, error } = await supabase.rpc('apply_pcp_lot_reset_v1', { p_batch_ids: preview.batch_ids, p_fingerprint: preview.fingerprint, p_request_id: requestId });
  assertResetScope(scope); if (error) throw error;
  if (data?.success !== true || data.mode !== 'scoped_reset' || data.request_id !== requestId || !Array.isArray(data.batch_ids) || data.batch_ids.length !== preview.batch_ids.length || data.batch_ids.some(id => !preview.batch_ids.includes(id))) throw new Error('A exclusão não foi confirmada. Atualize a lista para conferir os lotes.');
  remember(scope, requestId, true);
  try { await cleanupResetReceipt(requestId, scope); return { ...data, filesPending: false }; }
  catch (cleanupError) { return { ...data, filesPending: true, cleanupError: cleanupError.message }; }
}
export async function refreshAfterReset(queryClient) {
  await refreshAfterPcpBatchDeletion(queryClient);
  await queryClient.invalidateQueries({ predicate: query => ['backup-files', 'google-drive-archive-status', 'scoped-reset-lots', 'replacement-orders', 'replacement-kpis'].includes(query.queryKey?.[0]) });
}
