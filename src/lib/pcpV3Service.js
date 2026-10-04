import { supabase } from '@/lib/supabaseClient';

const call = async (name, args = {}, signal) => {
  const query = supabase.rpc(name, args);
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  if (!data) throw new Error('O servidor não retornou os dados do planejamento.');
  return data;
};
export async function getPcpV3Context(signal) {
  try { return await call('get_pcp_v3_context', {}, signal); }
  catch (error) {
    if (['PGRST202','42883'].includes(error.code)) return { enabled: false, version: null };
    throw error;
  }
}
export const getPcpV3Plan = (sectorId, planId, revisionId, signal) => call('get_pcp_v3_plan', {
  p_sector_id: sectorId, p_plan_id: planId, p_revision_id: revisionId || null,
}, signal);
export const getPcpV3Orders = ({ sectorId, batchId, stage, unit, planId, search = '', page = 0, signal }) => call('get_pcp_v3_orders', {
  p_sector_id: sectorId, p_batch_id: batchId, p_stage: stage, p_unit: unit,
  p_plan_id: planId || null, p_search: search, p_page: page,
}, signal);
export const validatePcpV3Plan = (sectorId, plan) => call('get_pcp_v3_validation', {
  p_sector_id: sectorId, p_plan_id: plan.plan.id,
  p_revision_id: plan.revision.id, p_expected_version: plan.plan.version,
});
export const mutatePcpV3Plan = (request) => call('mutate_pcp_v3_plan', request);
export async function getPcpV3Sources(page = 0, signal) {
  const { data, error, count } = await supabase.from('promob_import_batches')
    .select('id,file_name,general_lot_code,status,total_errors', { count: 'exact' })
    .order('created_at', { ascending: false }).order('id')
    .range(page * 10, page * 10 + 9).abortSignal(signal);
  if (error) throw error;
  return { rows: data || [], count };
}
export const getPcpV3Source = (sectorId,batchId,signal) => call('get_pcp_v3_source', {
  p_sector_id:sectorId,p_batch_id:batchId,
}, signal);
export async function getPcpV3Plans(sectorId, batchId, page = 0, signal) {
  const { data, error, count } = await supabase.from('pcp_plans')
    .select('id,version,current_revision_id,created_at', { count: 'exact' })
    .eq('sector_id', sectorId).eq('source_batch_id', batchId)
    .order('created_at', { ascending: false }).order('id')
    .range(page * 10, page * 10 + 9).abortSignal(signal);
  if (error) throw error;
  return { rows: data || [], count };
}
export async function getPcpV3Revisions(planId, page = 0, signal) {
  const { data, error, count } = await supabase.from('pcp_plan_revisions')
    .select('id,number,status,published_at,created_at', { count: 'exact' })
    .eq('plan_id', planId).order('number', { ascending: false })
    .range(page * 10, page * 10 + 9).abortSignal(signal);
  if (error) throw error;
  return { rows: data || [], count };
}
export async function getPcpV3Audit(sectorId, page = 0, signal) {
  const { data, error, count } = await supabase.from('pcp_plan_audit')
    .select('id,plan_id,revision_id,action,result,reason,created_at', { count: 'exact' })
    .eq('sector_id', sectorId).order('created_at', { ascending: false }).order('id')
    .range(page * 10, page * 10 + 9).abortSignal(signal);
  if (error) throw error;
  return { rows: data || [], count };
}
export function pcpTrackingHref({ batchId, generalLotCode, planId, revisionId, sectorId, returnSearch }) {
  const params = new URLSearchParams({ batchId, generalLot: generalLotCode || '', sector: sectorId });
  if (planId) params.set('pcpPlan', planId);
  if (revisionId) params.set('pcpRevision', revisionId);
  params.set('pcpReturn', returnSearch || 'tab=planning');
  return `/acompanhamento-lotes?${params}`;
}
export function pcpErrorMessage(error) {
  const messages = {
    PCP_ACCESS_DENIED: 'Sua conta não tem autorização para esta ação no PCP.',
    PCP_V3_DISABLED: 'O PCP V3 ainda não foi liberado para este setor.',
    PCP_STALE_VERSION: 'Outro cliente alterou o plano. Recarregue a revisão antes de salvar.',
    PCP_PUBLICATION_CONFLICT: 'A origem, a produção ou o saldo reservado mudou. Atualize e confira os saldos antes de publicar.',
    PCP_SOURCE_NOT_FINALIZED: 'A importação está incompleta. Conclua ou retome o processamento antes de salvar ou publicar.',
    PCP_MACHINE_UNIT_OR_SHIFT_NOT_ALLOWED: 'Confira a operação, a unidade e os turnos autorizados do posto.',
    PCP_IMMUTABLE_REVISION: 'Esta revisão é imutável. Crie uma nova revisão para corrigir.',
    PCP_DUPLICATE_SEQUENCE: 'Há sequências repetidas no mesmo posto, data e turno.',
  };
  return messages[error?.message] || error?.message || 'Falha ao consultar o planejamento.';
}
