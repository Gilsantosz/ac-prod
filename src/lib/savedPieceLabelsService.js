import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SAVED_PIECE_LABELS_PAGE_SIZE = 20;
export const SAVED_PIECE_LABEL_FORMAT = Object.freeze({ width_mm: 105, height_mm: 90 });
const invalid = () => new Error('Confira a peça ou a página das etiquetas salvas.');

async function request(action, { pieceIds = [], recipientIds = [], sectorId, limit = SAVED_PIECE_LABELS_PAGE_SIZE, offset = 0 }, signal) {
  const scope = getWorkspaceContext();
  const guard = () => {
    if (signal?.aborted) throw new DOMException('Operação cancelada.', 'AbortError');
    const current = getWorkspaceContext();
    if (!scope?.id || !scope.accountId || sectorId !== scope.id || current?.id !== scope.id
      || current?.accountId !== scope.accountId || current?.generation !== scope.generation) throw workspaceError();
  };
  guard();
  if (!Array.isArray(pieceIds) || pieceIds.length > 200 || pieceIds.some(id => typeof id !== 'string' || !UUID.test(id))
    || !Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(offset) || offset < 0 || offset > 10000
    || !Array.isArray(recipientIds) || recipientIds.length > 20 || recipientIds.some(id => typeof id !== 'string' || !UUID.test(id))
    || (['save', 'remove'].includes(action) && !pieceIds.length)) throw invalid();
  const uniqueIds = [...new Set(pieceIds.map(id => id.toLowerCase()))];
  const uniqueRecipients = [...new Set(recipientIds.map(id => id.toLowerCase()).filter(id => id !== scope.accountId?.toLowerCase()))];
  // Exactly one attempt. A timed-out save/remove must be verified by listing;
  // generating a document is never treated as proof of a physical print.
  const { data, error } = await supabase.rpc('saved_piece_labels_v1', {
    p_action: action, p_piece_ids: uniqueIds, p_limit: limit, p_offset: offset, p_recipient_ids: uniqueRecipients,
  }).abortSignal(signal);
  guard();
  if (error) throw error;
  if (!data || typeof data !== 'object' || data.sector_id !== scope.id || !Array.isArray(data.rows) || data.rows.length > limit
    || typeof data.has_more !== 'boolean' || data.format?.width_mm !== 105 || data.format?.height_mm !== 90
    || !Number.isSafeInteger(data.saved_count) || data.saved_count < 0 || data.saved_count > uniqueIds.length
    || !Number.isSafeInteger(data.shared_count) || data.shared_count < 0 || data.shared_count > uniqueRecipients.length * uniqueIds.length
    || !Number.isSafeInteger(data.removed_count) || data.removed_count < 0 || data.removed_count > uniqueIds.length) {
    throw new Error('Não foi possível confirmar a fila de etiquetas salvas.');
  }
  const seen = new Set();
  if (action === 'recipients') {
    for (const row of data.rows) {
      if (!row || !UUID.test(row.id) || seen.has(row.id) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 160
        || Object.keys(row).some(key => !['id', 'name'].includes(key))) throw new Error('Não foi possível confirmar as pessoas autorizadas.');
      seen.add(row.id);
    }
    return { ...data, sector_id: scope.id, sector_generation: scope.generation };
  }
  for (const row of data.rows) {
    if (!row || !UUID.test(row.id) || !UUID.test(row.piece_id) || seen.has(row.piece_id) || row.format !== '105x90'
      || typeof row.is_owner !== 'boolean' || typeof row.is_shared !== 'boolean' || row.is_owner === row.is_shared
      || !row.owner || !UUID.test(row.owner.id) || typeof row.owner.name !== 'string' || !row.owner.name.trim()
      || (row.is_owner && (row.shared_by !== null || row.shared_by_name !== null))
      || (row.is_shared && (!row.shared_by || row.shared_by.id !== row.owner.id || row.shared_by.name !== row.owner.name || row.shared_by_name !== row.owner.name))
      || row.is_replacement === true || (row.is_replacement != null && typeof row.is_replacement !== 'boolean')
      || ['created_at', 'saved_at'].some(key => typeof row[key] !== 'string' || !Number.isFinite(Date.parse(row[key])))
      || ['piece_name', 'traceability_code', 'piece_uid', 'order_number', 'general_lot_code', 'customer_name', 'status'].some(key => row[key] != null && typeof row[key] !== 'string')
      || ['lot_id', 'production_order_id', 'pcp_import_batch_id'].some(key => row[key] != null && !UUID.test(row[key]))) {
      throw new Error('Não foi possível confirmar as peças da fila de etiquetas.');
    }
    seen.add(row.piece_id);
  }
  if (action === 'save' && (data.saved_count !== uniqueIds.length || data.shared_count !== uniqueRecipients.length * uniqueIds.length || data.rows.some(row => !uniqueIds.includes(row.piece_id)))) {
    throw new Error('Não foi possível confirmar o salvamento de todas as etiquetas. Consulte a fila antes de tentar novamente.');
  }
  if (action === 'remove' && (data.rows.length || data.saved_count)) throw new Error('Não foi possível confirmar a remoção da etiqueta.');
  return { ...data, sector_id: scope.id, sector_generation: scope.generation };
}

export async function listSavedPieceLabels({ sectorId, limit = SAVED_PIECE_LABELS_PAGE_SIZE, offset = 0 }, signal) {
  return request('list', { sectorId, limit, offset }, signal);
}

export async function savePieceLabel({ pieceId, sectorId, recipientIds = [] }, signal) {
  const result = await request('save', { sectorId, pieceIds: [pieceId], recipientIds, limit: 1 }, signal);
  const row = result.rows.find(item => item.piece_id === pieceId.toLowerCase());
  if (!row) throw new Error('Não foi possível confirmar a etiqueta salva. Consulte a fila.');
  return { ...result, row };
}

export async function removeSavedPieceLabel({ pieceId, sectorId }, signal) {
  return request('remove', { sectorId, pieceIds: [pieceId] }, signal);
}

export async function listSavedPieceLabelRecipients({ sectorId, limit = SAVED_PIECE_LABELS_PAGE_SIZE, offset = 0 }, signal) {
  return request('recipients', { sectorId, limit, offset }, signal);
}
