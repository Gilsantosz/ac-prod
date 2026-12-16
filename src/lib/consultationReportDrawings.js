import { loadPieceLabelSources } from './orderConsultationService';
import { loadPieceLabelDrawings } from './pieceLabelDrawingService';
import { imageReference } from './pcpImageMatching.mjs';
import { pieceDrawingVector, pieceDrawingSchematic } from './consultationDrawingModel.mjs';
import { REPORT_BRAND } from './reportBranding';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

/** One bounded group in memory; reuse the exact batch + physical identity, never a program/name. */
export function createConsultationReportDrawingLoader(rows, sectorId, assertWorkspace) {
  let group = -1, drawings = [];
  return async index => {
    const next = Math.floor(index / 32);
    if (next !== group) {
      group = next;
      const part = rows.slice(next * 32, next * 32 + 32);
      const pieces = part.map(row => row.drawingIdentity).filter(piece => piece?.pcp_import_batch_id && physicalTraceabilityCode(piece));
      let sources = [];
      if (pieces.length) {
        try { sources = await loadPieceLabelSources(pieces, sectorId); }
        catch { assertWorkspace(); }
      }
      assertWorkspace();
      drawings = part.map(row => {
        const piece = row.drawingIdentity;
        const matches = sources.filter(source => source.batch_id === piece?.pcp_import_batch_id && source.barcode_normalized === physicalTraceabilityCode(piece));
        const source = matches.length === 1 ? matches[0] : null;
        return { ORIGEM_DESENHO: source ? { batch_id: source.batch_id, file_key: imageReference(source), raw_cells: source.raw_cells || [] } : {} };
      });
      await loadPieceLabelDrawings(drawings, assertWorkspace);
      assertWorkspace();
    }
    return drawings[index % 32]?.DESENHO_VETOR || null;
  };
}

export function drawConsultationReportDrawing(doc, row, vectorData, { x, y, width, height }) {
  const vector = pieceDrawingVector(vectorData);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...REPORT_BRAND.ink);
  doc.text(vector ? 'Desenho da peça · PCP' : 'Esquema ilustrativo', x + 1, y + 4.5);
  const area = { x: x + 1, y: y + 7, width: width - 2, height: height - 14 };
  if (vector) {
    const scale = Math.min(area.width / vector.width, area.height / vector.height);
    const left = area.x + (area.width - vector.width * scale) / 2;
    const top = area.y + (area.height - vector.height * scale) / 2;
    doc.setFillColor(0, 0, 0);
    for (const [rx, ry, w, h] of vectorData.rects) doc.rect(left + rx * scale, top + ry * scale, w * scale, h * scale, 'F');
  } else {
    const box = pieceDrawingSchematic(row.drawingMeasures || {});
    const scale = box ? Math.min((area.width - 8) / Number(row.drawingMeasures.length), (area.height - 8) / Number(row.drawingMeasures.width)) : null;
    const w = box ? Number(row.drawingMeasures.length) * scale : area.width * .6;
    const h = box ? Number(row.drawingMeasures.width) * scale : area.height * .6;
    const left = area.x + (area.width - w) / 2, top = area.y + (area.height - h) / 2;
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(.3); doc.rect(left, top, w, h);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5);
    const measure = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' mm';
    if (box) {
      doc.text(measure(row.drawingMeasures.length), left + w / 2, top - 2, { align: 'center' });
      const verticalMeasure = measure(row.drawingMeasures.width);
      // Center the rotated baseline explicitly. Center alignment offsets the
      // unrotated x coordinate and can push the glyphs into the barcode column.
      doc.text(verticalMeasure, left - 2, top + h / 2 + doc.getTextWidth(verticalMeasure) / 2, { angle: 90 });
    }
  }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(...REPORT_BRAND.muted);
  doc.text(vector ? 'Completo · sem escala' : 'Conferir projeto · sem escala', x + 1, y + height - 2);
}
