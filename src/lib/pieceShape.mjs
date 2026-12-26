/**
 * Forma da peça: transforma a identidade (o que a peça é) em corte de borda, janela e camadas que o
 * 3D desenha de verdade. Cada medida diz de onde veio, e o que ainda não tem prova vira pendência.
 *
 * Provas usadas:
 * - PCP: o produto pronto e as chapas dele são linhas vizinhas no lote. TAMBURATO 42 mm + 2 chapas de
 *   6 mm (miolo de 30); PIVOTANTE e SEQUENZIATO 30 mm + 2 chapas de 6 (miolo de 18); ENGROSSURADO
 *   36 mm + 1 chapa de 18 (a segunda camada são tiras, que não têm linha própria); GALLARDO ZERO em
 *   pares 15 + 6 mm; GALLARDO com travessas de 135 mm (duas de 65 e o corte da serra) e vão = corte - 130.
 *   Chapas que ainda vão ser prensadas saem do corte com 10 mm de sobra em cada lado: por isso o quadro
 *   da Gallardo é cortado com 65 mm e fica com 55 mm na porta pronta.
 * - Vídeos da fábrica: seção da cava Sorrento e da Maranello, medida em dois quadros de cada uma com a
 *   espessura de 18 mm como escala (±2 mm); quadro da porta de palha, com o passo da trama como escala; "chapa de 15 prensada com a de 6".
 */
const finite = n => typeof n === 'number' && Number.isFinite(n);
const near = (a, b) => Math.abs(a - b) <= .5;
const mm = n => String(Math.round(n * 10) / 10).replace('.', ',');

export const PIECE_SHAPE_VERSION = 'forma-1';
export const TREVISO_FRAME_MM = 65, GALLARDO_FRAME_MM = 55, GALLARDO_FRAME_CUT_MM = 65;
const LIP_MM = 5.5, CAVA_FACE_MM = 30, CAVA_SLOPE = .64, WINDOW_RADIUS_MM = 5, STRIP_WIDTH_MM = 100;

/** Seções medidas. Cada uma devolve o polígono RETIRADO: [mm para dentro da borda, mm a partir da face]. */
const SECTIONS = {
  // Cava aberta na borda, com fundo inclinado para dentro: é nele que o dedo prende. A aba fica atrás.
  cava: thickness => { const depth = thickness - LIP_MM; return { kind: 'cava', polygon: [[-1, -1], [CAVA_FACE_MM - CAVA_SLOPE, -1], [CAVA_FACE_MM + depth * CAVA_SLOPE, depth], [-1, depth]], width: CAVA_FACE_MM, depth, label: `${mm(CAVA_FACE_MM)} mm na face, ${mm(depth)} mm de fundo, aba de ${mm(LIP_MM)} mm` }; },
  // Chanfro de 45° em toda a borda, sobrando um topo reto do lado oposto.
  chanfro: thickness => { const drop = thickness - LIP_MM; return { kind: 'chanfro', polygon: [[-1, -1], [drop + 1, -1], [-1, drop + 1]], width: drop, depth: drop, label: `chanfro de 45° com ${mm(drop)} mm, topo reto de ${mm(LIP_MM)} mm` }; },
};

/** Janela retangular com cantos da fresa, a `frame` mm de cada borda. */
export function windowPath([length, width], frame, radius = WINDOW_RADIUS_MM) {
  const x0 = frame, y0 = frame, x1 = length - frame, y1 = width - frame;
  if (x1 - x0 < 2 * radius + 1 || y1 - y0 < 2 * radius + 1) return null;
  const corner = (cx, cy, start) => Array.from({ length: 7 }, (_, i) => { const a = start + i / 6 * Math.PI / 2; return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)]; });
  return [...corner(x1 - radius, y0 + radius, -Math.PI / 2), ...corner(x1 - radius, y1 - radius, 0), ...corner(x0 + radius, y1 - radius, Math.PI / 2), ...corner(x0 + radius, y0 + radius, Math.PI)];
}

