/**
 * Biblioteca da marcenaria: ensina o gerador 3D a ler a descrição da peça
 * ("PAINEL PTA PEGBOARD S/ DOBR C/ FUR ESPECIAL…") e a transformar as marcas de furo do
 * desenho do PCP em furos com diâmetro, profundidade e passante/cego.
 *
 * Os valores vêm de padrões de mercado e ficam identificados como "biblioteca", nunca como
 * conferidos: o 3D escava a peça com eles só na tela; nada é gravado na revisão técnica.
 * O último modelo ("Furação do desenho") segue o próprio desenho: toda marca que nenhum
 * modelo nomeado explica vira furo, canal ou recorte na posição e no tamanho desenhados, com
 * a profundidade de referência marcada como "confira". Só traços soltos (sem par) ficam pendentes.
 */
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';
import { normalizeTechnicalDocument, RENDER_OPERATION_LIMIT, technicalFaceFrame } from './pieceTechnicalModel.mjs';
import { normalizeDescription } from './pieceDescriptionText.mjs';
import { identifyFromPiece, placeIdentity } from './pieceIdentity.mjs';

export { normalizeDescription };

export const WOODWORKING_LIBRARY_VERSION = 'marcenaria-3';
export const WOODWORKING_SOURCE_KIND = 'woodworking_library';
const MAX_OPERATIONS = RENDER_OPERATION_LIMIT;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const tenth = n => Math.round(n * 10) / 10;
const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
const mmText = n => String(tenth(n)).replace('.', ',');

/** Abreviações do Promob/PCP → termo da biblioteca. */
export const WOODWORKING_TERMS = {
  FURO: ['FUR', 'FURA', 'FURO', 'FUROS', 'FURADO', 'FURADA', 'FURADOS', 'FURADAS'],
  FURACAO: ['FURACAO', 'FURACOES', 'FURAC'],
  DOBRADICA: ['DOBR', 'DOBRAD', 'DOBRADICA', 'DOBRADICAS'],
  PUXADOR: ['PUX', 'PUXAD', 'PUXADOR', 'PUXADORES'],
  PORTA: ['PTA', 'PTAS', 'PORTA', 'PORTAS'],
  PEGBOARD: ['PEGBOARD', 'PERFURADO', 'PERFURADA', 'PERFURADOS', 'PERFURADAS'],
  PASSANTE: ['PASSANTE', 'PASSANTES', 'VAZADO', 'VAZADA', 'VAZADOS', 'VAZADAS', 'TRANSPASSANTE', 'ATRAVESSADO', 'ATRAVESSADA'],
  CEGO: ['CEGO', 'CEGOS', 'CEGA', 'CEGAS'],
  MINIFIX: ['MINIFIX', 'TAMBOR', 'TAMBORES'],
  CAVILHA: ['CAVILHA', 'CAVILHAS', 'CAV'],
  PASSAFIO: ['PASSAFIO'],
  SISTEMA32: ['SISTEMA32', 'REGULAGEM', 'REGULAVEL'],
  ESPECIAL: ['ESPECIAL', 'ESP'],
};
const TERM_NAMES = { FURO: 'furo', FURACAO: 'furação', DOBRADICA: 'dobradiça', PUXADOR: 'puxador', PORTA: 'porta', PEGBOARD: 'pegboard',
  PASSANTE: 'passante', CEGO: 'cego', MINIFIX: 'minifix', CAVILHA: 'cavilha', PASSAFIO: 'passa-fio', SISTEMA32: 'sistema 32', ESPECIAL: 'furação especial' };
const LOOKUP = new Map(Object.entries(WOODWORKING_TERMS).flatMap(([term, words]) => words.map(word => [word, term])));
const LINKS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'PARA', 'P']);
const GENERIC = new Set(['FURO', 'FURACAO']);

/** Termos citados e negados ("SEM FURO DE DOBRADIÇA" nega só a dobradiça; "SEM FURO" nega toda a furação). */
export function readDescription(text) {
  // "PORTA CEGA" é porta fixa, não furo cego.
  const normalized = normalizeDescription(text), tokens = normalized ? normalized.replace(/\b(PORTAS?|PTAS?) CEGAS?\b/g, '$1').split(' ') : [];
  const terms = new Set(), negated = new Set(), skip = new Set();
  for (let i = 0; i < tokens.length; i++) {
    if (skip.has(i)) continue;
    if (tokens[i] === 'SEM') {
      const ahead = [];
      for (let j = i + 1; j < tokens.length && ahead.length < 2; j++) {
        if (LINKS.has(tokens[j])) continue;
        const term = LOOKUP.get(tokens[j]);
        if (!term) break;
        ahead.push([term, j]);
      }
      const [first, second] = ahead, target = first && GENERIC.has(first[0]) && second && !GENERIC.has(second[0]) ? second : first;
      if (target) { negated.add(target[0]); for (const [, j] of ahead.slice(0, ahead.indexOf(target) + 1)) skip.add(j); }
      continue;
    }
    const term = LOOKUP.get(tokens[i]);
    if (term) terms.add(term);
  }
  for (const term of negated) terms.delete(term);
  const number = '(\\d+(?:\\.\\d+)?)';
  const found = [new RegExp(`\\b(?:DIAMETRO|DIAM)\\s*(?:DE\\s*)?${number}`), new RegExp(`\\b(?:FUROS?|FUR|FURACAO)\\s*(?:DE\\s*)?${number}\\s*MM\\b`), new RegExp(`\\b(?:FUROS?|FUR)\\s*${number}\\b`)]
    .map(pattern => Number(normalized.match(pattern)?.[1])).find(n => n >= 1.5 && n <= 120);
  const depth = Number(normalized.match(new RegExp(`\\bPROF(?:UNDIDADE|UND)?\\s*(?:DE\\s*)?${number}`))?.[1]);
  const through = terms.has('PASSANTE') && !terms.has('CEGO') ? true : terms.has('CEGO') && !terms.has('PASSANTE') ? false : null;
  return { normalized, terms, negated, diameter: found ?? null, depth: depth > 0 && depth <= 100 ? depth : null, through };
}

