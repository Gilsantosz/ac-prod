import { compareRasterToTechnical } from './pieceRasterEvidence.mjs';

/** References augment evidence; they never overwrite a conferred technical document. */
export function drawingReferenceEvidence(drawing, references = []) {
  return references.slice(0, 12).map(reference => {
    const parsed = reference.analysis || {}, dims = drawing?.dimensions_mm;
    const conflicts = (parsed.dimensions_mm || []).flatMap((value, axis) => Number.isFinite(value) && dims?.[axis] !== value
      ? [{ axis: ['X', 'Y', 'espessura'][axis], pcp_mm: dims?.[axis], reference_mm: value }] : []);
    const operations = (parsed.operations || []).slice(0, 128).map((op, index) => ({ ...op, id: `${reference.id}:${op.id || index}`, state: 'pending', confirmed: {},
      source: { ...op.source, file_id: reference.id, hash: reference.hash, revision: reference.revision, name: reference.name },
      face: reference.face, pending_parameters: ['coordinate_frame', ...(['depth', op.type === 'hole' ? 'diameter' : 'width'].filter(key => !(op[key] > 0)))] }));
    const comparison = reference.face === 'A' && !conflicts.length ? compareRasterToTechnical({
      calibration: drawing?.calibration, annotations: (drawing?.holes || []).map(mark => ({ ...mark, type: 'circular_mark' })),
    }, { dimensions_mm: dims, operations }) : { status: 'not_comparable', reason: 'Face B requer desenho ou referencial próprio.', comparisons: [] };
    return { ...reference, operations, conflicts, comparison };
  });
}
