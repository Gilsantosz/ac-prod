import { loadPieceLabelSources } from './orderConsultationService';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';
import { imageReference } from './pcpImageMatching.mjs';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';

/** Same exact PCP origin and private Storage reader used by the production label. Read only. */
export async function loadConsultationPieceDrawing(piece, sector, signal) {
  const assertWorkspace = beginWorkspaceExport();
  const current = getWorkspaceContext();
  if (!piece?.id || !sector?.id || (current &&
      (current.id !== sector.id || current.generation !== sector.generation))) throw workspaceError();
  const check = () => {
    if (signal?.aborted) throw Object.assign(new Error('Visualização encerrada.'), { name: 'AbortError' });
    assertWorkspace();
  };
  check();
  if (!piece.pcp_import_batch_id || !piece.traceability_code) return { label: null, warnings: [] };
  const sources = await loadPieceLabelSources([piece], sector.id, signal);
  check();
  // A machining code can belong to many pieces. Never use it as a unique image key.
  const matches = sources.filter(source => source.batch_id === piece.pcp_import_batch_id &&
    source.barcode_normalized === piece.traceability_code);
  if (matches.length > 1) throw new Error('Origem PCP ambígua. Confira o cadastro do desenho.');
  const source = matches[0];
  if (!source || !imageReference(source)) return { label: null, source, warnings: [] };
  const label = { ORIGEM_DESENHO: {
    batch_id: source.batch_id, file_key: imageReference(source),
    raw_cells: Array.isArray(source.raw_cells) ? source.raw_cells : [],
  } };
  const { warnings } = await loadPieceLabelDrawings([label], check, signal);
  check();
  return { label, source, warnings };
}