/** Só o nome e a descrição da própria peça: o nome do módulo ("ARMÁRIO 2 PORTAS") não descreve a furação dela. */
export function pieceDescriptionText(piece) {
  return [...new Set([piece?.piece_name, piece?.description].map(value => String(value ?? '').trim()).filter(Boolean))].join(' · ');
}

const pathOk = (path, count) => Array.isArray(path) && path.length >= count && path.every(p => Array.isArray(p) && p.length === 2 && p.every(finite));
const polygonArea = path => Math.abs(path.reduce((sum, p, i) => sum + p[0] * path[(i + 1) % path.length][1] - p[1] * path[(i + 1) % path.length][0], 0)) / 2;
const isFaceHole = c => c.kind === 'dot' || c.kind === 'ring';

/**
 * Marcas do desenho que a biblioteca sabe ler: ponto (símbolo), círculo (em escala), meia-lua
 * de topo, par de linhas paralelas (canal) e contorno fechado interno (recorte ou rebaixo).
 * Tamanhos em mm vêm da escala do próprio desenho (mm por pixel de cada eixo da imagem).
 */
function holeCandidates(piece, dims) {
  const reconstruction = piece?.drawing_reconstruction || piece?.drawing_holes;
  const marks = reconstruction?.annotations || reconstruction?.holes || [];
  const scale = reconstruction?.calibration?.mm_per_pixel, scaled = Array.isArray(scale) && scale.length === 2 && scale.every(finite);
  const stroke = finite(reconstruction?.stroke_pixels) ? reconstruction.stroke_pixels : 0;
  return marks.filter(mark => mark?.id).flatMap(mark => {
    const region = mark.source?.pixel_region, measured = region && scaled ? (region.width * scale[0] + region.height * scale[1]) / 2 : null;
    if (mark.type === 'hole' && finite(mark.x) && finite(mark.y)) {
      const edge = Boolean(mark.edge_mark) || ['X-', 'X+', 'Y-', 'Y+'].includes(mark.face);
      const kind = edge ? 'edge' : mark.source?.kind === 'raster_circle' ? 'ring' : 'dot';
      const drawn = kind === 'dot' && finite(mark.drawn?.diameter) ? mark.drawn : null;
      return [{ mark, kind, face: edge ? mark.face : 'A', x: mark.x, y: mark.y, size: kind === 'ring' ? measured : drawn?.diameter ?? null, tolerance: drawn?.tolerance ?? null,
        edgeMark: edge && scaled && finite(mark.edge_mark?.reach_mm) ? { extent: mark.edge_mark.extent_mm - stroke * Math.max(...scale), reach: mark.edge_mark.reach_mm, pixel: Math.max(...scale) } : null,
        edgeDistance: edge ? null : Math.min(mark.x, dims[0] - mark.x, mark.y, dims[1] - mark.y) }];
    }
    // Canal: as duas linhas são as bordas dele; a largura é a distância entre os eixos das linhas.
    if (mark.type === 'slot' && mark.source?.kind === 'raster_parallel_lines' && pathOk(mark.path, 2) && region && scaled) {
      const across = region.width >= region.height ? (region.height - stroke) * scale[1] : (region.width - stroke) * scale[0];
      return across > 0 ? [{ mark, kind: 'slot', face: 'A', path: mark.path.slice(0, 2), width: across, stroke: stroke * Math.max(...scale) }] : [];
    }
    if (mark.type === 'pocket' && mark.source?.kind === 'raster_internal_profile' && pathOk(mark.path, 3)) {
      return [{ mark, kind: 'pocket', face: 'A', path: mark.path, stroke: scaled ? stroke * Math.max(...scale) : 0 }];
    }
    return [];
  });
}

/** Brocas de marcenaria: o tamanho desenhado vai para a broca mais próxima (até 12% de diferença). */
const DRILLS = [3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 100];
function drillDiameter(size) {
  if (!(size > 0)) return null;
  const nearest = DRILLS.reduce((best, d) => Math.abs(d - size) < Math.abs(best - size) ? d : best);
  return Math.abs(nearest - size) <= Math.max(1, size * 0.12) ? nearest : Math.round(size);
}

/**
 * Broca de um ponto cheio, medida tirando a caneta do desenho. Só vale quando uma única broca de
 * furação cabe na margem do pixel: em peça comprida Ø5 e Ø8 viram o mesmo ponto e a resposta é null.
 */
