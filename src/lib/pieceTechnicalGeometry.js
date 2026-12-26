import * as THREE from 'three';
import { normalizeTechnicalDocument, technicalFaceFrame, technicalFacePoint, technicalPolygonIssues } from './pieceTechnicalModel.mjs';

import { sampleProfileSegments } from './pieceProfilePath.mjs';
import { planLayeredCarve } from './pieceLayeredCarve';
import { describePiece } from './pieceIdentity.mjs';
import { PAILEO_PITCH_MM, pieceShape } from './pieceShape.mjs';
import { curvedEdges } from './pieceCurve.mjs';

// A bounded, local BSP boolean. It subtracts confirmed final solids; it does not
// execute a CNC program, interpret tool compensation, or infer a tool diameter.
const EPSILON = 0.00001;
const MAX_POLYGONS = 24000;
class Vertex {
  constructor(position, normal) { this.position = position; this.normal = normal; }
  clone() { return new Vertex(this.position.clone(), this.normal.clone()); }
  interpolate(other, ratio) { return new Vertex(this.position.clone().lerp(other.position, ratio), this.normal.clone().lerp(other.normal, ratio).normalize()); }
  flip() { this.normal.negate(); }
}
class Polygon {
  constructor(vertices, material = 6) {
    this.vertices = vertices; this.material = material;
    this.normal = new THREE.Vector3().subVectors(vertices[1].position, vertices[0].position)
      .cross(new THREE.Vector3().subVectors(vertices[2].position, vertices[0].position)).normalize();
    this.distance = this.normal.dot(vertices[0].position);
  }
  clone() { return new Polygon(this.vertices.map(v => v.clone()), this.material); }
  flip() { this.vertices.reverse().forEach(v => v.flip()); this.normal.negate(); this.distance = -this.distance; }
}
class Partition {
  constructor(polygons = [], depth = 0) { this.depth = depth; this.polygons = []; this.build(polygons); }
  split(polygon, aligned, opposed, front, back) {
    let combined = 0;
    const sides = polygon.vertices.map(v => {
      const distance = this.normal.dot(v.position) - this.distance;
      const side = distance < -EPSILON ? 2 : distance > EPSILON ? 1 : 0; combined |= side; return side;
    });
    if (combined === 0) (this.normal.dot(polygon.normal) > 0 ? aligned : opposed).push(polygon);
    else if (combined === 1) front.push(polygon);
    else if (combined === 2) back.push(polygon);
    else {
      const f = [], b = [];
      for (let i = 0; i < polygon.vertices.length; i++) {
        const j = (i + 1) % polygon.vertices.length, a = polygon.vertices[i], z = polygon.vertices[j];
        if (sides[i] !== 2) f.push(a);
        if (sides[i] !== 1) b.push(sides[i] === 2 ? a : a.clone());
        if ((sides[i] | sides[j]) === 3) {
          const delta = new THREE.Vector3().subVectors(z.position, a.position);
          const ratio = (this.distance - this.normal.dot(a.position)) / this.normal.dot(delta);
          const v = a.interpolate(z, Math.max(0, Math.min(1, ratio))); f.push(v); b.push(v.clone());
        }
      }
      if (f.length >= 3) front.push(new Polygon(f, polygon.material));
      if (b.length >= 3) back.push(new Polygon(b, polygon.material));
    }
  }
  build(polygons) {
    if (!polygons.length) return;
    if (polygons.length > MAX_POLYGONS || this.depth > 600) throw new Error('Operações excedem o limite de visualização interativa.');
    if (!this.normal) { this.normal = polygons[0].normal.clone(); this.distance = polygons[0].distance; }
    const front = [], back = [];
    polygons.forEach(p => this.split(p, this.polygons, this.polygons, front, back));
    if (front.length) { this.front ||= new Partition([], this.depth + 1); this.front.build(front); }
    if (back.length) { this.back ||= new Partition([], this.depth + 1); this.back.build(back); }
  }
  all() { return this.polygons.concat(this.front?.all() || [], this.back?.all() || []); }
  invert() {
    this.polygons.forEach(p => p.flip()); if (this.normal) this.normal.negate(); this.distance = -this.distance;
    this.front?.invert(); this.back?.invert(); [this.front, this.back] = [this.back, this.front];
  }
  clip(polygons) {
    if (!this.normal) return polygons.slice();
    let front = [], back = [];
    polygons.forEach(p => this.split(p, front, back, front, back));
    if (this.front) front = this.front.clip(front);
    back = this.back ? this.back.clip(back) : [];
    return front.concat(back);
  }
  clipTo(other) { this.polygons = other.clip(this.polygons); this.front?.clipTo(other); this.back?.clipTo(other); }
}
function polygonsFromGeometry(geometry, cutter = false) {
  const positions = geometry.attributes.position, normals = geometry.attributes.normal;
  const index = geometry.index, count = index ? index.count : positions.count, polygons = [];
  for (let i = 0; i < count; i += 3) {
    const vertices = [0, 1, 2].map(offset => {
      const n = index ? index.getX(i + offset) : i + offset;
      return new Vertex(new THREE.Vector3().fromBufferAttribute(positions, n), new THREE.Vector3().fromBufferAttribute(normals, n));
    });
    if (new THREE.Vector3().subVectors(vertices[1].position, vertices[0].position).cross(new THREE.Vector3().subVectors(vertices[2].position, vertices[0].position)).lengthSq() < 1e-14) continue;
    const group = geometry.groups.find(g => i >= g.start && i < g.start + g.count);
    const polygon=new Polygon(vertices,cutter?6:group?.materialIndex||0);
    if(!cutter&&geometry.userData.finalProfile){const n=polygon.normal;polygon.material=n.z>.99?4:n.z<-.99?5:n.x>.99?0:n.x<-.99?1:n.y>.99?2:n.y<-.99?3:6;}
    polygons.push(polygon);
  }
  return polygons;
}
function subtract(board, cutter) {
  const a = new Partition(board.map(p => p.clone())), b = new Partition(cutter);
  a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert();
  const result = a.all();
  if (result.length > MAX_POLYGONS) throw new Error('Malha excede o limite de visualização interativa.');
  return result;
}
// Volume (mm³) do sólido descrito pelos polígonos, pela soma dos tetraedros com a origem.
function solidVolume(polygons) {
  let sum = 0;
  for (const polygon of polygons) {
    const [a, ...rest] = polygon.vertices;
    for (let i = 1; i < rest.length; i++) sum += a.position.dot(new THREE.Vector3().crossVectors(rest[i - 1].position, rest[i].position)) / 6;
  }
  return sum;
}
function geometryFromPolygons(polygons, dimensions) {
  const positions = [], normals = [], uv = [], groups = [];
  // Keep one draw group per physical material rather than one per BSP polygon.
  // A six-hole piece can contain thousands of polygons but still needs <=7 draws.
  for (const polygon of [...polygons].sort((a,b)=>a.material-b.material)) {
    const start = positions.length / 3;
    for (let j = 2; j < polygon.vertices.length; j++) for (const v of [polygon.vertices[0], polygon.vertices[j - 1], polygon.vertices[j]]) {
      positions.push(v.position.x, v.position.y, v.position.z); normals.push(v.normal.x, v.normal.y, v.normal.z);
      const n = polygon.normal;
      // UVs are expressed in physical mm. Each material supplies its sample scale.
      if (Math.abs(n.z) >= Math.abs(n.x) && Math.abs(n.z) >= Math.abs(n.y)) uv.push(v.position.x + dimensions[0] / 2, v.position.y + dimensions[1] / 2);
      else if (Math.abs(n.x) >= Math.abs(n.y)) uv.push(v.position.y + dimensions[1] / 2, v.position.z + dimensions[2] / 2);
      else uv.push(v.position.x + dimensions[0] / 2, v.position.z + dimensions[2] / 2);
    }
    const count=positions.length/3-start,previous=groups.at(-1);
    if(previous?.materialIndex===polygon.material)previous.count+=count;
    else groups.push({start,count,materialIndex:polygon.material});
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  groups.forEach(g => geometry.addGroup(g.start, g.count, g.materialIndex));
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}
function closedShape(points) {
  const shape = new THREE.Shape(); shape.moveTo(...points[0]); points.slice(1).forEach(p => shape.lineTo(...p)); shape.closePath(); return shape;
}
function cavityProfile(op) {
  if (Array.isArray(op.path) && op.path.length >= 3) return closedShape(op.path);
  if (Array.isArray(op.path) && op.path.length === 2) {
    const [a, b] = op.path, angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const radius = op.width / 2, nx = -Math.sin(angle) * radius, ny = Math.cos(angle) * radius;
    const shape = new THREE.Shape(); shape.moveTo(a[0] + nx, a[1] + ny); shape.lineTo(b[0] + nx, b[1] + ny);
    if (op.end_style === 'round') shape.absarc(b[0], b[1], radius, angle + Math.PI / 2, angle - Math.PI / 2, true);
    else shape.lineTo(b[0] - nx, b[1] - ny);
    shape.lineTo(a[0] - nx, a[1] - ny);
    if (op.end_style === 'round') shape.absarc(a[0], a[1], radius, angle - Math.PI / 2, angle - Math.PI * 1.5, true);
    shape.closePath(); return shape;
  }
  const a = op.angle * Math.PI / 180;
  return closedShape([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [op.x + Math.cos(a) * x * op.length / 2 - Math.sin(a) * y * op.width / 2, op.y + Math.sin(a) * x * op.length / 2 + Math.cos(a) * y * op.width / 2]));
}
const pathBounds = path => [Math.min(...path.map(p => p[0])), Math.min(...path.map(p => p[1])), Math.max(...path.map(p => p[0])), Math.max(...path.map(p => p[1]))];
const overlap = (a, b) => [Math.min(a[2], b[2]) - Math.max(a[0], b[0]), Math.min(a[3], b[3]) - Math.max(a[1], b[1])];
/** Retângulo que a cavidade ocupa na chapa; as faces A e B usam os mesmos eixos. */
function cavityBounds(op) {
  if (op.face !== 'A' && op.face !== 'B') return null;
  try { return pathBounds(cavityProfile(op).getPoints(24).map(p => [p.x, p.y])); } catch { return null; }
}
/** Recortes passantes do desenho que são a janela do produto: juntos abrem pelo menos um quarto dela. */
function windowsDrawn(box, cavities) {
  const inside = cavities.filter(({ op }) => op.type === 'pocket' && op.through).map(item => ({ ...item, over: overlap(box, item.box) })).filter(({ over }) => over[0] > 0 && over[1] > 0);
  return inside.reduce((sum, { over }) => sum + over[0] * over[1], 0) >= (box[2] - box[0]) * (box[3] - box[1]) / 4 ? inside : [];
}
/** Canal do desenho: corre pelo menos metade do comprimento e ocupa a mesma faixa, ou o vão ao lado dela. */
const channelDrawn = (box, cavities, length) => cavities.some(item => {
  const [along, across] = overlap(box, item.box), apart = Math.abs(box[1] + box[3] - item.box[1] - item.box[3]) / 2;
  return !item.op.through && along >= length / 2 && (across > 0 || apart <= PAILEO_PITCH_MM / 2);
});
function cutterGeometry(op, dimensions) {
  const frame = technicalFaceFrame(op.face, dimensions), normal = new THREE.Vector3(...frame.normal);
  const extra = Math.min(0.01, dimensions[2] / 1000);
  // The exit floor remains exactly at the confirmed depth. Epsilon only extends
  // outside the entry/exit surface, preventing coincident boolean planes.
  let geometry;
  if (op.type === 'hole') {
    geometry = new THREE.CylinderGeometry(op.diameter / 2, op.diameter / 2, op.depth + extra * (op.through ? 2 : 1), 48);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal));
    const point = new THREE.Vector3(...technicalFacePoint(op.face, dimensions, op.x, op.y, op.depth / 2)).addScaledVector(normal, op.through ? 0 : extra / 2);
    geometry.translate(point.x, point.y, point.z);
  } else if (op.section === 'v') {
    const [a, b] = op.path, dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    const half = op.width / 2 * (1 + extra / op.depth);
    const crossSection = closedShape([[-half, extra], [half, extra], [0, -op.depth]]);
    geometry = new THREE.ExtrudeGeometry(crossSection, { depth: length, bevelEnabled: false, steps: 1 });
    const u = new THREE.Vector3(...frame.u), v = new THREE.Vector3(...frame.v);
    const along = u.clone().multiplyScalar(dx / length).addScaledVector(v, dy / length);
    const across = u.clone().multiplyScalar(-dy / length).addScaledVector(v, dx / length);
    const matrix = new THREE.Matrix4().makeBasis(across, normal, along);
    matrix.setPosition(new THREE.Vector3(...technicalFacePoint(op.face, dimensions, ...a)));
    geometry.applyMatrix4(matrix);
    if (matrix.determinant() < 0) reverseWinding(geometry);
  } else {
    geometry = new THREE.ExtrudeGeometry(cavityProfile(op), { depth: op.depth + extra * (op.through ? 2 : 1), bevelEnabled: false, curveSegments: 24, steps: 1 });
    const u = new THREE.Vector3(...frame.u), v = new THREE.Vector3(...frame.v), inward = normal.clone().negate();
    const matrix = new THREE.Matrix4().makeBasis(u, v, inward);
    matrix.setPosition(new THREE.Vector3(...frame.origin).addScaledVector(normal, extra));
    geometry.applyMatrix4(matrix);
    // A face frame can be left-handed because A/B share the same XY coordinates.
    // Reverse triangle winding when the affine basis changes handedness.
    if (matrix.determinant() < 0) {
      reverseWinding(geometry);
    }
  }
  return geometry;
}

