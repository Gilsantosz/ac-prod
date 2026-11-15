import { estimateDrawingHoles, maskFromVector } from './pieceDrawingHoles.mjs';
import { drawingReferenceEvidence } from './pieceDrawingReferences.mjs';
import { projectMeshToDrawing } from './pieceDrawingProjection.mjs';
import { buildPieceTechnicalGeometry } from './pieceTechnicalGeometry.js';

async function dimensionCrops(vector, result) {
  if (typeof OffscreenCanvas === 'undefined' || result.calibration?.status !== 'candidate') return [];
  const image = maskFromVector(vector), r = result.calibration.source_region, stroke = result.stroke_pixels || 1;
  const specs = [{ axis: result.axis, x: Math.floor(r.x), y: 0, width: Math.floor(r.width), height: Math.floor(r.y - stroke), rotate: false },
    { axis: 1 - result.axis, x: 0, y: Math.floor(r.y), width: Math.floor(r.x - stroke), height: Math.floor(r.height), rotate: true }];
  const crops = [];
  for (const region of specs) {
    if (region.width < 8 || region.height < 8) continue;
    const input = new OffscreenCanvas(region.width, region.height), ctx = input.getContext('2d'), pixels = ctx.createImageData(region.width, region.height);
    for (let y=0;y<region.height;y++) for(let x=0;x<region.width;x++) {
      const value = image.mask[(y+region.y)*image.width+x+region.x] ? 0 : 255, p=(y*region.width+x)*4;
      pixels.data[p]=pixels.data[p+1]=pixels.data[p+2]=value; pixels.data[p+3]=255;
    }
    ctx.putImageData(pixels,0,0);
    const output = new OffscreenCanvas((region.rotate ? region.height : region.width)*2, (region.rotate ? region.width : region.height)*2), out=output.getContext('2d');
    out.scale(2,2);
    if(region.rotate){out.translate(0,region.width);out.rotate(-Math.PI/2);}
    out.drawImage(input,0,0);
    crops.push({ axis:region.axis,region,bytes:new Uint8Array(await (await output.convertToBlob({type:'image/png'})).arrayBuffer()) });
  }
  return crops;
}
self.onmessage = async ({ data }) => {
  try {
    if (data.kind === 'references') { self.postMessage({ result: drawingReferenceEvidence(data.drawing, data.references) }); return; }
    if (data.kind === 'drawing') {
      const result = estimateDrawingHoles(data.vector, data.rawCells, data.dimensions, data.options);
      try { result.dimension_crops = await dimensionCrops(data.vector, result); } catch { result.dimension_crops = []; }
      self.postMessage({ result });
      return;
    }
    const built = buildPieceTechnicalGeometry(data.piece, data.document), geometry = built.geometry;
    const result = { issues: built.issues, appliedOperationIds: built.appliedOperationIds, profileSource: built.profileSource,
      attributes: geometry ? Object.fromEntries(Object.entries(geometry.attributes).map(([name, attr]) => [name, { array: attr.array, itemSize: attr.itemSize }])) : null,
      groups: geometry?.groups || [], userData: geometry?.userData };
    if (data.piece?.drawing_reconstruction) result.drawing_projection = Object.fromEntries(['A','B'].map(face => [face, projectMeshToDrawing(result, data.piece.drawing_reconstruction.calibration, face)]));
    self.postMessage({ result }, Object.values(result.attributes || {}).map(attr => attr.array.buffer));
    geometry?.dispose();
  } catch (error) { self.postMessage({ error: error.message || 'Falha ao reconstruir a peça.' }); }
};
