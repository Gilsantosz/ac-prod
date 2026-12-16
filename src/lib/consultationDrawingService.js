import { loadPieceLabelSources } from './orderConsultationService';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';
import { imageReference } from './pcpImageMatching.mjs';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

// A reposição usa o desenho do PCP da peça original: a linha do PCP tem o código físico.
const pcpCode = piece => physicalTraceabilityCode(piece);

/** Same exact PCP origin and private Storage reader used by the production label. Read only. */
export async function loadConsultationPieceDrawing(piece, sector, signal, { getSources } = {}) {
  const assertWorkspace = beginWorkspaceExport();
  const current = getWorkspaceContext();
  if (!piece?.id || !sector?.id || (current &&
      (current.id !== sector.id || current.generation !== sector.generation))) throw workspaceError();
  const check = () => {
    if (signal?.aborted) throw Object.assign(new Error('Visualização encerrada.'), { name: 'AbortError' });
    assertWorkspace();
  };
  check();
  if (!piece.pcp_import_batch_id || !pcpCode(piece)) return { label: null, warnings: [] };
  // getSources lets a caller share one authorized PCP-row read between views.
  const sources = getSources ? await getSources() : await loadPieceLabelSources([piece], sector.id, signal);
  check();
  // A machining code can belong to many pieces. Never use it as a unique image key.
  const matches = sources.filter(source => source.batch_id === piece.pcp_import_batch_id &&
    source.barcode_normalized === pcpCode(piece));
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


/** One query identity per scoped piece, shared by the detail drawing and the 3D view. */
export const consultationDrawingKey = (piece, sector) => ['consultation-piece-drawing', sector?.accountId, sector?.id,
  sector?.generation, piece?.id, piece?.pcp_import_batch_id, piece?.traceability_code, null];
// The stored images are immutable per path; a reopen within the session should not wait again.
export const CONSULTATION_DRAWING_CACHE = { staleTime: 10 * 60_000, gcTime: 30 * 60_000 };

/** Result pages read sources/assets in batches; the image reader uses two workers. */
export async function loadConsultationResultDrawings(pieces, sector, signal) {
  const assertWorkspace = beginWorkspaceExport();
  const check = () => {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    assertWorkspace();
    if (getWorkspaceContext()?.id !== sector?.id) throw workspaceError();
  };
  check();
  const sources = await loadPieceLabelSources(pieces, sector.id, signal);
  check();
  const results = pieces.map(piece => {
    const matches = sources.filter(source => source.batch_id === piece.pcp_import_batch_id && source.barcode_normalized === pcpCode(piece));
    if (matches.length > 1) return { piece, label: null, warnings: ['Origem PCP ambígua. Confira o cadastro do desenho.'] };
    const source = matches[0];
    const label = source && imageReference(source) ? { ORIGEM_DESENHO: {
      batch_id: source.batch_id, file_key: imageReference(source), raw_cells: Array.isArray(source.raw_cells) ? source.raw_cells : [],
    } } : null;
    return { piece, source, label, warnings: [] };
  });
  const { warnings } = await loadPieceLabelDrawings(results.map(result => result.label).filter(Boolean), check, signal);
  check();
  return results.map(result => ({ ...result, warnings: result.warnings.length ? result.warnings
    : result.label && !result.label.DESENHO_VETOR
      ? warnings.length ? warnings : ['O arquivo de desenho indicado no PCP não está disponível.']
      : [] }));
}
