import { supabase } from '@/lib/supabaseClient';
import { loadPieceLabelSources } from './orderConsultationService';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';
import { buildPieceConstruction, constructionFamily, constructionRow } from './pieceConstructionModel.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

export async function loadPieceConstruction(piece, sector, signal) {
  const captured = getWorkspaceContext();
  const guard = () => {
    const current = getWorkspaceContext();
    if (signal?.aborted) throw Object.assign(new Error('Consulta cancelada.'), { name: 'AbortError' });
    if (!sector?.id || current?.id !== sector.id || current?.generation !== sector.generation || current?.accountId !== sector.accountId
      || captured?.generation !== current?.generation) throw workspaceError();
  };
  guard();
  const family = constructionFamily(piece), order = piece.source_order_number || piece.order_number;
  if (!family || !piece.pcp_import_batch_id || !order) return null;
  let anchor = null;
  if (!piece.is_documented_missing && physicalTraceabilityCode(piece)) {
    const rows = await loadPieceLabelSources([piece], sector.id, signal); guard();
    const exact = rows.filter(r => r.batch_id === piece.pcp_import_batch_id && r.barcode_normalized === physicalTraceabilityCode(piece));
    if (exact.length > 1) throw new Error('Origem da composição ambígua. Confira o PCP.');
    anchor = exact[0] || null;
  }
  const { data, error } = await supabase.rpc('get_piece_construction_rows_v1', {
    p_batch_id: piece.pcp_import_batch_id, p_order: String(order), p_family: family,
    p_group: constructionRow(anchor)?.group || null,
  }).abortSignal(signal);
  guard();
  if (error) throw new Error(error.code === '42501' ? 'Composição indisponível para este acesso.' : 'Não foi possível consultar os componentes. Tente novamente.');
  if (!Array.isArray(data) || data.length > 300 || data.some(r => r.batch_id !== piece.pcp_import_batch_id
    || String(r.raw_cells?.[28] || '').trim() !== String(order).trim())) throw new Error('A origem não confirmou todos os componentes. Confira o PCP.');
  return buildPieceConstruction(piece, data, anchor);
}
