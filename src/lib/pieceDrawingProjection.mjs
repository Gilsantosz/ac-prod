import { pieceToPixel } from './pieceDrawingContour.mjs';
/** Exact orthographic XY projection of the generated mesh, on the original pixel grid. */
export function projectMeshToDrawing(mesh, calibration, face = 'A') {
  const positions = mesh?.attributes?.position?.array;
  const normals = mesh?.attributes?.normal?.array;
  if (!positions || !normals || !calibration?.source_region || calibration.status !== 'candidate') return '';
  const [length, width] = calibration.dimensions_mm, polygons = [];
  for (let i = 0; i < positions.length; i += 9) {
    const nz = normals[i + 2] + normals[i + 5] + normals[i + 8];
    if (face === 'A' ? nz <= .0001 : nz >= -.0001) continue;
    const points = [0, 3, 6].map(j => pieceToPixel([positions[i + j] + length / 2, positions[i + j + 1] + width / 2], calibration));
    polygons.push(`M${points.map(p => p.map(n => n.toFixed(2)).join(' ')).join('L')}Z`);
  }
  return polygons.join('');
}
