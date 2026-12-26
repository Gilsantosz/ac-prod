/**
 * Montagem do pedido: junta as peças de um cliente/ambiente em produtos prontos e em módulos.
 *
 * O CSV do PCP não traz a posição das peças. O que ele prova, medido em 100.414 linhas (até dez/2026):
 * - Um pedido (coluna AC) é um cliente + ambiente (coluna B) e está sempre em um único lote (1.204 de 1.204).
 * - O item do Promob (coluna AF) junta os componentes do mesmo produto: a chapa de 6 mm da Gallardo Zero e a de
 *   15 mm têm o mesmo item em 774 de 774 pares; tamburato, pivotante, Sequenziato e engrossurado também, sempre
 *   que as duas linhas estão no pedido.
 * - Porta e frente de gaveta têm item próprio, numerado perto do item da caixa. Conferido pela medida em 90
 *   pedidos: a caixa de número mais próximo é a certa em 93 % das portas e 87 % das frentes de gaveta.
 * - Medida da frente: largura = caixa ÷ número de frentes − 3,5 mm (uma só: − 4 mm); altura = caixa − 28 ou − 4 mm.
 *   Com tamponamento nas laterais a frente cobre as chapas de fora e passa da caixa em até uns 60 mm.
 *
 * Tudo aqui é ESTIMADO e só para a tela: nunca substitui a montagem validada nem grava nada.
 */
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';
import { identifyPiece } from './pieceIdentity.mjs';
import { CORE_CELL_MM, CORE_STRIP_MM, GALLARDO_FRAME_MM, LEGER_FRAME_MM, STRIP_WIDTH_MM, TREVISO_FRAME_MM } from './pieceShape.mjs';
import { rotatedSize, rotationFor } from './moduleAssemblyEstimate.mjs';

export const ORDER_ASSEMBLY_VERSION = 'montagem-1';
export const MAX_ORDER_PIECES = 800;
const GAP_MM = 3.5, OVERLAY_MM = 62, FRONT_CLEARANCE_MM = 2, UPPER_FLOOR_MM = 1450, MODULE_GAP_MM = 120, ROW_MM = 6000, ROW_GAP_MM = 1300;
const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;

/** Peça + linha do CSV → o que a montagem precisa saber. */
export function orderEntries(pieces, rowByCode = new Map(), codeOf = piece => piece.traceability_code) {
  return pieces.flatMap(piece => {
    const dims = pieceBoxDimensions(piece); if (!dims) return [];
    const cells = rowByCode.get(codeOf(piece))?.raw_cells, name = String(cells?.[11] || piece.piece_name || piece.description || '');
    const item = /^\d+$/.test(String(cells?.[31] ?? '').trim()) && Number(cells[31]) > 0 ? Number(cells[31]) : null;
    return [{ piece, name, dims, item, row: rowByCode.get(codeOf(piece))?.row_number ?? null, identity: identifyPiece({ name, route: cells?.[26] || '', dimensions: dims }) }];
  });
}

const SIDE = /\b(?:ESQ(?:UERDA)?|DIR(?:EITA)?)\b/;
const handOf = text => /\bESQ(?:UERDA)?\b/.test(text) ? 'left' : /\bDIR(?:EITA)?\b/.test(text) ? 'right' : null;
/** Função da peça dentro da caixa. */
export function carcassRole({ identity }) {
  const { product, text } = identity, hand = handOf(text);
  if (/\b(?:L|SAPATEIRA|TEMPERO|GAVETEIRO|AFASTADOR|NICHO)\b/.test(text) && !(product === 'lateral-gaveta')) return /\bNICHO\b/.test(text) && product === 'base' ? (/\bTETO|\bSUP/.test(text) ? 'top' : 'bottom') : null;
  if (product === 'lateral-gaveta') return hand && `drawer-${hand}`;
  if (product === 'traseira-gaveta') return 'drawer-back';
  if (product === 'contra-frente') return 'drawer-inner-front';
  if (product === 'fundo-gaveta') return 'drawer-bottom';
  if (product === 'lateral') return SIDE.test(text) ? hand : null;
  if (product === 'base') return /\b(?:SUP(?:ERIOR)?|TETO)\b/.test(text) ? 'top' : 'bottom';
  if (product === 'tampo') return 'top';
  return { fundo: 'back', prateleira: 'shelf', travessa: 'rail', 'travessa-puxador': 'handle-rail', divisoria: 'divider', rodape: 'plinth' }[product] || null;
}

const FRAMED = ['gallardo-zero', 'gallardo-zero-vidro', 'gallardo-leger'], PRESSED = ['tamburato', 'porta-pivotante', 'porta-sequenziato', 'chapa-tamburato', 'chapa-pivotante', 'chapa-sequenziato', 'tampo-engrossurado'];
const isSheet = entry => /^chapa-(?:tamburato|pivotante|sequenziato)$/.test(entry.identity.product);
/** Peça que só vira produto pronto junto com outra etiqueta do mesmo item. */
export const joinsOthers = (identity, dims) => Boolean(identity && (FRAMED.includes(identity.product) || isSheet({ identity }) || (identity.product === 'tampo-engrossurado' && (dims?.[2] || 0) < 25)));

/**
 * O produto pronto de um item: camadas de trás para a frente (ou de baixo para cima) e a medida do conjunto.
 * `opened` mostra a chapa prensada aberta em verso, miolo e frente em vez da linha do produto pronto.
 */