function reverseWinding(geometry) {
  for (let i = 0; i < geometry.attributes.position.count; i += 3)
    for (const attr of Object.values(geometry.attributes)) for (let axis = 0; axis < attr.itemSize; axis++) {
      const a = (i + 1) * attr.itemSize + axis, b = (i + 2) * attr.itemSize + axis;
      [attr.array[a], attr.array[b]] = [attr.array[b], attr.array[a]];
    }
}

/** Material da superfície cortada pela cava ou pelo chanfro (fita própria); os sete primeiros são os da chapa. */
export const HANDLE_MATERIAL = 7;
/** Material do topo curvo: leva fita como as bordas retas, só que aplicada na marcenaria. */
export const CURVE_MATERIAL = 8;
const END_STEPS = 5;
/** Prisma do corte de borda (cava, chanfro, trava) ao longo da borda, já no referencial da peça. */
function edgeCutPolygons({ face, side, polygon, span, round = 0, raw = false }, [length, width, thickness]) {
  const alongX = face[0] === 'Y', half = alongX ? width / 2 : length / 2, sign = face[1] === '+' ? 1 : -1, origin = (alongX ? length : width) / 2, reach = 2 * origin, material = raw ? 6 : HANDLE_MATERIAL;
  const at = ([inside, depth], along) => { const across = sign * (half - inside), run = along - origin, z = side === 'B' ? depth - thickness / 2 : thickness / 2 - depth; return new THREE.Vector3(alongX ? run : across, alongX ? across : run, z); };
  // Cada estação é a seção numa posição da borda. Onde o corte acaba dentro da peça, `round` encolhe a
  // seção em arco: é o canto que a fresa deixa. Onde ele sai pela ponta, passa 1 mm para fora.
  const arc = Array.from({ length: END_STEPS + 1 }, (_, i) => { const angle = i / END_STEPS * Math.PI / 2; return [round * (1 - Math.sin(angle)), round * (1 - Math.cos(angle))]; });
  const opens = [span[0] <= .01, span[1] >= reach - .01], tail = round ? arc : [[0, 0]];
  const stations = [...(opens[0] ? [[span[0] - 1, 0]] : [...tail].reverse().map(([back, less]) => [span[0] + back, less])), ...(opens[1] ? [[span[1] + 1, 0]] : tail.map(([back, less]) => [span[1] - back, less]))]
    .map(([position, less]) => polygon.map(([inside, depth]) => at([inside > 0 ? inside - less : inside, depth], position)));
  const loops = [[...stations[0]].reverse(), stations.at(-1)];
  for (let k = 1; k < stations.length; k++) polygon.forEach((_, i) => { const j = (i + 1) % polygon.length; loops.push([stations[k - 1][i], stations[k - 1][j], stations[k][j], stations[k][i]]); });
  const build = reversed => loops.map(loop => {
    const points = reversed ? [...loop].reverse() : loop, normal = new THREE.Vector3().subVectors(points[1], points[0]).cross(new THREE.Vector3().subVectors(points[2], points[0])).normalize();
    return new Polygon(points.map(point => new Vertex(point.clone(), normal.clone())), material);
  });
  const polygons = build(false);
  return solidVolume(polygons) < 0 ? build(true) : polygons;
}

