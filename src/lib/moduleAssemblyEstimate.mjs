// Estimated module view from the PCP CSV. The module is identified by the same
// import batch + order (column AC) + Promob item identifier (column AF). The CSV
// has no assembly coordinates, so positions are ESTIMATED from each piece's role
// (its name) and its own measures. This view is internal and optional; it never
// replaces a validated assembly and is never shown in the external guide.
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';

const text = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const number = value => Number(String(value ?? '').replace(',', '.'));

/** Module identity of an occurrence, from its own CSV row. */
export function moduleKeyFromRow(piece, row) {
  const cells = Array.isArray(row?.raw_cells) ? row.raw_cells : null;
  const order = String(cells?.[28] ?? '').trim(), item = String(cells?.[31] ?? '').trim();
  if (!piece?.pcp_import_batch_id || !order || !item || !/^\d+$/.test(item) || item === '0') return null;
  return { batch_id: piece.pcp_import_batch_id, order, item, customer_context: String(cells?.[1] ?? '').trim() };
}

export function pieceRole(name) {
  const n = text(name);
  if (/GAVETA/.test(n)) {
    if (/LATERAL ESQ/.test(n)) return 'drawer-left';
    if (/LATERAL DIR/.test(n)) return 'drawer-right';
    if (/TRASEIRA/.test(n)) return 'drawer-back';
    if (/CONTRA ?FRENTE/.test(n)) return 'drawer-inner-front';
    if (/FUNDO/.test(n)) return 'drawer-bottom';
    if (/FRENTE/.test(n)) return 'drawer-front';
    return null;
  }
  if (/^LATERAL ESQ/.test(n)) return 'left';
  if (/^LATERAL DIR/.test(n)) return 'right';
  if (/^BASE INF/.test(n)) return 'bottom';
  if (/^BASE SUP|^TAMPO\b/.test(n)) return 'top';
  if (/^FUNDO\b/.test(n)) return 'back';
  if (/^PRATELEIRA/.test(n)) return 'shelf';
  if (/^TRAVESSA\b/.test(n) && !/MARANELLO|BORDO/.test(n)) return 'rail';
  if (/^PORTA\b/.test(n)) return 'door';
  return null;
}

// Euler XYZ (three.js order) in multiples of 90° that maps local X/Y to the wanted world axes.
const AXES = ['x', 'y', 'z'];
function rotationMatrix([a, b, c]) {
  const r = d => d * Math.PI / 180, [ca, sa, cb, sb, cc, sc] = [Math.cos(r(a)), Math.sin(r(a)), Math.cos(r(b)), Math.sin(r(b)), Math.cos(r(c)), Math.sin(r(c))].map(v => Math.round(v));
  // R = Rx(a) * Ry(b) * Rz(c)
  return [
    [cb * cc, -cb * sc, sb],
    [ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb],
    [sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb],
  ];
}
const EULERS = [];
for (const a of [0, 90, 180, 270]) for (const b of [0, 90, 180, 270]) for (const c of [0, 90, 180, 270]) EULERS.push([a, b, c]);
/** Rotação que leva os eixos X e Y da peça aos eixos pedidos. `normal` ('+z') escolhe para onde a face A olha, com X no sentido positivo. */
export function rotationFor(localX, localY, normal = null) {
  const want = [AXES.indexOf(localX), AXES.indexOf(localY)];
  for (const euler of EULERS) {
    const m = rotationMatrix(euler);
    if (Math.abs(m[want[0]][0]) !== 1 || Math.abs(m[want[1]][1]) !== 1) continue;
    if (normal && (m[want[0]][0] !== 1 || m[AXES.indexOf(normal[1])][2] !== (normal[0] === '-' ? -1 : 1))) continue;
    return euler;
  }
  return [0, 0, 0];
}

/** Tamanho da peça nos eixos do móvel, depois de girada. */
export function rotatedSize(dims, rotation = [0, 0, 0]) {
  const m = rotationMatrix(rotation);
  return [0, 1, 2].map(axis => [0, 1, 2].reduce((sum, i) => sum + Math.abs(m[axis][i]) * dims[i], 0));
}

/** Picks which world axes the piece's F and G measures follow, from the module spans. */
function orient(dimensions, spans) {
  let best = null;
  for (const a of AXES) for (const b of AXES) {
    if (a === b) continue;
    const score = Math.min(...spans[a].map(s => Math.abs(dimensions[0] - s))) + Math.min(...spans[b].map(s => Math.abs(dimensions[1] - s)));
    if (!best || score < best.score) best = { a, b, score };
  }
  return best;
}
const size = (dims, mapping) => {
  const c = AXES.find(axis => axis !== mapping.a && axis !== mapping.b);
  return { [mapping.a]: dims[0], [mapping.b]: dims[1], [c]: dims[2] };
};

/**
 * Builds estimated part placements (mm, Y up, +Z front) for the pieces of one module.
 * Returns null when the carcass cannot be deduced (no side panels).
 */