function finishedProduct(entries, { frames = {}, opened = false } = {}) {
  const of = (...ids) => entries.filter(entry => ids.includes(entry.identity.product));
  const framed = of(...FRAMED);
  if (framed.length) {
    const front = framed.find(entry => near(entry.dims[2], 6)), back = framed.find(entry => entry.dims[2] >= 12), { product, fill } = (back || front).identity;
    const frame = frames[product] || (product === 'gallardo-leger' ? LEGER_FRAME_MM : GALLARDO_FRAME_MM);
    const layers = [back && { entry: back, z0: 0, label: product === 'gallardo-zero-vidro' ? 'Chapa vazada, atrás' : 'Chapa lisa, atrás', ...(product === 'gallardo-zero-vidro' ? { frame, fill } : {}) }, front && { entry: front, z0: back?.dims[2] || 0, label: 'Moldura de 6 mm, na frente', frame }].filter(Boolean);
    return { size: (back || front).dims, thickness: layers.reduce((sum, layer) => sum + layer.entry.dims[2], 0), layers, front: true, complete: Boolean(front && back), missing: front && back ? null : front ? 'a chapa lisa de trás' : 'a moldura de 6 mm' };
  }
  const parts = of('gallardo-travessa', 'gallardo-painel', 'gallardo-miolo');
  if (parts.length) { const panel = of('gallardo-painel')[0]; return { size: (panel || parts[0]).dims, thickness: panel ? 21 : parts[0].dims[2], layers: [{ entry: panel || parts[0], z0: 0 }], front: true, complete: Boolean(panel) }; }
  // Prensados: a linha do produto pronto já tem a medida final; as chapas de 6 mm têm linha própria, o miolo não.
  const pressed = of(...PRESSED);
  if (pressed.length) {
    const halves = pressed.filter(entry => entry.identity.product === 'tampo-engrossurado' && near(entry.dims[2], 15));
    if (halves.length === 2) { const ordered = [...halves].sort((a, b) => /\bSUP\b/.test(a.identity.text) - /\bSUP\b/.test(b.identity.text)); return { size: ordered[0].dims, thickness: 30, flat: true, front: false, complete: true, layers: ordered.map((entry, i) => ({ entry, z0: 15 * i, label: i ? 'Chapa de cima' : 'Chapa de baixo' })) }; }
    // A etiqueta de 18 mm é a chapa crua, com sobra de corte; o tampo pronto, de 36 mm, tem outra. As tiras não têm etiqueta.
    const thickened = pressed.find(entry => entry.identity.product === 'tampo-engrossurado' && entry.dims[2] >= 25), raw = thickened && pressed.find(entry => entry.identity.product === 'tampo-engrossurado' && near(entry.dims[2], 18));
    if (raw && opened) return { size: thickened.dims, thickness: thickened.dims[2], flat: true, front: false, complete: true, layers: [{ ghost: { thickness: thickened.dims[2] - raw.dims[2], size: thickened.dims.slice(0, 2), frame: STRIP_WIDTH_MM, cells: 1, tone: 'core', name: 'Tiras do engrosso' }, z0: 0, label: 'Tiras por baixo da borda, sem etiqueta' }, { entry: raw, z0: thickened.dims[2] - raw.dims[2], label: 'Chapa de 18 mm, em cima' }] };
    const ready = [...pressed].sort((a, b) => b.dims[2] - a.dims[2])[0], sheets = pressed.filter(isSheet), core = /tamburato/.test(ready.identity.product) ? 30 : 18, size = ready.identity.finished?.dimensions || ready.dims, front = /pivotante|sequenziato/.test(ready.identity.product);
    if (sheets.length && (opened || isSheet(ready))) {
      const middle = { ghost: { thickness: core, size: [size[0], size[1]], frame: CORE_STRIP_MM, cells: Math.max(1, Math.round(size[0] / CORE_CELL_MM)), tone: 'core' }, z0: 6, label: 'Miolo' };
      return { size: [size[0], size[1], core + 12], thickness: core + 12, front, complete: sheets.length >= 2, missing: sheets.length >= 2 ? null : 'a segunda chapa de 6 mm', layers: [{ entry: sheets[0], z0: 0, label: 'Chapa de 6 mm, atrás' }, middle, ...(sheets[1] ? [{ entry: sheets[1], z0: core + 6, label: 'Chapa de 6 mm, na frente' }] : [])] };
    }
    return { size: [size[0], size[1], ready.dims[2]], thickness: ready.dims[2], layers: [{ entry: ready, z0: 0 }], front, complete: true };
  }
  const door = entries.find(entry => entry.identity.front) || (entries.length === 1 ? entries[0] : null);
  return door ? { size: door.dims, thickness: door.dims[2], layers: [{ entry: door, z0: 0, ...(door.identity.product === 'porta-treviso' ? { frame: TREVISO_FRAME_MM, fill: door.identity.fill } : {}) }], front: door.identity.front, complete: true } : null;
}

/**
 * Medida da caixa: largura = base + as duas laterais. Com divisória da altura toda e uma base por vão
 * (roupeiro), soma os vãos; `bays` guarda a largura de cada um, da esquerda para a direita.
 */
function carcassBox(side, by) {
  const [height, depth, thickness] = side.dims, floors = by('bottom').length ? by('bottom') : by('top'), full = by('divider').filter(entry => entry.dims[0] >= height * .85 && entry.dims[1] >= depth * .5);
  const split = full.length > 0 && floors.length === full.length + 1, bays = split ? floors.map(entry => entry.dims[0]) : null;
  const inner = split ? bays.reduce((sum, n) => sum + n, 0) + full.reduce((sum, entry) => sum + entry.dims[2], 0) : floors[0].dims[0];
  return { width: inner + 2 * thickness, height, depth, thickness, bays };
}