/** Marca o topo curvo como fita e suaviza a luz nele: a curva é lisa, não facetada. */
function bandCurves(polygons, outline, dimensions) {
  const curves = curvedEdges(outline); if (!curves.length) return polygons;
  const [cx, cy] = [dimensions[0] / 2, dimensions[1] / 2];
  const place = (edge, x, y) => { const dx = edge.b[0] - edge.a[0], dy = edge.b[1] - edge.a[1], size = dx * dx + dy * dy, t = ((x - edge.a[0]) * dx + (y - edge.a[1]) * dy) / size; return { t, gap: Math.hypot(x - edge.a[0] - t * dx, y - edge.a[1] - t * dy) }; };
  for (const polygon of polygons) {
    if (polygon.material > 6 || Math.abs(polygon.normal.z) > .01) continue;
    const points = polygon.vertices.map(v => [v.position.x + cx, v.position.y + cy]), middle = [0, 1].map(axis => points.reduce((sum, p) => sum + p[axis], 0) / points.length);
    const edge = curves.find(item => { const at = place(item, ...middle); return at.gap < .02 && at.t > -.001 && at.t < 1.001 && item.na[0] * polygon.normal.x + item.na[1] * polygon.normal.y > .5; });
    if (!edge) continue;
    polygon.material = CURVE_MATERIAL;
    polygon.vertices.forEach((vertex, i) => { const t = Math.max(0, Math.min(1, place(edge, ...points[i]).t)); vertex.normal = new THREE.Vector3(edge.na[0] + (edge.nb[0] - edge.na[0]) * t, edge.na[1] + (edge.nb[1] - edge.na[1]) * t, 0).normalize(); });
  }
  return polygons;
}