const layer = (label, thickness, z0, extra = {}) => ({ label, thickness, z0, tone: 'panel', ...extra });
const skin = 6;
/** Chapa + miolo + chapa. `self` marca qual das camadas é a peça da etiqueta (nenhuma = o conjunto pronto). */
const sandwich = (core, coreLabel, self) => [layer('Chapa de 6 mm (verso)', skin, 0), layer(`${coreLabel} de ${core} mm`, core, skin, { tone: 'core' }), layer('Chapa de 6 mm (frente)', skin, skin + core, { self })];
const thickened = self => [layer('Tiras de 18 mm (embaixo)', 18, 0, { tone: 'core', frame: STRIP_WIDTH_MM }), layer('Chapa de 18 mm (em cima)', 18, 18, { self })];

const COMPOSED = 'composição do PCP', VIDEO = 'vídeo da fábrica';

function layersFor(identity, [length, width, thickness], text) {
  const finished = identity.finished?.dimensions || null, own = [length, width], id = identity.product;
  const resized = (layers, size) => layers.map(item => item.self || !size ? item : { ...item, size });
  if (id === 'tamburato' && near(thickness, 42)) return { layers: sandwich(30, 'Miolo'), source: COMPOSED };
  if ((id === 'porta-pivotante' || id === 'porta-sequenziato') && near(thickness, 30)) return { layers: sandwich(18, 'Miolo'), source: COMPOSED };
  if (id === 'chapa-tamburato' && near(thickness, skin)) return { layers: resized(sandwich(30, 'Miolo', true), finished), source: COMPOSED };
  if ((id === 'chapa-pivotante' || id === 'chapa-sequenziato') && near(thickness, skin)) return { layers: resized(sandwich(18, 'Miolo', true), finished), source: COMPOSED };
  if (id === 'tampo-engrossurado') {
    if (near(thickness, 36)) return { layers: thickened(false), source: COMPOSED, pending: ['largura das tiras do engrossurado'] };
    if (near(thickness, 18)) return { layers: resized(thickened(true), finished), source: COMPOSED, pending: ['largura das tiras do engrossurado'] };
    if (near(thickness, 15)) { const top = /\bSUP\b/.test(text); return { layers: [layer('Chapa de 15 mm (embaixo)', 15, 0, { self: !top }), layer('Chapa de 15 mm (em cima)', 15, 15, { self: top })], source: COMPOSED }; }
  }
  if (id === 'gallardo-zero' || id === 'gallardo-zero-vidro') {
    const glass = id === 'gallardo-zero-vidro', front = near(thickness, 6);
    if (front || near(thickness, 15)) return { layers: [layer(`Chapa de 15 mm${glass ? ' vazada' : ''} (fundo)`, 15, 0, { self: !front, frame: glass ? GALLARDO_FRAME_MM : null }), layer('Moldura de 6 mm (frente)', 6, 15, { self: front, frame: GALLARDO_FRAME_MM })], source: COMPOSED };
  }
  if (id === 'gallardo-painel' || id === 'gallardo-miolo') {
    const grow = id === 'gallardo-painel' ? 0 : near(thickness, 3) ? 150 : 124, door = own.map(n => n + grow), at = less => door.map(n => n - less);
    return { layers: [layer('Painel de 6 mm (fundo)', 6, 0, { self: grow === 0, size: door }), layer('Miolo de 6 mm', 6, 6, { self: grow === 124, size: at(124) }), layer('Miolo de 3 mm', 3, 12, { self: grow === 150, size: at(150) }), layer('Quadro de 15 mm (frente)', 15, 6, { size: door, frame: GALLARDO_FRAME_CUT_MM })], source: COMPOSED, pending: ['ordem dos dois miolos da Gallardo'] };
  }
  return null;
}

/**
 * @param described saída de `describePiece`
 * @param dimensions [comprimento (F), largura (G), espessura] em mm
 */