const DOT_DRILLS = [3, 5, 8, 10, 12, 15, 20, 25, 35];
function dotDiameter(size, tolerance) {
  if (!(size > 0) || !(tolerance > 0)) return null;
  const fits = DOT_DRILLS.filter(d => Math.abs(d - size) <= Math.max(.6, tolerance));
  return fits.length === 1 ? fits[0] : null;
}

/** Canal até a borda passa 1 mm para fora da face (sobrecurso), como a serra ou a fresa sai da peça. */
function slotThrough(path, [length, width], tolerance) {
  const snap = (value, size) => value <= tolerance ? -1 : value >= size - tolerance ? size + 1 : value;
  const horizontal = Math.abs(path[1][0] - path[0][0]) >= Math.abs(path[1][1] - path[0][1]);
  const out = path.map(([x, y]) => horizontal ? [tenth(snap(x, length)), tenth(y)] : [tenth(x), tenth(snap(y, width))]);
  const overrun = out.some(([x, y]) => x < 0 || y < 0 || x > length || y > width);
  return { path: out, overrun };
}

/** Profundidade cega que deixa pelo menos 3 mm de fundo na chapa. */
function blindDepth(wanted, thickness) {
  if (wanted <= thickness - 3) return wanted;
  return thickness - 3 >= 3 ? thickness - 3 : null;
}

/** Passo de projeto: múltiplo de 5 mm ou de 32 mm quando está a até 2% do medido; senão, 0,5 mm. */
function roundPitch(measured) {
  const nearest = [Math.round(measured / 5) * 5, Math.round(measured / 32) * 32].filter(v => v > 0)
    .sort((a, b) => Math.abs(a - measured) - Math.abs(b - measured))[0];
  return nearest && Math.abs(nearest - measured) <= Math.max(1, measured * 0.02) ? nearest : Math.round(measured * 2) / 2;
}

/**
 * Regulariza um eixo de uma grade de furos: junta as coordenadas da mesma coluna (ou linha),
 * confere se as colunas seguem um passo regular e devolve as posições no passo de projeto.
 * Uma grade quase centralizada na peça fica centralizada, como se projeta.
 */
export function regularAxis(values, size, { step: fixedStep = null, tolerance = 8 } = {}) {
  const clusters = [];
  for (const [value, index] of values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0])) {
    const last = clusters.at(-1);
    if (last && value - last.max <= tolerance) { last.members.push(index); last.sum += value; last.max = value; }
    else clusters.push({ members: [index], sum: value, max: value });
  }
  const centers = clusters.map(cluster => cluster.sum / cluster.members.length), out = new Array(values.length);
  const assign = positions => clusters.forEach((cluster, k) => cluster.members.forEach(i => { out[i] = tenth(positions[k]); }));
  const plain = () => { assign(centers); return { values: out, step: null, centered: false, count: centers.length }; };
  if (centers.length < 2) return plain();
  const gaps = centers.slice(1).map((c, k) => c - centers[k]), pitch = fixedStep || median(gaps), steps = gaps.map(gap => Math.round(gap / pitch));
  if (!(pitch > tolerance) || !steps.every((n, k) => n >= 1 && Math.abs(gaps[k] - n * pitch) <= Math.max(2, pitch * 0.15))) return plain();
  const index = [0];
  for (const n of steps) index.push(index.at(-1) + n);
  const mi = mean(index), mc = mean(centers);
  const slope = index.reduce((sum, i, k) => sum + (i - mi) * (centers[k] - mc), 0) / index.reduce((sum, i) => sum + (i - mi) ** 2, 0);
  const step = fixedStep || roundPitch(slope);
  let start = mc - step * mi;
  const centeredStart = finite(size) ? (size - step * index.at(-1)) / 2 : NaN, centered = Math.abs(start - centeredStart) <= Math.max(2, step * 0.2);
  if (centered) start = centeredStart;
  const positions = index.map(i => start + i * step);
  if (positions.some((p, k) => Math.abs(p - centers[k]) > Math.max(3, step * 0.25))) return plain();
  assign(positions);
  return { values: out, step, centered, count: centers.length };
}

/** Pontos alinhados (mesma coluna ou linha) com passo múltiplo de 32 mm. */
function lines32(candidates, minimum) {
  const groups = [];
  for (const axis of [0, 1]) {
    const coordinate = c => axis === 0 ? c.x : c.y, along = c => axis === 0 ? c.y : c.x;
    const sorted = [...candidates].sort((a, b) => coordinate(a) - coordinate(b));
    let group = [];
    const close = () => {
      if (group.length >= minimum) {
        const ordered = [...group].sort((a, b) => along(a) - along(b)), gaps = ordered.slice(1).map((c, k) => along(c) - along(ordered[k]));
        if (gaps.every(gap => Math.round(gap / 32) >= 1 && Math.round(gap / 32) <= 4 && Math.abs(gap - 32 * Math.round(gap / 32)) <= 4)) groups.push({ axis, members: ordered });
      }
      group = [];
    };
    for (const c of sorted) { if (group.length && coordinate(c) - coordinate(group.at(-1)) > 6) close(); group.push(c); }
    close();
    if (groups.length) break;
  }
  return groups;
}

const WITH = (reading, term) => reading.terms.has(term);
/**
 * Caneco em desenho de porta alta: a caneta fecha o miolo e o círculo de Ø35 vira um ponto cheio.
 * Vale quando o diâmetro sem a caneta dá Ø35 na margem do pixel e o centro está na distância de caneco.
 */
