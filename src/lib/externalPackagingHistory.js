import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export async function fetchExternalPackagingHistory({ pieceId = null, lotId = null, signal } = {}) {
  if (Boolean(pieceId) === Boolean(lotId)) throw new Error('Informe uma peça ou um lote para consultar o histórico externo.');
  const captured = getWorkspaceContext();
  let request = supabase.rpc('get_external_packaging_history_v1', {
    p_piece_id: pieceId || null, p_lot_id: lotId || null,
  });
  if (signal && request.abortSignal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (captured && getWorkspaceContext() !== captured) throw workspaceError();
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  if (error) throw new Error('Não foi possível carregar o histórico de conciliação externa. ' + (error.message || 'Tente novamente.'));
  if (!Array.isArray(data) || data.length > 20000 || data.some(event =>
    !event || typeof event.id !== 'string' || event.event_type !== 'external_reconciliation'
    || !Number.isFinite(Date.parse(event.created_at)) || typeof event.notes !== 'string'
    || typeof event.event_label !== 'string' || !event.metadata
    || !['complete', 'missing'].includes(event.metadata.action)
    || (pieceId && event.piece_id !== pieceId) || (lotId && event.lot_id !== lotId))) {
    throw new Error('Resposta inválida do histórico de conciliação externa. Nenhum histórico parcial foi exibido.');
  }
  return data;
}