export function buildPieceTechnicalGeometry(piece, input) {
  const document = normalizeTechnicalDocument(piece, input), issues = [...document.warnings];
  if (!document.dimensions) return { geometry: null, document, issues: ['Medidas estruturadas indisponíveis.'], appliedOperationIds: [] };
  const dimensions = document.dimensions;
  const confirmedProfile = document.operations.find(op => op.type === 'profile');
  const reconstruction = piece?.drawing_reconstruction;
  const recovered = reconstruction?.calibration?.status === 'candidate' && reconstruction.dimensions_mm?.every((n, i) => n === dimensions[i]) ? reconstruction.profile : null;
  const profile = confirmedProfile || (recovered && !technicalPolygonIssues(recovered.path).length ? recovered : null);
  const profileSource = confirmedProfile ? 'validated' : profile ? 'drawing' : 'dimensions';
  const radius = confirmedProfile?.roundover?.radius || 0;
  let outline = [[0, 0], [dimensions[0], 0], [dimensions[0], dimensions[1]], [0, dimensions[1]]];
  if (profile) {
    const curvePoints = profile.segments ? sampleProfileSegments(profile.segments, profileSource === 'drawing' ? Math.min(.5, reconstruction.uncertainty_mm / 3) : .05) : null;
    outline = curvePoints && !technicalPolygonIssues(curvePoints, 2048).length ? curvePoints : profile.path;
  }
  // Forma do produto: janela (Treviso, moldura Gallardo) entra como recorte; cava e chanfro, como corte de borda.
  const shape = pieceShape(describePiece(piece, dimensions, document.operations), dimensions);
  // O que o desenho já trouxe não é desenhado de novo pela regra; recorte de outra coisa não apaga a janela nem os canais.
  const cavities = document.operations.filter(op => op.type === 'pocket' || op.type === 'slot').map(op => ({ op, box: cavityBounds(op) })).filter(item => item.box);
  const inferredWindows = (shape?.windows || []).map(item => ({ item, box: pathBounds(item.path), drawn: windowsDrawn(pathBounds(item.path), cavities) }));
  const shapeWindows = inferredWindows.filter(({ drawn }) => !drawn.length).map(({ item }) => ({ id: item.id, type: 'pocket', face: 'A', path: item.path, depth: dimensions[2], through: true }));
  const shapeGrooves = (shape?.grooves || []).filter(item => !channelDrawn(pathBounds(item.path), cavities, dimensions[0]))
    .map(item => ({ id: item.id, type: 'pocket', face: 'A', path: item.path, depth: item.depth, through: false }));
  const shapeOps = [...shapeWindows, ...shapeGrooves];
  const cavityOps = [...document.operations.filter(op => op.type !== 'profile'), ...shapeOps], applied = new Set();
  let polygons = null, volume = 0, pending = cavityOps;
  // 1) Furos, rasgos e rebaixos de A/B que não tocam o contorno nem se sobrepõem: sólido montado
  //    por camadas, sem boolean. Cantos arredondados (bevel) seguem pelo caminho do boolean.
  if (!radius) {
    const plan = planLayeredCarve({ outline, dimensions, operations: cavityOps,
      profilePoints: op => { try { return cavityProfile(op).getPoints(24).map(p => [p.x, p.y]); } catch { return null; } } });
    if (plan) {
      const candidate = plan.triangles.map(({ points, normal, material }) => new Polygon(points.map(point => new Vertex(new THREE.Vector3(...point), new THREE.Vector3(...normal))), material));
      const candidateVolume = solidVolume(candidate);
      // Confere o sólido montado contra o volume esperado; se divergir, volta ao caminho do boolean.
      if (candidate.length && Math.abs(candidateVolume - plan.expectedVolume) <= plan.expectedVolume * .002 + 1) {
        polygons = candidate; volume = candidateVolume; pending = plan.rest; plan.applied.forEach(id => applied.add(id));
      }
    }
  }
  if (!polygons) {
    let base;
    if (profile) {
      base = new THREE.ExtrudeGeometry(closedShape(outline), { depth: dimensions[2] - 2 * radius, bevelEnabled: radius > 0,
        bevelSize: radius, bevelThickness: radius, bevelOffset: -radius, bevelSegments: 12, steps: 1 });
      base.translate(-dimensions[0] / 2, -dimensions[1] / 2, -dimensions[2] / 2 + radius);
      base.userData.finalProfile = true;
    } else base = new THREE.BoxGeometry(...dimensions);
    polygons = polygonsFromGeometry(base); base.dispose(); volume = solidVolume(polygons);
  }
  const shapeApplied = [];
  for (const cut of shape?.cuts || []) {
    try {
      const cutter = edgeCutPolygons(cut, dimensions), ceiling = solidVolume(cutter) + 1, next = subtract(polygons, cutter), after = solidVolume(next), removed = volume - after;
      if (!next.length || removed <= 0 || removed > ceiling) throw new Error('o corte não fechou o sólido');
      polygons = next; volume = after; shapeApplied.push(cut.id);
    } catch (error) { issues.push(`O corte ${{ cava: 'da cava', trava: 'de 45° da trava' }[cut.kind] || 'do puxador'} não pôde ser desenhado (${error.message}); a borda segue só marcada.`); }
  }
  // 2) O que sobrou (bordas, cortes em V, sobreposições) passa pelo boolean, uma usinagem por vez.
  //    Se uma falha (limite da malha, falha numérica ou volume removido que não bate com o sólido
  //    cortado), só ela volta a aparecer como marcação: as demais continuam escavadas.
  for (const op of pending) {
    let cutter = null;
    try {
      cutter = cutterGeometry(op, dimensions);
      // O boolean inverte os polígonos do cortador no lugar: medir o volume dele antes.
      const cutterPolygons = polygonsFromGeometry(cutter, true), ceiling = solidVolume(cutterPolygons) * 1.03 + 1;
      const next = subtract(polygons, cutterPolygons), after = solidVolume(next), removed = volume - after;
      if (!next.length || removed < -(volume * .002 + 1) || removed > ceiling) throw new Error('A escavação não fechou o sólido.');
      polygons = next; volume = after; applied.add(op.id);
    } catch (error) {
      issues.push(`Usinagem ${op.id} não pôde ser escavada (${error.message}); exibida como marcação.`);
    } finally { cutter?.dispose(); }
  }
  const appliedOperationIds = [...(profile ? [profile.id] : []), ...cavityOps.filter(op => applied.has(op.id) && !shapeOps.includes(op)).map(op => op.id)];
  const geometry = geometryFromPolygons(radius ? polygons : bandCurves(polygons, outline, dimensions), dimensions);
  const windowRects = inferredWindows.flatMap(({ item, box, drawn }) => drawn.length ? drawn.filter(({ op }) => applied.has(op.id)).map(entry => entry.box) : applied.has(item.id) ? [box] : []);
  geometry.userData = { appliedOperationIds, windowRects, shapeIds: [...shapeApplied, ...shapeOps.filter(op => applied.has(op.id)).map(op => op.id)], profileSource, visualCircleSegments: 48, booleanNumericalEpsilonMm: EPSILON };
  return { geometry, document, issues, appliedOperationIds, profileSource };
}