/** Itens do Promob: caixa (laterais e base), gaveta solta ou produto (uma peça ou um conjunto colado). */
export function groupOrderItems(entries, { frames = {}, targetId = null } = {}) {
  const groups = new Map();
  entries.forEach((entry, index) => { const key = entry.item ?? `sem-item-${index}`; if (!groups.has(key)) groups.set(key, { key, item: entry.item, entries: [] }); groups.get(key).entries.push(entry); });
  return [...groups.values()].map(group => {
    const roles = group.entries.map(carcassRole), at = role => group.entries[roles.indexOf(role)];
    const side = at('left') || at('right'), base = at('bottom') || at('top');
    if (side && base) return { ...group, kind: 'caixa', box: carcassBox(side, role => group.entries.filter((_, i) => roles[i] === role)) };
    if (roles.some(role => role?.startsWith('drawer'))) return { ...group, kind: 'gaveta' };
    const target = group.entries.find(entry => entry.piece.id === targetId), product = finishedProduct(group.entries, { frames, opened: Boolean(target && (isSheet(target) || (target.identity.product === 'tampo-engrossurado' && target.dims[2] < 25))) });
    return { ...group, kind: 'produto', product, front: Boolean(product?.front) };
  });
}

/** Medida da frente contra a caixa: 0 = regra exata da fábrica, 1 = cabe com tamponamento, 2 = cabe, 3 = não cabe. */
export function frontFit([height, width], box, drawer = false) {
  if (height > box.height + OVERLAY_MM || width > box.width + OVERLAY_MM) return 3;
  const counts = Array.from({ length: Math.max(4, Math.min(8, Math.ceil(box.width / 300))) }, (_, i) => i + 1), exactWidth = counts.some(k => near(box.width / k - width, k === 1 ? 4 : GAP_MM, 1.01)), looseWidth = counts.some(k => Math.abs(k * (width + GAP_MM) - box.width) <= OVERLAY_MM);
  const exactHeight = drawer || [4, 28].some(gap => near(box.height - height, gap, 1.01));
  return exactWidth && exactHeight ? 0 : exactWidth || looseWidth ? 1 : 2;
}
const FIT_COST = [0, 120, 400], FIT_REACH = [1500, 700, 300];

/** Liga cada frente e gaveta solta à caixa dela: número de item mais próximo entre as caixas em que ela cabe. */
export function assignToCarcasses(groups) {
  const carcasses = groups.filter(group => group.kind === 'caixa' && group.item !== null), links = new Map(), used = new Map();
  const room = box => (box.width + OVERLAY_MM) * (box.height + OVERLAY_MM);
  const options = [];
  for (const group of groups) {
    if (group.item === null) continue;
    if (group.kind === 'gaveta') {
      const across = Math.max(...group.entries.filter(entry => ['drawer-back', 'drawer-inner-front', 'drawer-bottom'].includes(carcassRole(entry))).map(entry => entry.dims[0]), 0);
      for (const carcass of carcasses) { const distance = Math.abs(carcass.item - group.item); if (across <= carcass.box.width && distance <= 700) options.push({ group, carcass, distance, fit: 1, cost: distance, area: 0 }); }
    } else if (group.front && group.product) {
      const drawer = group.product.layers[0].entry.identity.product === 'frente-gaveta', [height, width] = group.product.size;
      for (const carcass of carcasses) {
        const fit = frontFit([height, width], carcass.box, drawer), distance = Math.abs(carcass.item - group.item);
        if (fit < 3 && distance <= FIT_REACH[fit]) options.push({ group, carcass, distance, fit, cost: distance + FIT_COST[fit], area: height * width });
      }
    }
  }
  options.sort((a, b) => a.cost - b.cost || a.group.item - b.group.item);
  for (const { group, carcass, distance, fit, area } of options) {
    if (links.has(group.key)) continue;
    const taken = used.get(carcass.key) || 0;
    if (area && taken + area > room(carcass.box) * 1.02) continue;
    links.set(group.key, { carcass: carcass.key, distance, fit }); used.set(carcass.key, taken + area);
  }
  return links;
}

