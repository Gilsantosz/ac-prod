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
 * - Paileo: no PCP cada chapa de 450 mm é seguida de 10 réguas de 30 × 25 mm (31 de 31 chapas), logo um
 *   canal a cada 45 mm. O Paileo Edit só muda a largura e o comprimento da chapa (produção, 26/12/2026).
 * - Foto das portas prontas: a cava inteira corre a borda de cima toda; a meia cava parte da abertura e
 *   acaba na metade da largura (51 % pela perspectiva), com o canto da fresa arredondado.
 * - Mão-amiga (explicação da fábrica): um dos lados longos leva corte de 45°, na espessura toda, para travar na parede.
 * - Maranello: o chanfro fica atrás da porta, onde os dedos puxam (produção, 26/12/2026). O PCP confirma: com furação,
 *   a porta "topo" tem só o programa A em 957 de 974 linhas, logo o chanfro sai pela mesma face dos canecos.
 * - Pivotante: pivô a 100 mm da lateral, em cima e embaixo (produção, 26/12/2026). O lado muda com a abertura da
 *   porta e não vem no PCP (nenhuma coluna das 38 portas traz direita ou esquerda): o 3D marca os dois possíveis.
 * - Tiras do engrossurado: não vêm no PCP. 100 mm é medida de mercado (guias de marcenaria usam de 70 a 100 mm).
 * - Vídeos da fábrica: seção da cava Sorrento e da Maranello, medida em dois quadros de cada uma com a
 *   espessura de 18 mm como escala (±2 mm); quadro da porta de palha, com o passo da trama como escala; "chapa de 15 prensada com a de 6".
 */
const finite = n => typeof n === 'number' && Number.isFinite(n);
const near = (a, b) => Math.abs(a - b) <= .5;
const mm = n => String(Math.round(n * 10) / 10).replace('.', ',');

export const PIECE_SHAPE_VERSION = 'forma-5';
export const TREVISO_FRAME_MM = 65, GALLARDO_FRAME_MM = 55, GALLARDO_FRAME_CUT_MM = 65;
// Paileo confirmado pela produção em 26/12/2026: canal de 5 mm e régua em pé, com 25 mm de frente e 30 mm de altura.
export const PAILEO_PITCH_MM = 45, PAILEO_STRIP_MM = 25, PAILEO_STRIP_HEIGHT_MM = 30, PAILEO_CHANNEL_DEPTH_MM = 5, HALF_CAVA_END_RADIUS_MM = 6;
export const PIVOT_INSET_MM = 100;
const LIP_MM = 5.5, CAVA_FACE_MM = 30, CAVA_SLOPE = .64, WINDOW_RADIUS_MM = 5, STRIP_WIDTH_MM = 100, STRIP_PENDING = `largura das tiras do engrossurado (desenhadas com ${STRIP_WIDTH_MM} mm: no mercado vão de 70 a 100 mm)`;

/** Seções medidas. Cada uma devolve o polígono RETIRADO: [mm para dentro da borda, mm a partir da face]. */
const SECTIONS = {
  // Cava aberta na borda, com fundo inclinado para dentro: é nele que o dedo prende. A aba fica atrás.
  cava: thickness => { const depth = thickness - LIP_MM; return { kind: 'cava', polygon: [[-1, -1], [CAVA_FACE_MM - CAVA_SLOPE, -1], [CAVA_FACE_MM + depth * CAVA_SLOPE, depth], [-1, depth]], width: CAVA_FACE_MM, depth, label: `${mm(CAVA_FACE_MM)} mm na face, ${mm(depth)} mm de fundo, aba de ${mm(LIP_MM)} mm` }; },
  // Chanfro de 45° em toda a borda, sobrando um topo reto do lado oposto.
  chanfro: thickness => { const drop = thickness - LIP_MM; return { kind: 'chanfro', polygon: [[-1, -1], [drop + 1, -1], [-1, drop + 1]], width: drop, depth: drop, label: `chanfro de 45° com ${mm(drop)} mm, topo reto de ${mm(LIP_MM)} mm` }; },
};

