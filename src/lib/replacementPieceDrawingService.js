import { supabase } from '@/lib/supabaseClient';
import { getCanonicalReplacementOrder } from './replacementCanonicalService';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';
import { imageReference } from './pcpImageMatching.mjs';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';

/** Called only for canonical, authorized replacement orders; private rows retain their RLS. */
export async function loadReplacementLabelSources(orders, signal) {
  const groups = new Map();
  for (const order of orders) {
    const p = order.original_piece;
    if (!p?.pcp_import_batch_id || !p.traceability_code) continue;
    if (!groups.has(p.pcp_import_batch_id)) groups.set(p.pcp_import_batch_id, new Set());
    groups.get(p.pcp_import_batch_id).add(p.traceability_code);
  }
  const sources = [];
  for (const [batch, codes] of groups) {
    const { data, error } = await supabase.from('pcp_import_rows')
      .select('batch_id,barcode_normalized,row_number,raw_cells,normalized_payload')
      .eq('batch_id', batch).in('barcode_normalized', [...codes]).limit(201).abortSignal(signal);
    if (error) throw new Error('Não foi possível consultar a origem PCP.');
    if (data?.length > 200) throw new Error('Origem PCP ambígua. Confira os registros.');
    sources.push(...(data || []));
  }
  return sources;
}

export async function loadReplacementPieceDrawing(piece, sector, signal, orderId) {
  const assertWorkspace = beginWorkspaceExport();
  const check = () => {
    if (signal?.aborted) throw new DOMException('Visualização encerrada.', 'AbortError');
    assertWorkspace();
    const current = getWorkspaceContext();
    if (current && (current.id !== sector?.id || current.generation !== sector?.generation)) throw workspaceError();
  };
  check();
  const order = await getCanonicalReplacementOrder(orderId);
  check();
  if (order.original_piece.id !== piece.id) throw new Error('O desenho não pertence à peça original desta reposição.');
  const sources = await loadReplacementLabelSources([order], signal);
  check();
  const matches = sources.filter(source => source.batch_id === piece.pcp_import_batch_id && source.barcode_normalized === piece.traceability_code);
  if (matches.length > 1) throw new Error('Origem PCP ambígua. Confira o desenho.');
  const source = matches[0];
  if (!source || !imageReference(source)) return { label: null, source, warnings: [] };
  const label = { ORIGEM_DESENHO: { batch_id: source.batch_id, file_key: imageReference(source), raw_cells: source.raw_cells || [] } };
  const { warnings } = await loadPieceLabelDrawings([label], check, signal);
  check();
  return { label, source, warnings };
}