/** Arruma as frentes na boca da caixa: em fileiras de mesma altura ou em colunas de mesma largura. */
export function arrangeFronts(fronts, box) {
  if (!fronts.length) return [];
  const pack = (key, across, limitMain, limitCross) => {
    // Cada fila junta frentes iguais em `key`; quando a fila enche, abre outra.
    const lines = [];
    for (const front of [...fronts].sort((a, b) => b[key] - a[key] || b[across] - a[across] || (a.hand === 'left' ? -1 : 0) - (b.hand === 'left' ? -1 : 0))) {
      const line = lines.find(item => near(item.size, front[key]) && item.used + front[across] + GAP_MM <= limitMain);
      if (line) { line.fronts.push(front); line.used += front[across] + GAP_MM; } else lines.push({ size: front[key], used: front[across] + GAP_MM, fronts: [front] });
    }
    const cross = lines.reduce((sum, line) => sum + line.size + GAP_MM, 0);
    return { lines, cross, error: lines.reduce((sum, line) => sum + Math.max(0, limitMain - OVERLAY_MM - line.used), 0) / lines.length + Math.abs(cross - (limitCross - OVERLAY_MM)) * (cross > limitCross ? 4 : 1) };
  };
  const wide = box.width + OVERLAY_MM, tall = box.height + OVERLAY_MM, rows = pack('height', 'width', wide, tall), columns = pack('width', 'height', tall, wide);
  const out = [], fromTop = fronts.every(front => front.position === 'superior');
  if (rows.error <= columns.error) {
    // Fileiras: a mais alta embaixo; as gavetas menores ficam em cima. A folga da gola (28 mm) sobra acima de cada fileira.
    let y = fromTop ? box.height + (rows.cross - box.height > 0 ? (rows.cross - box.height) / 2 : 0) - rows.cross : Math.min(FRONT_CLEARANCE_MM, (box.height - rows.cross) / 2);
    const free = box.height - rows.lines.reduce((sum, line) => sum + line.size, 0) - FRONT_CLEARANCE_MM, gap = !fromTop && free / rows.lines.length > GAP_MM && free / rows.lines.length <= 60 ? free / rows.lines.length : GAP_MM;
    for (const line of rows.lines) { let x = -(line.used - GAP_MM) / 2; for (const front of line.fronts) { out.push({ front, x: x + front.width / 2, y: y + front.height / 2 }); x += front.width + GAP_MM; } y += line.size + gap; }
  } else {
    let x = -(columns.cross - GAP_MM) / 2;
    for (const line of columns.lines) { let y = Math.min(FRONT_CLEARANCE_MM, (box.height - line.used) / 2); for (const front of line.fronts) { out.push({ front, x: x + line.size / 2, y: y + front.height / 2 }); y += front.height + GAP_MM; } x += line.size + GAP_MM; }
  }
  return out;
}

const thick = layer => layer.entry ? layer.entry.dims[2] : layer.ghost.thickness;
const layerExtra = ({ frame, fill, ghost }) => ({ ...(frame ? { frame } : {}), ...(fill ? { fill } : {}), ...(ghost ? { ghost } : {}) });
/** Miolo: aparece no conjunto aberto, mas não tem etiqueta própria. */
const ghostPiece = ({ thickness, size, name = 'Miolo' }, key) => ({ id: `miolo:${key}`, piece_name: name, length: size[0], width: size[1], thickness, material: '' });
const AXES = ['x', 'y', 'z'];
/** Que eixos do módulo as medidas F e G seguem: os que mais batem com os vãos dados. */
function orient(dims, spans) {
  let best = null;
  for (const a of AXES) for (const b of AXES) if (a !== b && spans[a]?.length && spans[b]?.length) {
    const score = Math.min(...spans[a].map(s => Math.abs(dims[0] - s))) + Math.min(...spans[b].map(s => Math.abs(dims[1] - s)));
    if (!best || score < best.score) best = { a, b, score };
  }
  return best;
}
const extent = (dims, { a, b }) => ({ [a]: dims[0], [b]: dims[1], [AXES.find(axis => axis !== a && axis !== b)]: dims[2] });
const FRONTAL = { a: 'y', b: 'x', normal: '+z' };

/**
 * Peças de uma caixa e das frentes dela, em mm: X para a direita, Y para cima, +Z para a frente, chão em Y = 0.
 * `explode` é o sentido em que a peça se afasta na vista explodida.
 */
