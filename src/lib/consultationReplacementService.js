import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';

export const MAX_CONSULTATION_REPLACEMENTS = 200;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function guard(sector) {
  const current = getWorkspaceContext();
  if (!sector?.id || current?.id !== sector.id || current?.generation !== sector.generation) {
    throw new Error('O setor mudou. Atualize a consulta antes de continuar.');
  }
}
export async function canRequestConsultationReplacements(sector, signal) {
  guard(sector);
  const { data, error } = await supabase.rpc('can_request_consultation_replacements_v1').abortSignal(signal);
  guard(sector);
  if (error) throw new Error('Não foi possível validar a permissão de reposição. Atualize a consulta.');
  return data === true;
}
export async function requestConsultationReplacements({ sector, kind, targetId, pieceIds, reason }) {
  guard(sector);
  const ids = [...new Set(pieceIds || [])];
  if (!ids.length || ids.length > MAX_CONSULTATION_REPLACEMENTS || ids.some(id => !uuid.test(id))) {
    throw new Error(`Selecione de 1 a ${MAX_CONSULTATION_REPLACEMENTS} peças por solicitação.`);
  }
  const normalizedReason = String(reason || '').trim();
  if (!normalizedReason || normalizedReason.length > 1000) throw new Error('Informe um motivo com até 1.000 caracteres.');
  if (!['order', 'lot', 'general_lot', 'piece'].includes(kind) || !uuid.test(targetId)) throw new Error('Consulta inválida. Atualize antes de continuar.');
  const { data, error } = await supabase.rpc('request_consultation_replacements_v1', {
    p_sector_id: sector.id, p_kind: kind, p_target_id: targetId, p_piece_ids: ids, p_reason: normalizedReason,
  });
  guard(sector);
  if (error) throw new Error(error.message || 'Não foi possível enviar as peças para reposição. Atualize para conferir.');
  if (data?.success !== true || !Array.isArray(data.results) || data.results.length !== ids.length) {
    throw new Error('O servidor não confirmou todas as solicitações. Atualize antes de tentar novamente.');
  }
  return data;
}
