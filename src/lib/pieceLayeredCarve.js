import * as THREE from 'three';

// Escavação por camadas para furos, rasgos e rebaixos abertos em A ou B.
//
// O boolean BSP quebra as faces grandes da peça a cada cortador (um furo de 48 lados
// acrescenta centenas de polígonos) e passa do limite de visualização com ~15 furos numa
// chapa de porta. Aqui a peça é montada direto como sólido fechado: paredes externas,
// faces A e B trianguladas COM os furos, e para cada usinagem as paredes da cavidade e o
// fundo na profundidade exata. É o que uma usinagem "2,5D" realmente faz, então não há
// aproximação: o que não cabe nesse modelo (borda, sobreposição, corte em V, contorno
// cortado) devolve em `rest` para o boolean tratar, uma usinagem por vez.

const CLEARANCE_MM = 0.05;
const CIRCLE_SEGMENTS = 48;
const EPS = 1e-9;

const area2 = points => points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p[0] * q[1] - p[1] * q[0]; }, 0);
const counterClockwise = points => area2(points) < 0 ? [...points].reverse() : points;
const dedupe = points => {
  const out = [];
  for (const p of points) { const q = out.at(-1); if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > EPS) out.push([p[0], p[1]]); }
  if (out.length > 1 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) < EPS) out.pop();
  return out;
};
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const within = (a, b, p) => Math.min(a[0], b[0]) - EPS <= p[0] && p[0] <= Math.max(a[0], b[0]) + EPS && Math.min(a[1], b[1]) - EPS <= p[1] && p[1] <= Math.max(a[1], b[1]) + EPS;
function segmentsTouch(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return (Math.abs(o1) < EPS && within(a, b, c)) || (Math.abs(o2) < EPS && within(a, b, d)) || (Math.abs(o3) < EPS && within(c, d, a)) || (Math.abs(o4) < EPS && within(c, d, b));
}
function inside(point, polygon) {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) result = !result;
  }
  return result;
}
function distanceToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const bounds = points => points.reduce((box, p) => [Math.min(box[0], p[0]), Math.min(box[1], p[1]), Math.max(box[2], p[0]), Math.max(box[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
const boxesMeet = (a, b, margin = 0) => a[0] <= b[2] + margin && b[0] <= a[2] + margin && a[1] <= b[3] + margin && b[1] <= a[3] + margin;

/** Footprint entirely inside the outline, with clearance: it never changes the outer contour. */
function insideOutline(footprint, outline, outlineBox) {
  if (!boxesMeet(footprint.box, outlineBox)) return false;
  if (!footprint.polygon.every(p => inside(p, outline))) return false;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    for (const p of footprint.polygon) if (distanceToSegment(p, a, b) < CLEARANCE_MM) return false;
    for (let j = 0; j < footprint.polygon.length; j++) if (segmentsTouch(a, b, footprint.polygon[j], footprint.polygon[(j + 1) % footprint.polygon.length])) return false;
  }
  return true;
}
function footprintsMeet(a, b) {
  if (!boxesMeet(a.box, b.box, CLEARANCE_MM)) return false;
  if (inside(a.polygon[0], b.polygon) || inside(b.polygon[0], a.polygon)) return true;
  for (let i = 0; i < a.polygon.length; i++) {
    const p = a.polygon[i], q = a.polygon[(i + 1) % a.polygon.length];
    for (let j = 0; j < b.polygon.length; j++) {
      const r = b.polygon[j], s = b.polygon[(j + 1) % b.polygon.length];
      if (segmentsTouch(p, q, r, s) || distanceToSegment(p, r, s) < CLEARANCE_MM) return true;
    }
  }
  return false;
}
/** Cavities of two operations merge when they share a face, or open on opposite faces and meet in depth. */
function conflicts(a, b, thickness) {
  if (!footprintsMeet(a, b)) return false;
  if (a.faces.some(face => b.faces.includes(face))) return true;
  return a.depth + b.depth > thickness - CLEARANCE_MM;
}

function footprintOf(op, thickness, profilePoints) {
  if (op.face !== 'A' && op.face !== 'B') return null;
  if (op.section === 'v') return null;
  const depth = op.through ? thickness : Math.min(Number(op.depth), thickness);
  if (!(depth > 0)) return null;
  let points;
  if (op.type === 'hole') {
    const radius = Number(op.diameter) / 2;
    if (!(radius > 0)) return null;
    points = Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => { const a = i / CIRCLE_SEGMENTS * Math.PI * 2; return [op.x + radius * Math.cos(a), op.y + radius * Math.sin(a)]; });
  } else {
    points = profilePoints(op);
    if (!points) return null;
  }
  const polygon = counterClockwise(dedupe(points));
  if (polygon.length < 3 || !polygon.flat().every(Number.isFinite) || Math.abs(area2(polygon)) < 1e-6) return null;
  const through = depth >= thickness - 1e-6;
  return { op, id: op.id, polygon, box: bounds(polygon), depth, through, face: op.face, faces: through ? ['A', 'B'] : [op.face] };
}

const materialFor = n => n[2] > .99 ? 4 : n[2] < -.99 ? 5 : n[0] > .99 ? 0 : n[0] < -.99 ? 1 : n[1] > .99 ? 2 : n[1] < -.99 ? 3 : 6;

/**
 * @param outline    closed outline in mm, lower-left origin (the board's A face)
 * @param dimensions [length, width, thickness]
 * @param operations validated cavity operations, in document order
 * @param profilePoints (op) => points of a slot/pocket footprint, or null
 * @returns { triangles, applied, rest, expectedVolume } or null when the outline cannot be used
 */
export function planLayeredCarve({ outline, dimensions, operations, profilePoints }) {
  const [length, width, thickness] = dimensions;
  const ring = counterClockwise(dedupe(outline || []));
  if (ring.length < 3 || ring.some(p => !p.every(Number.isFinite))) return null;
  const outlineBox = bounds(ring), accepted = [], rest = [];
  for (const op of operations) {
    const footprint = footprintOf(op, thickness, profilePoints);
    if (footprint && insideOutline(footprint, ring, outlineBox) && !accepted.some(other => conflicts(footprint, other, thickness))) accepted.push(footprint);
    else rest.push(op);
  }
  const triangles = [], top = thickness / 2, bottom = -thickness / 2;
  const at = (p, z) => [p[0] - length / 2, p[1] - width / 2, z];
  const add = (a, b, c, normal, material) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0) [b, c] = [c, b];
    triangles.push({ points: [a, b, c], normal, material });
  };
  const wall = (polygon, low, high, inward) => {
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length], dx = b[0] - a[0], dy = b[1] - a[1], size = Math.hypot(dx, dy);
      if (size < EPS) continue;
      // Counter-clockwise: the left side is the interior of the polygon, the right side is outside.
      const normal = inward ? [-dy / size, dx / size, 0] : [dy / size, -dx / size, 0], material = inward ? 6 : materialFor(normal);
      const a0 = at(a, low), b0 = at(b, low), a1 = at(a, high), b1 = at(b, high);
      add(a0, b0, b1, normal, material); add(a0, b1, a1, normal, material);
    }
  };
  const fill = (contour, holes, z, normal, material) => {
    const flat = [...contour, ...holes.flat()];
    const faces = THREE.ShapeUtils.triangulateShape(contour.map(p => new THREE.Vector2(...p)), holes.map(hole => hole.map(p => new THREE.Vector2(...p))));
    for (const [i, j, k] of faces) add(at(flat[i], z), at(flat[j], z), at(flat[k], z), normal, material);
  };
  wall(ring, bottom, top, false);
  fill(ring, accepted.filter(f => f.faces.includes('A')).map(f => f.polygon), top, [0, 0, 1], 4);
  fill(ring, accepted.filter(f => f.faces.includes('B')).map(f => f.polygon), bottom, [0, 0, -1], 5);
  for (const f of accepted) {
    if (f.face === 'A') {
      wall(f.polygon, top - f.depth, top, true);
      if (!f.through) fill(f.polygon, [], top - f.depth, [0, 0, 1], 6);
    } else {
      wall(f.polygon, bottom, bottom + f.depth, true);
      if (!f.through) fill(f.polygon, [], bottom + f.depth, [0, 0, -1], 6);
    }
  }
  const expectedVolume = Math.abs(area2(ring)) / 2 * thickness - accepted.reduce((sum, f) => sum + Math.abs(area2(f.polygon)) / 2 * f.depth, 0);
  return { triangles, applied: accepted.map(f => f.id), rest, expectedVolume };
}