export function assembleCarcass(carcass, drawers = [], fronts = []) {
  const { width: W, height: H, depth: D, thickness: t } = carcass.box, parts = [], loose = [];
  const add = (entry, position, mapping, location, explode, extra = {}) => parts.push({ piece: entry.piece || ghostPiece(entry.ghost, `${carcass.key}-${parts.length}`), position, rotation: rotationFor(mapping.a, mapping.b, mapping.normal), location, explode, estimated: true, ...extra });
  const byRole = {};
  for (const entry of [...carcass.entries, ...drawers.flatMap(group => group.entries)]) { const role = carcassRole(entry); if (role) (byRole[role] ||= []).push(entry); else loose.push(entry); }
  const take = role => byRole[role] || [], numbered = (label, i, total) => total > 1 ? `${label} ${i + 1} de ${total}` : label;
  // O segundo jogo de laterais, quando existe, não tem posição provada: fica ao lado.
  loose.push(...take('left').slice(1), ...take('right').slice(1));
  if (take('left')[0]) add(take('left')[0], [-W / 2 + t / 2, H / 2, 0], { a: 'y', b: 'z', normal: '+x' }, 'Lateral esquerda', [-1, 0, 0]);
  if (take('right')[0]) add(take('right')[0], [W / 2 - t / 2, H / 2, 0], { a: 'y', b: 'z', normal: '-x' }, 'Lateral direita', [1, 0, 0]);
  // Rodapé da largura de dentro: as laterais vão até o chão e a base sobe a altura dele.
  const inner = W - 2 * t, front = D / 2, plinths = take('plinth').map(entry => ({ entry, long: Math.max(entry.dims[0], entry.dims[1]), tall: Math.min(entry.dims[0], entry.dims[1]) })), across = plinths.filter(item => near(item.long, inner, 8)), floor = across.length ? across[0].tall : 0;
  // Divisória da altura toda separa os vãos; a menor divide um vão, da base até a prateleira de cima dela.
  const bottom = take('bottom'), top = take('top'), dividers = take('divider'), shelfWidths = [...take('shelf'), ...take('rail')].map(entry => entry.dims[0]);
  const full = dividers.filter(entry => entry.dims[0] >= H * .85 && entry.dims[1] >= D * .5), lying = dividers.filter(entry => !full.includes(entry) && shelfWidths.some(width => near(width, entry.dims[0]))), partial = dividers.filter(entry => !full.includes(entry) && !lying.includes(entry) && entry.dims[0] < H);
  loose.push(...dividers.filter(entry => ![full, lying, partial].some(list => list.includes(entry))));
  const widths = carcass.box.bays || bayWidths(inner, t, full.length, shelfWidths);
  let edge = -inner / 2; const bays = widths.map((width, i) => { const bay = { x: edge + width / 2, width }; edge += width; const divider = full[i]; if (divider) { const low = near(divider.dims[0], H, 2) ? 0 : floor + t; add(divider, [edge + divider.dims[2] / 2, Math.min(low, H - divider.dims[0]) + divider.dims[0] / 2, front - divider.dims[1] / 2], { a: 'y', b: 'z' }, numbered('Divisória', i, full.length), [0, 0, 0]); edge += divider.dims[2]; } return bay; });
  /** Distribui as peças pelos vãos em que a largura serve, primeiro o mais vazio. */
  const spread = (entries, sizeOf = entry => entry.dims[0]) => {
    const count = bays.map(() => 0), whole = [], placed = [];
    for (const entry of entries) {
      if (bays.length > 1 && near(sizeOf(entry), inner, 40)) { whole.push({ entry, x: 0, index: whole.length }); continue; }
      const [, , i] = bays.map((bay, i) => [Math.round(Math.abs(bay.width - sizeOf(entry)) / 3), count[i], i]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0]; placed.push({ entry, bay: i, x: bays[i].x, index: count[i]++ });
    }
    return [...placed.map(item => ({ ...item, total: count[item.bay] })), ...whole.map(item => ({ ...item, total: whole.length }))];
  };
  spread(bottom).forEach(({ entry, x, index }) => add(entry, [x, floor + entry.dims[2] / 2 + index * (entry.dims[2] + 2), front - entry.dims[1] / 2], { a: 'x', b: 'z' }, 'Base inferior', [0, -1, 0]));
  spread(top).forEach(({ entry, x, index }) => add(entry, [x, H - entry.dims[2] / 2 - index * (entry.dims[2] + 2), front - entry.dims[1] / 2], { a: 'x', b: 'z' }, 'Base superior', [0, 1, 0]));
  // Fundos: um por vão, ou empilhados quando a altura de dois fecha a do móvel.
  const backs = take('back').map(entry => { const mapping = orient(entry.dims, { x: [W, inner, ...widths], y: [H, H - floor, H - 2 * t] }) || FRONTAL; return { entry, mapping, s: extent(entry.dims, mapping) }; }), stack = new Map();
  for (const { entry, x } of spread(backs, item => item.s.x)) {
    const { s: size } = entry, column = stack.get(x) || { y: H - Math.min(H, size.y) > floor + 60 ? floor : (H - size.y) / 2, z: 0 }, fits = !column.any || column.y + size.y <= H + 12;
    if (!fits) { column.y = (H - size.y) / 2; column.z += size.z + 2; }
    add(entry.entry, [x, column.y + size.y / 2, -D / 2 + 10 + size.z / 2 + column.z], entry.mapping, 'Fundo', [0, 0, -1]); column.y += size.y; column.any = true; stack.set(x, column);
  }
  // Divisória baixa: no meio do vão, com as prateleiras estreitas de cada lado e a larga apoiada em cima.
  const shelves = take('shelf'), cells = [];
  spread(partial, () => Math.max(...widths)).forEach(({ entry, bay = 0, index, total }) => {
    const { x, width } = bays[bay], step = (width + entry.dims[2]) / (total + 1), at = x - width / 2 + step * (index + 1) - entry.dims[2] / 2;
    add(entry, [at, floor + t + entry.dims[0] / 2, front - entry.dims[1] / 2], { a: 'y', b: 'z' }, numbered('Divisória baixa', index, total), [0, 0, .3]);
    if (!index) for (let i = 0; i <= total; i++) cells.push({ x: x - width / 2 + step * i + (step - entry.dims[2]) / 2, width: step - entry.dims[2], tall: entry.dims[0], bay, count: 0 });
  });
  const narrow = shelves.filter(entry => cells.some(cell => near(cell.width, entry.dims[0], 4)) && !widths.some(width => near(width, entry.dims[0], 4))), cellOf = narrow.map(entry => { const cell = cells.filter(item => near(item.width, entry.dims[0], 4)).sort((a, b) => a.count - b.count)[0]; cell.count++; return { entry, cell, index: cell.count }; });
  cellOf.forEach(({ entry, cell, index }) => add(entry, [cell.x, floor + t + cell.tall * index / (cell.count + 1), front - entry.dims[1] / 2 - Math.max(0, D - entry.dims[1]) / 2], { a: 'x', b: 'z' }, `Prateleira ${index} de ${cell.count}, ao lado da divisória`, [0, 0, .45]));
  spread([...shelves.filter(entry => !narrow.includes(entry)), ...lying]).forEach(({ entry, bay, x, index, total }) => {
    const over = cells.find(cell => cell.bay === (bay ?? 0)), from = over ? floor + t + over.tall : floor + t, height = over && !index ? from + entry.dims[2] / 2 : over ? from + (H - t - from) * index / total : floor + (H - floor) * (index + 1) / (total + 1);
    add(entry, [x, height, front - entry.dims[1] / 2 - Math.max(0, D - entry.dims[1]) / 2], { a: 'x', b: 'z' }, lying.includes(entry) ? 'Divisória, deitada (confira)' : numbered('Prateleira', index, total), [0, 0, .45]);
  });
  spread(take('rail')).forEach(({ entry, x, index, total }) => {
    // Sem base superior a caixa fecha com travessas deitadas em cima: a da frente e a de trás.
    if (!top.length && index < 2) return add(entry, [x, H - entry.dims[2] / 2, (index ? -1 : 1) * (front - entry.dims[1] / 2 - 15 * index)], { a: 'x', b: 'z' }, `${numbered('Travessa', index, total)}, em cima`, [0, 1, 0]);
    // As demais ficam em pé, atrás, da mais alta para a mais baixa.
    const order = top.length ? index : index - 2, rest = top.length ? total : total - 2, high = H - t * 2 - entry.dims[1] / 2 - 4, low = floor + t + entry.dims[1] / 2;
    return add(entry, [x, rest > 1 ? high - (high - low) * order / (rest - 1) : high, -front + 20 + entry.dims[2] / 2], { a: 'x', b: 'y' }, `${numbered('Travessa', index, total)}, atrás`, [0, 0, -.6]);
  });
  // Rodapé: o primeiro na frente, o segundo atrás; os da profundidade ficam dos lados.
  let faces = 0, ends = 0;
  for (const { entry, long, tall } of plinths) {
    const flat = entry.dims[0] >= entry.dims[1], a = flat ? 0 : 1, turn = axis => flat ? { a: axis, b: 'y' } : { a: 'y', b: axis };
    if (across.some(item => item.entry === entry) && faces < 2) { add(entry, [0, tall / 2, faces ? -front + 40 : front - 40], turn('x'), faces ? 'Rodapé, atrás' : 'Rodapé, na frente', [0, -1, faces ? -.5 : .5]); faces++; }
    else if (long <= D + 5 && long > D * .4 && ends < 2 && entry.dims[a]) { add(entry, [(ends ? 1 : -1) * (inner / 2 - t), tall / 2, 0], turn('z'), 'Rodapé, de lado', [ends ? .5 : -.5, -1, 0]); ends++; }
    else loose.push(entry);
  }
  // Frentes: cada camada da porta é uma etiqueta (a chapa lisa atrás e a moldura na frente).
  const list = fronts.map(({ group, link }) => { const main = group.product.layers.find(layer => layer.entry).entry; return { group, link, height: group.product.size[0], width: group.product.size[1], hand: main.identity.hand === 'esquerda' ? 'left' : main.identity.hand === 'direita' ? 'right' : null, position: main.identity.position, drawer: main.identity.product === 'frente-gaveta' }; });
  const arranged = arrangeFronts(list, carcass.box), z = front + FRONT_CLEARANCE_MM;
  arranged.forEach(({ front: face, x, y }, index) => face.group.product.layers.forEach((layer, order) => add(layer.entry || layer, [x, y, z + layer.z0 + thick(layer) / 2], FRONTAL,
    `${face.drawer ? 'Frente de gaveta' : 'Porta'} ${index + 1} de ${arranged.length}${layer.label ? `: ${layer.label.toLowerCase()}` : ''}${face.link.fit === 0 ? ' · medida confere com a caixa' : ' · ligada pelo número do item, confira'}`, [0, 0, 1 + order * .45], layerExtra(layer))));
  // Travessa do puxador: tem a largura de fora da caixa e fica no plano das portas, na folga acima de cada fileira.
  const rows = [...new Set(arranged.map(({ front: face, y }) => Math.round(y + face.height / 2)))].sort((a, b) => b - a), pulls = take('handle-rail');
  pulls.forEach((entry, i) => { const mapping = entry.dims[0] >= entry.dims[1] ? { a: 'x', b: 'y' } : FRONTAL, size = extent(entry.dims, mapping); if (Math.abs(size.x - W) > OVERLAY_MM) return loose.push(entry); const high = i && rows[i] ? rows[i] + 28 : H - i * (rows[i] ? 0 : H / pulls.length); return add(entry, [0, high - size.y / 2, z + size.z / 2], mapping, numbered('Travessa do puxador', i, pulls.length), [0, 0, .8]); });
  placeDrawers(byRole, arranged.filter(item => item.front.drawer), carcass.box, add, loose, floor);
  // Sem posição provada: ao lado da caixa, em pé, para ninguém achar que sumiu.
  // Sem posição provada: em bloco ao lado do móvel, em prateleiras de até a largura dele, para não encolher o módulo na tela.
  const bank = Math.max(900, W * .9), roof = Math.max(H, 1200); let left0 = W / 2 + 220, x = 0, y = 0, high = 0, wide = 0;
  loose.map(entry => { const tall = entry.dims[0] >= entry.dims[1] && entry.dims[0] <= Math.max(H, 900) && entry.dims[1] > 150, mapping = tall ? FRONTAL : { a: 'x', b: 'y' }; return { entry, mapping, size: extent(entry.dims, mapping) }; })
    .sort((a, b) => b.size.y - a.size.y || b.size.x - a.size.x).forEach(({ entry, mapping, size }) => {
      if (x && x + size.x > bank) { y += high + 40; x = 0; high = 0; }
      if (y && y + size.y > roof) { left0 += wide + 120; x = 0; y = 0; high = 0; wide = 0; }
      add(entry, [left0 + x + size.x / 2, y + size.y / 2, 0], mapping, 'Sem posição estimada: ao lado do módulo', [0, 0, 0], { aside: true });
      x += size.x + 40; high = Math.max(high, size.y); wide = Math.max(wide, x);
    });
  return { parts, loose };
}