const filledCup = c => c.kind === 'dot' && c.size > 20 && Math.abs(c.size - 35) <= Math.max(3, (c.tolerance || 0) * 1.5)
  && c.edgeDistance >= 15 - (c.tolerance || 0) && c.edgeDistance <= 30 + (c.tolerance || 0);
/**
 * Círculo de caneco: Ø25 a Ø45 desenhado em escala, até 60 mm da borda. Em desenho pequeno o símbolo
 * encolhe (o miolo do caneco sai com uns Ø20): na distância de caneco da borda (15 a 30 mm) ele vale.
 */
const hingeCup = c => filledCup(c) || c.kind === 'ring' && c.size <= 45 && ((c.size >= 25 && c.edgeDistance <= 60) || (c.size >= 18 && c.edgeDistance >= 15 && c.edgeDistance <= 30));
/**
 * Caneco em porta acima de uns 2.000 mm: a caneta emenda o círculo na linha da borda e ele aparece só
 * como marca na borda. Entra uns 39 mm na peça (centro a 21,5 + raio 17,5); a cavilha de topo entra uns 12.
 * Só vale na borda em que a peça leva dobradiça. Devolve a distância do centro até a borda.
 */
const CUP_CENTRE_MM = 21.5;
function edgeCupCentre(c, hinges) {
  if (c.kind !== 'edge' || !c.edgeMark || !hinges?.drilled || c.face[0] !== (hinges.along === 'F' ? 'Y' : 'X')) return null;
  const { extent, reach, pixel } = c.edgeMark, centre = reach - 17.5;
  if (Math.abs(extent - 35) > 4 + pixel * 2 || centre < 15 - pixel || centre > 30 + pixel) return null;
  return Math.abs(centre - CUP_CENTRE_MM) <= Math.max(2, pixel) ? CUP_CENTRE_MM : centre;
}
/**
 * Partes do próprio símbolo da dobradiça: as orelhas (círculos pequenos ao lado do caneco, mais perto da
 * borda) e o encosto do símbolo na fita, que o leitor vê como meia-lua de topo na mesma posição.
 */
function hingeSymbolParts(cup, free, dims) {
  const edges = [['Y-', cup.y, cup.x], ['Y+', dims[1] - cup.y, cup.x], ['X-', cup.x, cup.y], ['X+', dims[0] - cup.x, cup.y]].sort((a, b) => a[1] - b[1]);
  const [face, , along] = edges[0];
  return free.filter(c => c !== cup && (
    (c.kind === 'edge' && c.face === face && Math.abs(c.x - along) <= 25)
    || (c.kind === 'ring' && c.size <= 16 && Math.hypot(c.x - cup.x, c.y - cup.y) <= 40 && c.edgeDistance <= cup.edgeDistance + 3)));
}

/**
 * Modelos da biblioteca, na ordem em que reivindicam as marcas. Cada um diz quando se aplica,
 * que marcas explica e com que valores (os valores padrão aparecem como "confira").
 */