/** Canais da chapa Paileo: iguais e centrados, do começo ao fim do comprimento. */
export function paileoChannels([length, width, thickness]) {
  const count = Math.floor(width / PAILEO_PITCH_MM + 1e-6);
  if (count < 1 || thickness <= PAILEO_CHANNEL_DEPTH_MM + 2) return null;
  const first = (width - (count - 1) * PAILEO_PITCH_MM) / 2, centers = Array.from({ length: count }, (_, i) => first + i * PAILEO_PITCH_MM), half = PAILEO_STRIP_MM / 2;
  return { count, centers, exact: near(count * PAILEO_PITCH_MM, width), depth: PAILEO_CHANNEL_DEPTH_MM,
    grooves: centers.map((y, i) => ({ id: `forma-canal-${i + 1}`, path: [[-1, y - half], [length + 1, y - half], [length + 1, y + half], [-1, y + half]], depth: PAILEO_CHANNEL_DEPTH_MM })) };
}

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
    if (near(thickness, 36)) return { layers: thickened(false), source: COMPOSED, pending: [STRIP_PENDING] };
    if (near(thickness, 18)) return { layers: resized(thickened(true), finished), source: COMPOSED, pending: [STRIP_PENDING] };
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
  const [length, width, thickness] = dimensions, shape = { version: PIECE_SHAPE_VERSION, cuts: [], windows: [], grooves: [], layers: null, infill: null, trim: null, pivot: null, front: described.placement?.front?.side || 'A', facts: [], pending: [] };
  const handle = identity.handle, placed = described.placement?.handleFace, section = handle && !handle.none && handle.section ? SECTIONS[handle.section]?.(thickness) : null;
  if (section && thickness >= 12) {
    // A cava abre na frente; o chanfro do Maranello, atrás.
    const behind = section.kind === 'chanfro', side = behind ? (shape.front === 'A' ? 'B' : 'A') : shape.front;
    const along = placed?.face ? placed.face[0] === 'X' ? width : length : null, run = along && handle.length ? Math.min(handle.length, along) : along;
    // Meia cava: da borda por onde a porta abre até a metade.
    const opening = handle.half && placed ? described.placement.openingFace?.face : null, start = opening && opening[0] !== placed.face[0] ? opening[1] : null;
    const span = !along ? null : handle.half ? (start === '-' ? [0, along / 2] : [along / 2, along]) : [(along - run) / 2, (along + run) / 2];
    if (span && run) shape.cuts.push({ id: `forma-${section.kind}`, kind: section.kind, face: placed.face, side, polygon: section.polygon, span, ...(handle.half ? { round: HALF_CAVA_END_RADIUS_MM } : {}), width: section.width, color: handle.color });
    if (handle.half) {
      if (along) shape.facts.push(['Meia cava', `${mm(along / 2)} mm de ${mm(along)} mm, da abertura até o meio, com o fim arredondado · foto da porta pronta`]);
      if (along && !start) shape.pending.push(identity.product === 'porta-giro' ? 'lado em que a meia cava começa (precisa das dobradiças do desenho)' : 'lado em que a meia cava começa (o PCP tem a peça direita e a esquerda)');
    }
    shape.facts.push([section.kind === 'cava' ? 'Corte da cava' : 'Corte do puxador', `${section.label}${behind ? ', atrás da porta' : ''} · medido no ${VIDEO}, ±2 mm`]);
    if (handle.length && run && run < along) shape.pending.push(`se a cava é inteira ou só de ${mm(handle.length)} mm, a altura em que começa e se vai nas duas laterais (precisa de foto)`);
    if (!placed) shape.pending.push('borda do puxador (precisa do desenho)');
    else if (!behind && described.placement?.front?.proof === 'estimado') shape.pending.push('face do corte (cava na frente, como no vídeo)');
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
  if (identity.product === 'mao-amiga') {
    // Corte de 45° em toda a espessura, ao longo do lado comprido: sai cru da máquina, sem fita.
    const face = width >= length ? 'X+' : 'Y+', along = Math.max(length, width);
    shape.cuts.push({ id: 'forma-trava', kind: 'trava', face, side: 'A', polygon: [[-1, -1], [thickness + 1, -1], [-1, thickness + 1]], span: [0, along], width: thickness, color: null, raw: true });
    shape.facts.push(['Trava', `corte de 45° na espessura toda, em um lado de ${mm(along)} mm: a peça da parede e a do móvel encaixam uma na outra`]);
  }
  if (identity.product === 'ripado' || identity.product === 'paileo-edit') {
    const channels = paileoChannels(dimensions);
    if (channels) {
      const strips = `${channels.count} réguas em pé, ${PAILEO_STRIP_MM} mm de frente × ${PAILEO_STRIP_HEIGHT_MM} mm de altura`;
      shape.grooves = channels.grooves;
      shape.layers = [layer(`Chapa de ${mm(thickness)} mm com ${channels.count} canais`, thickness, 0, { self: true }), layer(strips, PAILEO_STRIP_HEIGHT_MM, thickness - channels.depth, { strips: channels.centers, strip: PAILEO_STRIP_MM, always: true })];
      shape.facts.push(['Canais', `${channels.count} canais de ${PAILEO_STRIP_MM} × ${channels.depth} mm no comprimento, um a cada ${PAILEO_PITCH_MM} mm, com uma régua em pé dentro de cada um · ${COMPOSED}`]);
      if (!channels.exact) shape.pending.push('posição do primeiro canal');
    }
  }
  if (identity.product === 'regua-paileo') shape.facts.push(['Encaixe', 'entra em um dos canais do painel Paileo: são 10 réguas por chapa de 450 mm']);
  if (identity.curved && identity.banded !== false) shape.facts.push(['Curva', `${identity.radii?.length ? `raio de cerca de ${identity.radii.join(' e ')} mm no desenho · ` : ''}leva fita na curva também · peça especial: passa pela marcenaria para fitar`]);
  const composed = layersFor(identity, dimensions, identity.text || '');
  if (composed) {
    shape.layers = composed.layers; shape.pending.push(...(composed.pending || []));
    const tops = Math.max(...shape.layers.map(item => item.z0 + item.thickness));
    shape.facts.push(['Montagem', `${shape.layers.map(item => item.label.toLowerCase()).join(' + ')} = ${mm(tops)} mm · ${composed.source}`]);
  }
  if (identity.finished) shape.trim = identity.finished.trim;
  if ((identity.product === 'porta-pivotante' || identity.product === 'chapa-pivotante') && width > 3 * PIVOT_INSET_MM) {
    // Medido da porta pronta: na chapa ainda por prensar soma a sobra de corte.
    shape.pivot = { inset: PIVOT_INSET_MM + (shape.trim?.[1] || 0), faces: ['Y-', 'Y+'] };
    shape.facts.push(['Pivô', `a ${PIVOT_INSET_MM} mm da lateral, em cima e embaixo; o lado depende de como a porta abre`]); shape.pending.push('lado em que esta porta abre, para saber o lado do pivô (não vem no PCP)');
  }
  return shape.cuts.length || shape.windows.length || shape.layers || shape.trim || shape.facts.length ? shape : null;
}

/** Só o que muda a malha: entra na chave do cache do 3D. */
export const shapeMeshKey = shape => shape ? { cuts: shape.cuts.map(({ color, ...cut }) => cut), windows: shape.windows, grooves: shape.grooves } : null;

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