export function pieceShape(described, dimensions) {
  const identity = described?.identity;
  if (!identity || !Array.isArray(dimensions) || dimensions.length !== 3 || !dimensions.every(n => finite(n) && n > 0)) return null;
  const [length, width, thickness] = dimensions, shape = { version: PIECE_SHAPE_VERSION, cuts: [], windows: [], layers: null, infill: null, trim: null, front: described.placement?.front?.side || 'A', facts: [], pending: [] };
  const handle = identity.handle, placed = described.placement?.handleFace, section = handle && !handle.none && handle.section ? SECTIONS[handle.section]?.(thickness) : null;
  if (section && thickness >= 12) {
    const along = placed?.face ? placed.face[0] === 'X' ? width : length : null, run = along && handle.length ? Math.min(handle.length, along) : along;
    if (along && run) shape.cuts.push({ id: `forma-${section.kind}`, kind: section.kind, face: placed.face, side: shape.front, polygon: section.polygon, span: [(along - run) / 2, (along + run) / 2], full: run === along, width: section.width, color: handle.color });
    shape.facts.push([section.kind === 'cava' ? 'Corte da cava' : 'Corte do puxador', `${section.label} · medido no ${VIDEO}, ±2 mm`]);
    if (run && run < along) shape.pending.push('altura em que a cava começa');
    if (!placed) shape.pending.push('borda do puxador (precisa do desenho)');
    else if (described.placement?.front?.proof === 'estimado') shape.pending.push(`face do corte (${section.kind === 'cava' ? 'cava' : 'chanfro'} na frente, como no vídeo)`);
  }
  // Janela: Treviso (palha ou tecido), moldura de 6 mm da Gallardo Zero e as duas chapas da versão com vidro.
  const open = identity.product === 'porta-treviso' || (identity.product === 'gallardo-zero' && near(thickness, 6)) || identity.product === 'gallardo-zero-vidro';
  if (open) {
    const treviso = identity.product === 'porta-treviso', frame = treviso ? TREVISO_FRAME_MM : GALLARDO_FRAME_MM, path = windowPath(dimensions, frame);
    if (path) {
      shape.windows.push({ id: 'forma-janela', path, frame });
      if (identity.fill) shape.infill = { kind: identity.fill, rect: [frame, frame, length - frame, width - frame] };
      shape.facts.push(['Janela', `${mm(length - 2 * frame)} × ${mm(width - 2 * frame)} mm, quadro de ${frame} mm${identity.fill ? `, com ${identity.fill}` : ''}`]);
      shape.pending.push(treviso ? `largura do quadro (${frame} mm medidos no vídeo, ±3 mm)` : `largura do quadro (${frame} mm vêm da Gallardo no PCP e conferem com o vídeo)`);
    } else shape.pending.push(`largura do quadro (peça pequena demais para ${frame} mm)`);
  }
  const composed = layersFor(identity, dimensions, identity.text || '');
  if (composed) {
    shape.layers = composed.layers; shape.pending.push(...(composed.pending || []));
    const tops = Math.max(...shape.layers.map(item => item.z0 + item.thickness));
    shape.facts.push(['Montagem', `${shape.layers.map(item => item.label.toLowerCase()).join(' + ')} = ${mm(tops)} mm · ${composed.source}`]);
  }
  if (identity.finished) shape.trim = identity.finished.trim;
  return shape.cuts.length || shape.windows.length || shape.layers || shape.trim || shape.facts.length ? shape : null;
}

/** Só o que muda a malha: entra na chave do cache do 3D. */
export const shapeMeshKey = shape => shape ? { cuts: shape.cuts.map(({ color, ...cut }) => cut), windows: shape.windows } : null;

/**
 * Posição (z do centro) de cada camada no referencial da peça. Com `self`, a peça da etiqueta fica
 * parada no zero e as vizinhas se afastam dela; sem `self`, o conjunto inteiro fica centrado.
 */
export function shapeLayerPositions(layers, spread, explode = 0) {
  const amount = spread * Math.max(0, Math.min(1, explode)), self = layers.findIndex(item => item.self);
  const low = Math.min(...layers.map(item => item.z0)), high = Math.max(...layers.map(item => item.z0 + item.thickness)), centre = item => item.z0 + item.thickness / 2;
  const origin = self >= 0 ? centre(layers[self]) : (low + high) / 2, pivot = self >= 0 ? self : (layers.length - 1) / 2;
  return layers.map((item, index) => centre(item) - origin + (index - pivot) * amount);
}