export const WOODWORKING_MODELS = [
  {
    id: 'dobradica', label: 'Dobradiça de caneco',
    reference: 'Caneco Ø35 mm, cego, cerca de 12 mm de profundidade (catálogos de dobradiças de caneco). As orelhas e o encosto do símbolo na fita fazem parte do desenho do caneco.',
    pick({ reading, dims, free, identity }) {
      // "S/ DOB C/ FURA" vem sem a ferragem, mas com a furação; basculante também leva caneco.
      const drilledWithout = reading.negated.has('DOBRADICA') && identity?.hinges?.drilled && !identity.hinges.hardware;
      if ((reading.negated.has('DOBRADICA') && !drilledWithout) || !(WITH(reading, 'DOBRADICA') || WITH(reading, 'PORTA') || identity?.hinges?.drilled)) return [];
      const depth = blindDepth(12, dims[2]);
      if (!depth) return [];
      const sure = free.filter(hingeCup), asked = identity?.hinges?.drilled ? identity.hinges.count : 0;
      // Dobradiças ficam em linha: o miolo encolhido de um caneco vale quando está na linha dos que já
      // foram reconhecidos e o total fecha com a quantidade pedida na descrição.
      if (sure.length && sure.length < asked) {
        const across = identity.hinges.along === 'F' ? 'y' : 'x', line = sure[0][across];
        const inLine = free.filter(c => c.kind !== 'edge' && !sure.includes(c) && Math.abs(c[across] - line) <= 3 && sure[0].kind === c.kind);
        if (sure.length + inLine.length === asked) sure.push(...inLine);
      }
      const circles = sure
        .map(c => ({ candidate: c, diameter: 35, depth, through: false, defaults: ['Ø35', `profundidade ${mmText(depth)}`], absorbs: hingeSymbolParts(c, free, dims) }));
      const absorbed = new Set(circles.flatMap(item => [item.candidate, ...item.absorbs]));
      const merged = free.filter(c => !absorbed.has(c)).flatMap(c => {
        const centre = edgeCupCentre(c, identity?.hinges);
        if (centre === null) return [];
        const across = c.face[1] === '-' ? centre : (c.face[0] === 'Y' ? dims[1] : dims[0]) - centre;
        return [{ candidate: c, face: 'A', x: c.face[0] === 'Y' ? c.x : across, y: c.face[0] === 'Y' ? across : c.x, diameter: 35, depth, through: false,
          defaults: ['Ø35', `profundidade ${mmText(depth)}`, `centro a ${mmText(centre)} da borda`] }];
      });
      // O miolo branco do mesmo caneco às vezes aparece também como círculo solto: é uma dobradiça só.
      for (const item of merged) item.absorbs = free.filter(c => c !== item.candidate && c.kind !== 'edge' && !absorbed.has(c) && Math.hypot(c.x - item.x, c.y - item.y) <= 17.5);
      return [...circles, ...merged];
    },
  },
  {
    id: 'puxador', label: 'Puxador',
    reference: 'Furação de puxador em múltiplos de 32 mm, furo passante Ø5 mm para o parafuso M4.',
    pick({ reading, free }) {
      if (!WITH(reading, 'PUXADOR')) return [];
      const dots = free.filter(c => c.kind === 'dot'), pairs = [];
      for (let i = 0; i < dots.length; i++) for (let j = i + 1; j < dots.length; j++) {
        const dx = dots[j].x - dots[i].x, dy = dots[j].y - dots[i].y, distance = Math.hypot(dx, dy), k = Math.round(distance / 32);
        if (k >= 2 && k <= 16 && Math.abs(distance - 32 * k) <= Math.max(4, distance * 0.05)) pairs.push({ a: dots[i], b: dots[j], k, error: Math.abs(distance - 32 * k) });
      }
      const used = new Set(), picked = [];
      for (const pair of pairs.sort((p, q) => p.error - q.error)) {
        if (used.has(pair.a) || used.has(pair.b)) continue;
        used.add(pair.a); used.add(pair.b);
        const mx = (pair.a.x + pair.b.x) / 2, my = (pair.a.y + pair.b.y) / 2, half = 16 * pair.k;
        const horizontal = Math.abs(pair.b.y - pair.a.y) <= Math.abs(pair.b.x - pair.a.x);
        const [first, second] = [pair.a, pair.b].sort((p, q) => horizontal ? p.x - q.x : p.y - q.y);
        const place = (c, sign) => horizontal ? { x: mx + sign * half, y: my } : { x: mx, y: my + sign * half };
        picked.push({ candidate: first, ...place(first, -1), diameter: 5, through: true, defaults: ['Ø5'] }, { candidate: second, ...place(second, 1), diameter: 5, through: true, defaults: ['Ø5'] });
      }
      return picked;
    },
  },
  {
    id: 'pegboard', label: 'Pegboard',
    reference: 'Painel perfurado: furos passantes em grade; Ø8 mm para pinos de madeira de 8 mm (confira o pino usado).',
    pick({ reading, dims, free }) {
      if (!WITH(reading, 'PEGBOARD')) return [];
      const holes = free.filter(isFaceHole);
      if (!holes.length) return [];
      const xs = regularAxis(holes.map(c => c.x), dims[0]), ys = regularAxis(holes.map(c => c.y), dims[1]);
      const diameter = reading.diameter ?? 8, defaults = reading.diameter ? [] : ['Ø8'];
      return Object.assign(holes.map((c, i) => ({ candidate: c, x: xs.values[i], y: ys.values[i], diameter, through: true, defaults })), { grid: { x: xs, y: ys } });
    },
  },
  {
    id: 'minifix', label: 'Minifix',
    reference: 'Minifix: tambor Ø15 mm cego na face (12,5 mm) e furo Ø8 mm no topo para o tirante.',
    pick({ reading, dims, free }) {
      if (!WITH(reading, 'MINIFIX')) return [];
      const depth = blindDepth(12.5, dims[2]);
      return [...(depth ? free.filter(c => c.kind === 'ring').map(c => ({ candidate: c, diameter: 15, depth, through: false, defaults: ['Ø15', `profundidade ${mmText(depth)}`] })) : []),
        ...free.filter(c => c.kind === 'edge').map(c => ({ candidate: c, diameter: 8, depth: 34, through: false, defaults: ['Ø8', 'profundidade 34'] }))];
    },
  },
  {
    id: 'passafio', label: 'Passa-fio',
    reference: 'Passa-fio: furo passante do tamanho do acessório (Ø35, 50, 60 ou 80 mm).',
    pick({ reading, free }) {
      if (!WITH(reading, 'PASSAFIO')) return [];
      return free.filter(c => c.kind === 'ring').map(c => {
        const measured = finite(c.size) ? [35, 50, 60, 80].reduce((best, d) => Math.abs(d - c.size) < Math.abs(best - c.size) ? d : best) : null;
        const diameter = reading.diameter ?? measured ?? 60;
        return { candidate: c, diameter, through: true, defaults: reading.diameter ? [] : [`Ø${diameter}${measured ? ' (pelo círculo do desenho)' : ''}`] };
      });
    },
  },
  {
    id: 'cavilha', label: 'Cavilha',
    reference: 'Cavilha Ø8 mm: furo cego de 12 mm na face e de 20 mm no topo.',
    pick({ reading, dims, free }) {
      if (!WITH(reading, 'CAVILHA')) return [];
      const depth = blindDepth(12, dims[2]);
      return free.flatMap(c => c.kind === 'edge' ? [{ candidate: c, diameter: 8, depth: 20, through: false, defaults: ['Ø8', 'profundidade 20'] }]
        : c.kind === 'dot' && depth ? [{ candidate: c, diameter: 8, depth, through: false, defaults: ['Ø8', `profundidade ${mmText(depth)}`] }] : []);
    },
  },
  {
    id: 'sistema32', label: 'Sistema 32 (pino de prateleira)',
    reference: 'Sistema 32: furos Ø5 mm cegos a cada 32 mm para pinos de prateleira.',
    pick({ reading, dims, free }) {
      const depth = blindDepth(12, dims[2]);
      if (!depth || reading.through === true) return [];
      return lines32(free.filter(c => c.kind === 'dot'), WITH(reading, 'SISTEMA32') ? 2 : 4).flatMap(({ axis, members }) => {
        const along = regularAxis(members.map(c => axis === 0 ? c.y : c.x), null, { step: 32 }), across = tenth(mean(members.map(c => axis === 0 ? c.x : c.y)));
        return members.map((c, i) => ({ candidate: c, x: axis === 0 ? across : along.values[i], y: axis === 0 ? along.values[i] : across, diameter: 5, depth, through: false, defaults: ['Ø5', `profundidade ${mmText(depth)}`] }));
      });
    },
  },
  {
    id: 'descricao', label: 'Furo descrito',
    reference: 'A descrição diz se o furo é passante ou cego; sem diâmetro na descrição, usa Ø5 mm.',
    pick({ reading, dims, free }) {
      if (reading.through === null) return [];
      const diameter = reading.diameter ?? 5, depth = reading.through ? null : blindDepth(reading.depth ?? 12, dims[2]);
      if (!reading.through && !depth) return [];
      const defaults = [...(reading.diameter ? [] : ['Ø5']), ...(reading.through || reading.depth ? [] : [`profundidade ${mmText(depth)}`])];
      return free.filter(isFaceHole).map(c => ({ candidate: c, diameter, depth, through: reading.through, defaults }));
    },
  },
  {
    id: 'desenho', label: 'Furação do desenho',
    reference: 'Sem modelo na descrição, a peça segue o desenho: furo, canal e recorte na posição e no tamanho desenhados. '
      + 'Círculo vale como desenhado (em escala); no ponto cheio, o diâmetro é o tamanho do ponto menos a caneta (Ø8 quando a escala não separa as brocas). Furo cego de 12 mm, passante em chapa até 10 mm ou a partir de Ø40; '
      + 'furo de topo Ø8 × 20 mm; canal de 8 mm de profundidade; contorno fechado é recorte passante (fino e comprido, rebaixo de 8 mm).',
    pick({ reading, dims, free }) {
      const blind = blindDepth(reading.depth ?? 12, dims[2]), groove = blindDepth(8, dims[2]);
      return free.flatMap(c => {
        if (c.kind === 'edge') return [{ candidate: c, diameter: 8, depth: 20, through: false, defaults: ['Ø8', 'profundidade 20'] }];
        // "Sem dobradiça" vale mais que o desenho: o círculo de caneco fica pendente para conferência.
        if (c.kind === 'ring' && reading.negated.has('DOBRADICA') && hingeCup(c)) return [];
        if (isFaceHole(c)) {
          const drawn = c.kind === 'ring' ? drillDiameter(c.size) : dotDiameter(c.size, c.tolerance), diameter = reading.diameter ?? drawn ?? 8;
          const through = dims[2] <= 10 || diameter >= 40 || !blind;
          const defaults = [...(reading.diameter ? [] : [drawn ? `Ø${mmText(diameter)} pelo ${c.kind === 'ring' ? 'círculo' : 'ponto'} do desenho` : 'Ø8 (o ponto do desenho é símbolo)']), through ? 'passante' : `profundidade ${mmText(blind)}`];
          return [{ candidate: c, diameter, depth: through ? null : blind, through, defaults }];
        }
        if (c.kind === 'slot' && groove) {
          const { path, overrun } = slotThrough(c.path, dims, c.stroke + 2);
          return [{ candidate: c, path, width: tenth(c.width), depth: groove, through: false, end_style: overrun ? 'square' : 'round', overrun,
            defaults: [`profundidade ${mmText(groove)}`, ...(c.mark.assumed_width_mm ? [`largura ${mmText(c.mark.assumed_width_mm)} (o canal encosta na borda do desenho)`] : []), ...(overrun ? [] : ['ponta redonda'])] }];
        }
        if (c.kind === 'pocket') {
          // Seta, letra ou desenho irregular não é recorte: só contorno quase retangular ou redondo.
          const xs = c.path.map(p => p[0]), ys = c.path.map(p => p[1]), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
          if (!(w > 0 && h > 0) || polygonArea(c.path) / (w * h) < 0.75) return [];
          // O branco de dentro termina na linha; o corte passa no eixo dela (meio traço para fora).
          // Encostado na borda (pivô, rasgo que sai na lateral), o meio traço passava da face e o 3D recusava.
          const half = c.stroke / 2, rectangle = polygonArea(c.path) / (w * h) >= 0.97;
          const inside = p => [tenth(Math.min(Math.max(p[0], 0), dims[0])), tenth(Math.min(Math.max(p[1], 0), dims[1]))];
          const path = (rectangle ? [[Math.min(...xs) - half, Math.min(...ys) - half], [Math.max(...xs) + half, Math.min(...ys) - half], [Math.max(...xs) + half, Math.max(...ys) + half], [Math.min(...xs) - half, Math.max(...ys) + half]] : c.path).map(inside);
          if (!(polygonArea(path) > 0)) return [];
          const thin = Math.max(w, h) > Math.min(w, h) * 6;
          if (thin && !groove) return [];
          return [{ candidate: c, path, depth: thin ? groove : null, through: !thin, defaults: [thin ? `rebaixo de ${mmText(groove)} mm` : 'recorte passante'] }];
        }
        return [];
      });
    },
  },
];