export function estimateModuleAssembly(pieces) {
  const items = pieces.map(piece => ({ piece, role: pieceRole(piece.piece_name || piece.description), dims: pieceBoxDimensions(piece) })).filter(item => item.dims);
  const left = items.find(i => i.role === 'left'), right = items.find(i => i.role === 'right');
  const side = left || right;
  if (!side) return { parts: [], placed: 0, unplaced: items.length, reason: 'Laterais do módulo não identificadas no CSV; a posição das peças não pode ser estimada.' };
  const t = side.dims[2], H = side.dims[0], D = side.dims[1];
  const horizontal = items.find(i => i.role === 'bottom' || i.role === 'top');
  const W = horizontal ? horizontal.dims[0] + 2 * t : Math.max(...items.filter(i => i.role === 'shelf' || i.role === 'rail').map(i => i.dims[0] + 2 * t), 2 * t + 100);
  const spans = { x: [W, W - 2 * t], y: [H, H - 2 * t], z: [D] };
  const parts = [], place = (item, position, mapping, location) => parts.push({ piece: item.piece, position, rotation: rotationFor(mapping.a, mapping.b), location, estimated: true });
  const fixed = { left: ['y', 'z'], right: ['y', 'z'], bottom: ['x', 'z'], top: ['x', 'z'] };
  const counters = {};
  const shelves = items.filter(i => i.role === 'shelf'), rails = items.filter(i => i.role === 'rail'), doors = items.filter(i => i.role === 'door');
  const unplaced = [];
  for (const item of items) {
    const { role, dims } = item;
    if (!role || role.startsWith('drawer')) { if (!role) unplaced.push(item); continue; }
    const index = counters[role] = (counters[role] ?? -1) + 1;
    const mapping = fixed[role] ? { a: fixed[role][0], b: fixed[role][1] } : orient(dims, spans);
    const s = size(dims, mapping);
    if (role === 'left') place(item, [-W / 2 + t / 2, H / 2, 0], mapping, 'Lateral esquerda');
    else if (role === 'right') place(item, [W / 2 - t / 2, H / 2, 0], mapping, 'Lateral direita');
    else if (role === 'bottom') place(item, [0, s.y / 2, 0], mapping, 'Base inferior');
    else if (role === 'top') place(item, [0, H - s.y / 2, 0], mapping, 'Base superior');
    else if (role === 'back') place(item, [0, H / 2, -D / 2 + 10 + s.z / 2], mapping, 'Fundo (traseira do módulo)');
    else if (role === 'shelf') place(item, [0, H * (index + 1) / (shelves.length + 1), D / 2 - s.z / 2 - Math.max(0, D - s.z) / 2], mapping, `Prateleira ${index + 1} de ${shelves.length}`);
    else if (role === 'rail') place(item, [0, index % 2 ? s.y / 2 + t : H - t - s.y / 2, D / 2 - s.z / 2], mapping, `Travessa ${index + 1} de ${rails.length}`);
    else if (role === 'door') place(item, [-W / 2 + W * (index + 0.5) / doors.length, H / 2, D / 2 + s.z / 2 + 2], mapping, `Porta ${index + 1} de ${doors.length}`);
  }
  // Drawer boxes: the n-th of each drawer part type forms the n-th box, stacked from the bottom.
  const drawerParts = role => items.filter(i => i.role === role);
  const boxes = drawerParts('drawer-left').length;
  const gap = 20;
  let y = t + gap;
  for (let n = 0; n < boxes; n++) {
    const get = role => drawerParts(role)[n];
    const l = get('drawer-left'), r = get('drawer-right'), back = get('drawer-back'), front = get('drawer-inner-front'), bottom = get('drawer-bottom'), face = get('drawer-front');
    const dt = l.dims[2], depth = l.dims[0], height = l.dims[1];
    const width = back ? back.dims[0] + 2 * dt : W - 2 * t - 2 * gap;
    const z0 = D / 2 - depth / 2 - (face ? 0 : 5), cy = y + height / 2;
    const label = `Gaveta ${n + 1} de ${boxes}`;
    place(l, [-width / 2 + dt / 2, cy, z0], { a: 'z', b: 'y' }, `${label} · lateral esquerda`);
    if (r) place(r, [width / 2 - dt / 2, cy, z0], { a: 'z', b: 'y' }, `${label} · lateral direita`);
    if (back) place(back, [0, y + back.dims[1] / 2, z0 - depth / 2 + back.dims[2] / 2], { a: 'x', b: 'y' }, `${label} · traseira`);
    if (front) place(front, [0, y + front.dims[1] / 2, z0 + depth / 2 - front.dims[2] / 2], { a: 'x', b: 'y' }, `${label} · contra-frente`);
    if (bottom) place(bottom, [0, y + 8 + bottom.dims[2] / 2, z0], orient(bottom.dims, { x: [width], y: [], z: [depth] }).a === 'x' ? { a: 'x', b: 'z' } : { a: 'z', b: 'x' }, `${label} · fundo`);
    if (face) place(face, [0, cy, D / 2 + face.dims[2] / 2 + 2], { a: 'x', b: 'y' }, `${label} · frente`);
    y += Math.max(height, face?.dims[1] || 0) + gap;
  }
  for (const role of ['drawer-left', 'drawer-right', 'drawer-back', 'drawer-inner-front', 'drawer-bottom', 'drawer-front']) {
    for (const extra of drawerParts(role).slice(role === 'drawer-left' ? boxes : boxes)) unplaced.push(extra);
  }
  // Pieces whose role is unknown are shown beside the module, never guessed inside it.
  let x = W / 2 + 250;
  for (const item of unplaced) {
    parts.push({ piece: item.piece, position: [x + item.dims[0] / 2, item.dims[1] / 2, 0], rotation: rotationFor('x', 'y'), location: 'Sem posição estimada (função não identificada pelo nome)', estimated: false });
    x += item.dims[0] + 80;
  }
  return { parts, placed: parts.filter(p => p.estimated).length, unplaced: unplaced.length, box: { width: W, height: H, depth: D, thickness: t }, reason: '' };
}
