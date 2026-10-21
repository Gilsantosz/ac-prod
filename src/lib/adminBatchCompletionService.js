import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { invalidateExternalPackagingQueries } from '@/lib/externalPackagingInvalidation.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const states = new Set(['preview', 'applying', 'completed', 'stopped']);
const changed = () => Object.assign(new Error('A conta ou o setor mudou. Consulte o estado salvo antes de retomar o encerramento.'), { code: 'ADMIN_BATCH_SCOPE_CHANGED' });
const actorKey = user => JSON.stringify([user?.id, user?.role, user?.active !== false, user?.permission_version, user?.permissions]);
export function adminBatchCompletionScope(user, context, getActor = () => user) {
  return { accountId: user?.id, sectorId: context?.id, generation: context?.generation, actorKey: actorKey(user), getActor };
}
export function assertAdminBatchCompletionScope(scope) {
  const actor = scope?.getActor?.(), current = sectorRuntime.snapshot();
  if (!actor || actor.role !== 'admin' || actor.active === false || actorKey(actor) !== scope.actorKey
    || !current.enabled || current.frozen || !current.context || current.context.id !== scope.sectorId
    || current.context.generation !== scope.generation || current.context.accountId !== scope.accountId) throw changed();
}
export function normalizeAdminBatchCompletion(data, batchId, jobId) {
  // Natural completion is an authoritative read-only result, not an
  // administrative declaration or a resumable mutation job.
  if (data?.state === 'already_completed') {
    if (jobId || data.job_id !== null || data.closed !== true || data.source_kind !== 'natural_completion'
      || !UUID.test(data.sector_id || '') || data.created_by !== null || data.batch?.id !== batchId
      || data.batch.production_archived !== true || data.batch.production_closed_at != null
      || data.processed !== 0 || data.total !== 0 || data.summary?.can_apply !== false || data.summary.can_resume !== false
      || !Array.isArray(data.summary.errors) || data.summary.errors.some(message => typeof message !== 'string')) {
      throw new Error('O servidor não confirmou a conclusão natural deste lote. Atualize o Histórico.');
    }
    return data;
  }
  if (!data || Array.isArray(data) || !UUID.test(data.job_id || '') || (jobId && data.job_id !== jobId)
    || data.batch_id !== batchId || !UUID.test(data.created_by || '') || !UUID.test(data.sector_id || '') || data.source_kind !== 'admin_confirmation'
    || !UUID.test(data.batch?.id || '') || data.batch?.id !== batchId || !states.has(data.state) || !Number.isSafeInteger(data.processed)
    || !Number.isSafeInteger(data.total) || data.processed < 0 || data.total < data.processed
    || !data.summary || typeof data.summary !== 'object' || Array.isArray(data.summary)
    || !Array.isArray(data.summary.errors) || data.summary.errors.some(message => typeof message !== 'string')
    || (data.state === 'preview' && (typeof data.fingerprint !== 'string' || !data.fingerprint || typeof data.confirmation_text !== 'string' || !data.confirmation_text || typeof data.summary.can_apply !== 'boolean'))
    || (data.state === 'completed' && (data.processed !== data.total || typeof data.batch.production_closed_at !== 'string' || !Number.isFinite(Date.parse(data.batch.production_closed_at))))) {
    throw Object.assign(new Error('O servidor não confirmou o estado do encerramento. Consulte novamente antes de continuar.'), { code: 'ADMIN_BATCH_RESULT_UNCONFIRMED' });
  }
  return data;
}
function inScope(job, scope) {
  if (job.sector_id !== scope.sectorId) throw changed();
  return job;
}
async function rpc(name, args, scope, signal) {
  assertAdminBatchCompletionScope(scope);
  let request = supabase.rpc(name, args);
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  assertAdminBatchCompletionScope(scope);
  if (error) throw Object.assign(new Error(error.message || 'Não foi possível confirmar o encerramento.'), { code: error.code });
  return data;
}
export async function previewAdminBatchCompletion(batchId, scope, signal) {
  if (!UUID.test(batchId || '')) throw new Error('Lote PCP inválido. Atualize o Histórico.');
  return inScope(normalizeAdminBatchCompletion(await rpc('preview_admin_batch_completion_v1', { p_batch_id: batchId }, scope, signal), batchId), scope);
}
export async function confirmAdminBatchCompletion(preview, reason, confirmation, scope) {
  inScope(normalizeAdminBatchCompletion(preview, preview.batch.id), scope);
  if (preview.state !== 'preview' || preview.summary.can_apply !== true || confirmation !== preview.confirmation_text || typeof reason !== 'string' || (reason.trim().length < 10 || reason.trim().length > 2000)) throw new Error('Confira a prévia, informe o motivo e digite a confirmação exatamente como solicitado.');
  return inScope(normalizeAdminBatchCompletion(await rpc('confirm_admin_batch_completion_v1', {
    p_job_id: preview.job_id, p_fingerprint: preview.fingerprint, p_reason: reason.trim(), p_confirmation: confirmation,
  }, scope), preview.batch.id, preview.job_id), scope);
}
export async function getAdminBatchCompletion(batchId, scope, signal) {
  if (!UUID.test(batchId || '')) throw new Error('Lote PCP inválido. Atualize o Histórico.');
  const data = await rpc('get_admin_batch_completion_v1', { p_batch_id: batchId }, scope, signal);
  if (!data || !Object.hasOwn(data, 'latest_job')) throw new Error('O servidor não confirmou o histórico de encerramento.');
  return data.latest_job == null ? null : inScope(normalizeAdminBatchCompletion(data.latest_job, batchId), scope);
}
export async function applyAdminBatchCompletionChunk(job, scope) {
  inScope(normalizeAdminBatchCompletion(job, job?.batch?.id), scope);
  if (job.state !== 'applying' || job.summary.can_resume !== true) throw new Error('O servidor não autorizou continuar este encerramento. Consulte o estado salvo.');
  return inScope(normalizeAdminBatchCompletion(await rpc('apply_admin_batch_completion_chunk_v1', { p_job_id: job.job_id }, scope), job.batch.id, job.job_id), scope);
}
export async function stopAdminBatchCompletion(job, scope) {
  inScope(normalizeAdminBatchCompletion(job, job?.batch?.id), scope);
  if (job.state !== 'applying' || job.summary.can_resume !== true) throw new Error('Consulte o encerramento em andamento antes de interromper.');
  return inScope(normalizeAdminBatchCompletion(await rpc('stop_admin_batch_completion_v1', { p_job_id: job.job_id }, scope), job.batch.id, job.job_id), scope);
}
export async function refreshAfterAdminBatchCompletion(client) {
  const base = await invalidateExternalPackagingQueries(client);
  try {
    await client.invalidateQueries({ predicate: query => ['pcp-v3', 'pcp-history-images', 'production-orders', 'replacement-piece-detail', 'traceability-piece-search'].includes(query.queryKey?.[0]), refetchType: 'active' });
    return base;
  } catch { return false; }
}