/** Largura dos vãos entre as divisórias: usa as medidas das prateleiras quando elas fecham a conta. */
function bayWidths(inner, t, dividers, widths) {
  const count = dividers + 1, free = inner - dividers * t; if (count === 1) return [inner];
  const sizes = [...new Set(widths.map(width => Math.round(width * 10) / 10))].filter(width => width < free);
  const search = (left, sum) => { if (!left) return near(sum, free, 3) ? [] : null; for (const size of sizes) { const rest = sum + size <= free + 3 ? search(left - 1, sum + size) : null; if (rest) return [size, ...rest]; } return null; };
  return (count <= 4 && search(count, 0)) || Array(count).fill(free / count);
}

/** Caixas de gaveta: a enésima peça de cada tipo forma a enésima gaveta, atrás da frente dela quando a conta fecha. */
function placeDrawers(byRole, faces, { width: W, depth: D, thickness: t }, add, loose, floor = 0) {
  const get = role => byRole[`drawer-${role}`] || [], boxes = get('left').length, sorted = [...faces].sort((a, b) => a.y - b.y || a.x - b.x), matched = boxes > 0 && sorted.length === boxes;
  let y = floor + t + 20;
  for (let n = 0; n < boxes; n++) {
    const [left, right, back, front, bottom] = ['left', 'right', 'back', 'inner-front', 'bottom'].map(role => get(role)[n]);
    const [depth, height, dt] = left.dims, width = back ? back.dims[0] + 2 * dt : W - 2 * t - 40, face = matched ? sorted[n] : null;
    const x = face ? face.x : 0, low = face ? Math.max(floor + t + 5, face.y - face.front.height / 2 + 15) : y, z = D / 2 - depth / 2 - 4, cy = low + height / 2, label = `Gaveta ${n + 1} de ${boxes}`, out = [0, 0, .75];
    add(left, [x - width / 2 + dt / 2, cy, z], { a: 'z', b: 'y' }, `${label}, lateral esquerda`, out);
    if (right) add(right, [x + width / 2 - dt / 2, cy, z], { a: 'z', b: 'y' }, `${label}, lateral direita`, out);
    if (back) add(back, [x, low + back.dims[1] / 2, z - depth / 2 + back.dims[2] / 2], { a: 'x', b: 'y' }, `${label}, traseira`, out);
    if (front) add(front, [x, low + front.dims[1] / 2, z + depth / 2 - front.dims[2] / 2], { a: 'x', b: 'y' }, `${label}, contrafrente`, out);
    if (bottom) add(bottom, [x, low + 8 + bottom.dims[2] / 2, z], orient(bottom.dims, { x: [width], z: [depth] }), `${label}, fundo`, out);
    y += height + 20;
  }
  for (const role of ['right', 'back', 'inner-front', 'bottom']) loose.push(...get(role).slice(boxes));
}