/** Furo da biblioteca no formato do documento técnico (todas as chaves "conferidas" pela biblioteca, nunca pelo revisor). */
function libraryOperation(model, item, dims) {
  const { candidate } = item, face = item.face || (candidate.kind === 'edge' ? candidate.face : 'A'), frame = technicalFaceFrame(face, dims);
  const source = { name: 'Biblioteca da marcenaria', kind: WOODWORKING_SOURCE_KIND, version: WOODWORKING_LIBRARY_VERSION, model: model.id, label: model.label,
    annotation_id: candidate.mark.id, defaults: item.defaults || [], reference: model.reference };
  if (candidate.kind === 'slot' || candidate.kind === 'pocket') {
    const depth = item.through ? frame.thickness : item.depth;
    if (!(depth > 0) || (!item.through && depth >= frame.thickness)) return null;
    const common = { id: `biblioteca-${candidate.mark.id}`, face, path: item.path, depth, through: item.through, state: 'validated', source };
    return candidate.kind === 'slot'
      ? { ...common, type: 'slot', width: item.width, end_style: item.end_style, confirmed: { face: true, path: true, width: true, depth: true, through: true, end_style: true, overrun: Boolean(item.overrun) } }
      : { ...common, type: 'pocket', confirmed: { face: true, path: true, depth: true, through: true } };
  }
  if (!frame || !(item.diameter > 0) || item.diameter >= Math.min(frame.width, frame.height)) return null;
  const radius = item.diameter / 2, fit = (value, size) => Math.min(Math.max(value, radius + 0.5), size - radius - 0.5);
  const depth = item.through ? frame.thickness : item.depth;
  if (!(depth > 0) || (!item.through && depth >= frame.thickness)) return null;
  return {
    id: `biblioteca-${candidate.mark.id}`, type: 'hole', face, x: tenth(fit(item.x ?? candidate.x, frame.width)), y: tenth(fit(item.y ?? candidate.y, frame.height)),
    diameter: item.diameter, depth, through: item.through, state: 'validated',
    confirmed: { face: true, position: true, diameter: true, depth: true, through: true }, source,
  };
}