/** Caixa que envolve as peças: [x0, y0, z0, x1, y1, z1]. */
export function extentOf(parts) {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const { piece, position, rotation } of parts) { const size = rotatedSize(pieceBoxDimensions(piece), rotation); for (let i = 0; i < 3; i++) { box[i] = Math.min(box[i], position[i] - size[i] / 2); box[i + 3] = Math.max(box[i + 3], position[i] + size[i] / 2); } }
  return box;
}
const isUpper = (carcass, fronts) => fronts.some(({ group }) => group.product.layers[0].entry.identity.position === 'superior') || (!fronts.some(({ group }) => group.product.layers[0].entry.identity.position === 'inferior') && carcass.box.depth <= 420 && carcass.box.height <= 1000);
const describe = ({ width, height, depth }) => [width, height, depth].map(n => String(Math.round(n * 10) / 10).replace('.', ',')).join(' × ');

/** Uma peça ou um conjunto colado, sozinho: frente em pé, tampo deitado. */
function standaloneProduct(group) {
  if (!group.product) {
    let x = 0; const parts = group.entries.map(entry => { const mapping = entry.dims[0] >= entry.dims[1] && entry.dims[0] > 1000 ? { a: 'y', b: 'x' } : { a: 'x', b: 'y' }, s = extent(entry.dims, mapping), at = x + s.x / 2; x += s.x + 40; return { piece: entry.piece, position: [at, s.y / 2, 0], rotation: rotationFor(mapping.a, mapping.b), location: 'Peça do mesmo item', explode: [0, 0, 0], estimated: true }; });
    return parts.map(part => ({ ...part, position: [part.position[0] - (x - 40) / 2, part.position[1], part.position[2]] }));
  }
  const { layers, size, thickness, flat } = group.product, mapping = flat ? { a: 'x', b: 'z' } : group.front || size[0] < size[1] ? FRONTAL : { a: 'x', b: 'y' }, height = mapping.b === 'y' ? size[1] : size[0], middle = (layers.length - 1) / 2;
  return layers.map((layer, index) => { const at = layer.z0 + thick(layer) / 2 - thickness / 2, away = index - middle;
    return { piece: layer.entry?.piece || ghostPiece(layer.ghost, group.key), position: flat ? [0, at + thickness / 2, 0] : [0, height / 2, at], rotation: rotationFor(mapping.a, mapping.b, mapping.normal), location: layer.label || 'Peça', explode: flat ? [0, away, 0] : [0, 0, away], estimated: true, ...layerExtra(layer) }; });
}

/**
 * Monta o pedido inteiro e diz em que módulo está a peça aberta.
 * `targetFront` = face da peça aberta que fica para fora (a cava pode estar na A ou na B).
 * `frames` = largura da moldura lida no desenho, por produto.
 * @returns {{module, modules, product, environment, free, total}} `module` é null quando a peça não tem caixa no pedido.
 */
export function assembleOrder(entries, targetId, { frames = {}, targetFront = 'A' } = {}) {
  const groups = groupOrderItems(entries, { frames, targetId }), links = assignToCarcasses(groups), byKey = new Map(groups.map(group => [group.key, group]));
  const modules = groups.filter(group => group.kind === 'caixa').sort((a, b) => (a.item ?? 0) - (b.item ?? 0)).map((carcass, index) => {
    const members = [...links].filter(([, link]) => link.carcass === carcass.key).map(([key, link]) => ({ group: byKey.get(key), link }));
    const drawers = members.filter(({ group }) => group.kind === 'gaveta').map(({ group }) => group), fronts = members.filter(({ group }) => group.kind === 'produto');
    const { parts, loose } = assembleCarcass(carcass, drawers, fronts);
    return { key: carcass.key, item: carcass.item, number: index + 1, box: carcass.box, size: describe(carcass.box), upper: isUpper(carcass, fronts), parts, loose, ids: new Set([...carcass.entries, ...members.flatMap(({ group }) => group.entries)].map(entry => entry.piece.id)),
      fronts: fronts.length, proven: fronts.filter(({ link }) => link.fit === 0).length };
  });
  const own = groups.find(group => group.entries.some(entry => entry.piece.id === targetId)) || null, module = modules.find(item => item.ids.has(targetId)) || null;
  const placed = new Set(modules.flatMap(item => [...item.ids])), free = groups.filter(group => !group.entries.some(entry => placed.has(entry.piece.id)));
  const product = own?.kind === 'produto' ? { ...own.product, item: own.item, entries: own.entries, parts: standaloneProduct(own) } : null, front = rotationFor('y', 'x', '+z').join(), turned = rotationFor('y', 'x', '-z');
  const face = list => targetFront === 'B' ? list.map(part => part.piece.id === targetId && part.rotation.join() === front ? { ...part, rotation: turned } : part) : list;
  // A peça aberta nunca some: componente sem lugar próprio (o filete da palha) aparece ao lado.
  const opened = entries.find(entry => entry.piece.id === targetId), withTarget = list => {
    if (!opened || !list.length || list.some(part => part.piece.id === targetId)) return list;
    const mapping = opened.dims[0] >= opened.dims[1] ? { a: 'x', b: 'y' } : FRONTAL, size = extent(opened.dims, mapping), box = extentOf(list);
    return [...list, { piece: opened.piece, position: [box[3] + 200 + size.x / 2, size.y / 2, 0], rotation: rotationFor(mapping.a, mapping.b, mapping.normal), location: 'Componente do mesmo item: ao lado', explode: [0, 0, 0], estimated: true, aside: true }];
  };
  if (product) product.parts = face(withTarget(product.parts));
  if (module) module.parts = face(withTarget(module.parts));
  return { version: ORDER_ASSEMBLY_VERSION, module, modules, product, environment: { parts: face(withTarget(arrangeEnvironment(modules, free, targetId).parts)) }, free: free.flatMap(group => group.entries), total: entries.length };
}

/**
 * O ambiente inteiro. O PCP não traz a posição real de cada módulo: os baixos ficam na fileira da frente, com os
 * aéreos por cima, e os altos atrás. Cada fileira vai até uns 6 m para o conjunto caber na tela.
 */
function arrangeEnvironment(modules, free, targetId) {
  const parts = [], shift = (list, [dx, dy, dz], tag) => list.forEach(part => parts.push({ ...part, position: [part.position[0] + dx, part.position[1] + dy, part.position[2] + dz], module: tag }));
  const boxed = modules.map(item => ({ list: item.parts.filter(part => !part.aside || part.piece.id === targetId), number: item.number, upper: item.upper, tall: item.box.height, width: 0 })), loose = free.filter(item => (item.kind === 'produto' && (item.front || (item.product && item.entries.length > 1))) || item.entries.some(entry => entry.piece.id === targetId))
    .map(group => ({ list: standaloneProduct(group), number: null, upper: false, tall: group.product && (group.front || group.product.size[0] < group.product.size[1]) ? group.product.size[0] : 0 }));
  for (const item of [...boxed, ...loose]) { item.box = extentOf(item.list); item.width = item.box[3] - item.box[0]; }
  const wrap = items => { const rows = [], total = items.reduce((sum, item) => sum + item.width + MODULE_GAP_MM, 0), limit = Math.max(ROW_MM, total / 4); let row = null; for (const item of items) { if (!row || row.width + item.width > limit) rows.push(row = { items: [], width: 0 }); row.items.push(item); row.width += item.width + MODULE_GAP_MM; } return rows; };
  const low = wrap(boxed.filter(item => !item.upper && item.tall <= UPPER_FLOOR_MM)), high = wrap(boxed.filter(item => item.upper)), tall = wrap(boxed.filter(item => !item.upper && item.tall > UPPER_FLOOR_MM)), rest = wrap(loose);
  let z = 0; const lay = (row, y = 0) => { let x = -row.width / 2, back = 0; for (const item of row.items) { shift(item.list, [x - item.box[0], y, z - item.box[5]], item.number); x += item.width + MODULE_GAP_MM; back = Math.max(back, item.box[5] - item.box[2]); } return back; };
  for (let i = 0; i < Math.max(low.length, high.length); i++) { const back = Math.max(low[i] ? lay(low[i]) : 0, high[i] ? lay(high[i], UPPER_FLOOR_MM) : 0); z -= back + ROW_GAP_MM; }
  for (const row of [...tall, ...rest]) z -= lay(row) + ROW_GAP_MM;
  return { parts };
}