function plural(count, one, many) { return `${count} ${count === 1 ? one : many}`; }

/** Lê a descrição e as marcas do desenho e devolve os furos, canais e recortes que a biblioteca sabe explicar. */
export function readPieceWithLibrary(piece, dimensions = pieceBoxDimensions(piece)) {
  const text = pieceDescriptionText(piece), reading = readDescription(text);
  const result = { version: WOODWORKING_LIBRARY_VERSION, text, normalized: reading.normalized, terms: [...reading.terms], negated: [...reading.negated],
    diameter: reading.diameter, depth: reading.depth, models: [], operations: [], notes: [], pending: 0 };
  if (!Array.isArray(dimensions) || dimensions.length !== 3 || !dimensions.every(n => finite(n) && n > 0)) return result;
  let free = holeCandidates(piece, dimensions);
  const identity = result.identity = identifyFromPiece(piece, dimensions);
  const named = [...reading.terms].filter(term => !GENERIC.has(term)).map(term => TERM_NAMES[term]);
  const denied = [...reading.negated].map(term => `sem ${TERM_NAMES[term]}`);
  if (named.length || denied.length) result.notes.push(`Descrição lida pela biblioteca da marcenaria: ${[...named, ...denied].join(', ')}.`);
  if (reading.negated.has('FURO') || reading.negated.has('FURACAO')) {
    if (free.length) result.notes.push('A descrição diz que a peça não tem furação: as marcas do desenho continuam pendentes de conferência.');
    result.pending = free.length;
    return result;
  }
  for (const model of WOODWORKING_MODELS) {
    if (!free.length || result.operations.length >= MAX_OPERATIONS) break;
    const picked = model.pick({ reading, dims: dimensions, free, identity });
    const operations = [], claimed = new Set();
    for (const item of picked) {
      if (claimed.has(item.candidate) || result.operations.length + operations.length >= MAX_OPERATIONS) continue;
      const operation = libraryOperation(model, item, dimensions);
      if (operation) { operations.push(operation); claimed.add(item.candidate); for (const part of item.absorbs || []) claimed.add(part); }
    }
    if (!operations.length) continue;
    free = free.filter(c => !claimed.has(c));
    result.operations.push(...operations);
    const first = operations[0], through = operations.every(op => op.through), diameters = [...new Set(operations.map(op => op.diameter).filter(finite))].sort((a, b) => a - b);
    result.models.push({ id: model.id, label: model.label, count: operations.length, through, diameters, defaults: [...new Set(operations.flatMap(op => op.source.defaults))],
      reference: model.reference, grid: picked.grid ? { x: picked.grid.x.step, y: picked.grid.y.step, centered: picked.grid.x.centered && picked.grid.y.centered } : null });
    const defaults = result.models.at(-1).defaults, check = defaults.length ? ` Padrão de referência (${defaults.join(', ')}): confira.` : '';
    if (model.id === 'desenho') {
      const holes = operations.filter(op => op.type === 'hole'), edges = holes.filter(op => op.face !== 'A');
      const parts = [holes.length - edges.length && plural(holes.length - edges.length, 'furo na face', 'furos na face'), edges.length && plural(edges.length, 'furo de topo', 'furos de topo'),
        operations.filter(op => op.type === 'slot').length && plural(operations.filter(op => op.type === 'slot').length, 'canal', 'canais'),
        operations.filter(op => op.type === 'pocket').length && plural(operations.filter(op => op.type === 'pocket').length, 'recorte ou rebaixo', 'recortes ou rebaixos')].filter(Boolean);
      result.notes.push(`${model.label}: ${parts.join(', ')} na posição e no tamanho do desenho${diameters.length ? ` (${diameters.map(d => `Ø${mmText(d)}`).join('/')} mm)` : ''}.${check}`);
      continue;
    }
    const kind = through ? (operations.length === 1 ? 'furo passante' : 'furos passantes') : operations.every(op => !op.through) ? (operations.length === 1 ? 'furo cego' : 'furos cegos') : 'furos';
    const grid = picked.grid?.x.step || picked.grid?.y.step ? ` em grade de ${[picked.grid.x.step, picked.grid.y.step].filter(Boolean).map(mmText).join(' × ')} mm${picked.grid.x.centered && picked.grid.y.centered ? ' centralizada' : ''}` : '';
    result.notes.push(`${model.label}: ${operations.length} ${kind} ${diameters.map(d => `Ø${mmText(d)}`).join('/')} mm${first.through ? '' : ` com ${mmText(first.depth)} mm de profundidade`}${grid}.${check}`);
  }
  const cups = result.operations.filter(op => op.source.model === 'dobradica');
  result.placement = placeIdentity(identity, { cups, handleFace: piece?.drawing_reconstruction?.handle_face || null, dimensions });
  if (result.placement?.cups && !result.placement.cups.match) result.notes.push(`O item pede ${identity.hinges.count} dobradiça(s) e o desenho mostra ${cups.length} caneco(s): confira.`);
  result.notes.push(...identity.notes);
  if (reading.negated.has('DOBRADICA') && !cups.length) result.notes.push('Sem dobradiça: nenhum furo de caneco aplicado.');
  if (reading.terms.has('ESPECIAL')) result.notes.push('Furação especial na descrição: confira o desenho com o programa da máquina.');
  result.pending = free.length;
  if (result.operations.length) {
    result.notes.push('Usinagem da biblioteca: a peça é escavada só nesta tela, com posição lida do desenho. Confira na revisão técnica para gravar.');
    if (free.length) result.notes.push(`${plural(free.length, 'marca continua pendente', 'marcas continuam pendentes')}: nenhum modelo da biblioteca explica ${free.length === 1 ? 'ela' : 'elas'}.`);
  }
  return result;
}

const cache = new WeakMap();
const LIBRARY_FRAME_SOURCE = { name: 'Desenho do PCP calibrado pelas medidas da peça (biblioteca da marcenaria)' };

/**
 * Documento técnico só para a tela, com os furos da biblioteca. Só vale para peças sem
 * operações cadastradas: programas da máquina (mesmo pendentes) e referenciais com medidas
 * divergentes têm prioridade. Nunca é gravado.
 */
export function withWoodworkingLibrary(piece, source) {
  if (!piece || typeof piece !== 'object') return source;
  let bucket = cache.get(piece);
  if (!bucket) cache.set(piece, bucket = { objects: new WeakMap(), empty: undefined, done: false });
  const keyed = source && typeof source === 'object';
  if (keyed ? bucket.objects.has(source) : bucket.done) return keyed ? bucket.objects.get(source) : bucket.empty;
  const result = buildLibraryDocument(piece, keyed ? source : undefined);
  if (keyed) bucket.objects.set(source, result); else { bucket.empty = result; bucket.done = true; }
  return result;
}

function buildLibraryDocument(piece, source) {
  const original = source || {}, frame = original.frame || {};
  if ((Array.isArray(original.operations) && original.operations.length) || frame.dimension_conflict === true || (frame.units && frame.units !== 'mm')) return source;
  const dimensions = normalizeTechnicalDocument(piece, original).dimensions;
  if (!dimensions) return source;
  const reading = readPieceWithLibrary(piece, dimensions);
  const library = { version: reading.version, text: reading.text, terms: reading.terms, negated: reading.negated, models: reading.models, notes: reading.notes, pending: reading.pending, identity: reading.identity, placement: reading.placement };
  if (!reading.operations.length) return reading.notes.length ? { ...original, library } : source;
  return { ...original, state: 'validated', validation: { ...original.validation, validated: true },
    frame: { ...frame, confirmed: true, units: 'mm', source: frame.source || LIBRARY_FRAME_SOURCE },
    operations: reading.operations, library };
}

/** Verdadeiro quando o furo veio da biblioteca (e não de um programa conferido). */
export function isLibraryOperation(op) {
  return op?.source?.kind === WOODWORKING_SOURCE_KIND;
}
