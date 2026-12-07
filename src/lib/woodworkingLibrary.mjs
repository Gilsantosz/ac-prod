/**
 * Biblioteca da marcenaria: ensina o gerador 3D a ler a descrição da peça
 * ("PAINEL PTA PEGBOARD S/ DOBR C/ FUR ESPECIAL…") e a transformar as marcas de furo do
 * desenho do PCP em furos com diâmetro, profundidade e passante/cego.
 *
 * Os valores vêm de padrões de mercado e ficam identificados como "biblioteca", nunca como
 * conferidos: o 3D escava a peça com eles só na tela; nada é gravado na revisão técnica.
 * Marcas que nenhum modelo explica continuam pendentes (âmbar), como antes.
 */
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';
import { normalizeTechnicalDocument, RENDER_OPERATION_LIMIT, technicalFaceFrame } from './pieceTechnicalModel.mjs';

export const WOODWORKING_LIBRARY_VERSION = 'marcenaria-1';
export const WOODWORKING_SOURCE_KIND = 'woodworking_library';
const MAX_OPERATIONS = RENDER_OPERATION_LIMIT;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const tenth = n => Math.round(n * 10) / 10;
const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
const mmText = n => String(tenth(n)).replace('.', ',');

/** Abreviações do Promob/PCP → termo da biblioteca. */
export const WOODWORKING_TERMS = {
  FURO: ['FUR', 'FURO', 'FUROS', 'FURADO', 'FURADA', 'FURADOS', 'FURADAS'],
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

/** Texto em maiúsculas, sem acentos, com S/ → SEM, C/ → COM e Ø → DIAMETRO. */
export function normalizeDescription(text) {
  return String(text ?? '').replace(/[Øø⌀]/g, ' DIAMETRO ').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/\b([SCP])\s*\/\s*/g, (_, letter) => ({ S: 'SEM ', C: 'COM ', P: 'PARA ' })[letter])
    .replace(/PEG\s*-?\s*BOARD/g, 'PEGBOARD').replace(/PASSA\s*-?\s*FIOS?/g, 'PASSAFIO').replace(/SIST(?:EMA)?\.?\s*32/g, 'SISTEMA32')
    .replace(/(\d),(\d)/g, '$1.$2').replace(/[^A-Z0-9.]+/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Termos citados e negados ("SEM FURO DE DOBRADIÇA" nega só a dobradiça; "SEM FURO" nega toda a furação). */
export function readDescription(text) {
  const normalized = normalizeDescription(text), tokens = normalized ? normalized.split(' ') : [];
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

/** Marcas de furo do desenho: ponto (símbolo, fora de escala), círculo (em escala) ou meia-lua de topo. */
function holeCandidates(piece, dims) {
  const reconstruction = piece?.drawing_reconstruction || piece?.drawing_holes;
  const marks = reconstruction?.annotations || reconstruction?.holes || [];
  const scale = reconstruction?.calibration?.mm_per_pixel;
  return marks.filter(mark => mark?.type === 'hole' && finite(mark.x) && finite(mark.y) && mark.id).map(mark => {
    const edge = Boolean(mark.edge_mark) || ['X-', 'X+', 'Y-', 'Y+'].includes(mark.face);
    const kind = edge ? 'edge' : mark.source?.kind === 'raster_circle' ? 'ring' : 'dot';
    const region = mark.source?.pixel_region;
    const size = kind === 'ring' && region && Array.isArray(scale) && scale.every(finite) ? (region.width * scale[0] + region.height * scale[1]) / 2 : null;
    return { mark, kind, face: edge ? mark.face : 'A', x: mark.x, y: mark.y, size, edgeDistance: edge ? null : Math.min(mark.x, dims[0] - mark.x, mark.y, dims[1] - mark.y) };
  });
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
 * Modelos da biblioteca, na ordem em que reivindicam as marcas. Cada um diz quando se aplica,
 * que marcas explica e com que valores (os valores padrão aparecem como "confira").
 */
export const WOODWORKING_MODELS = [
  {
    id: 'dobradica', label: 'Dobradiça de caneco',
    reference: 'Caneco Ø35 mm, cego, cerca de 12 mm de profundidade (catálogos de dobradiças de caneco).',
    pick({ reading, dims, free }) {
      if (reading.negated.has('DOBRADICA') || !(WITH(reading, 'DOBRADICA') || WITH(reading, 'PORTA'))) return [];
      const depth = blindDepth(12, dims[2]);
      if (!depth) return [];
      return free.filter(c => c.kind === 'ring' && c.size >= 25 && c.size <= 45 && c.edgeDistance <= 60)
        .map(c => ({ candidate: c, diameter: 35, depth, through: false, defaults: ['Ø35', `profundidade ${mmText(depth)}`] }));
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
      const holes = free.filter(c => c.kind !== 'edge');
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
      return free.filter(c => c.kind !== 'edge').map(c => ({ candidate: c, diameter, depth, through: reading.through, defaults }));
    },
  },
];

/** Furo da biblioteca no formato do documento técnico (todas as chaves "conferidas" pela biblioteca, nunca pelo revisor). */
function libraryOperation(model, item, dims) {
  const { candidate } = item, face = candidate.kind === 'edge' ? candidate.face : 'A', frame = technicalFaceFrame(face, dims);
  if (!frame || !(item.diameter > 0) || item.diameter >= Math.min(frame.width, frame.height)) return null;
  const radius = item.diameter / 2, fit = (value, size) => Math.min(Math.max(value, radius + 0.5), size - radius - 0.5);
  const depth = item.through ? frame.thickness : item.depth;
  if (!(depth > 0) || (!item.through && depth >= frame.thickness)) return null;
  return {
    id: `biblioteca-${candidate.mark.id}`, type: 'hole', face, x: tenth(fit(item.x ?? candidate.x, frame.width)), y: tenth(fit(item.y ?? candidate.y, frame.height)),
    diameter: item.diameter, depth, through: item.through, state: 'validated',
    confirmed: { face: true, position: true, diameter: true, depth: true, through: true },
    source: { name: 'Biblioteca da marcenaria', kind: WOODWORKING_SOURCE_KIND, version: WOODWORKING_LIBRARY_VERSION, model: model.id, label: model.label,
      annotation_id: candidate.mark.id, defaults: item.defaults || [], reference: model.reference },
  };
}

function plural(count, one, many) { return `${count} ${count === 1 ? one : many}`; }

/** Lê a descrição e as marcas do desenho e devolve os furos que a biblioteca sabe explicar. */
export function readPieceWithLibrary(piece, dimensions = pieceBoxDimensions(piece)) {
  const text = pieceDescriptionText(piece), reading = readDescription(text);
  const result = { version: WOODWORKING_LIBRARY_VERSION, text, normalized: reading.normalized, terms: [...reading.terms], negated: [...reading.negated],
    diameter: reading.diameter, depth: reading.depth, models: [], operations: [], notes: [], pending: 0 };
  if (!Array.isArray(dimensions) || dimensions.length !== 3 || !dimensions.every(n => finite(n) && n > 0)) return result;
  let free = holeCandidates(piece, dimensions);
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
    const picked = model.pick({ reading, dims: dimensions, free });
    const operations = [], claimed = new Set();
    for (const item of picked) {
      if (claimed.has(item.candidate) || result.operations.length + operations.length >= MAX_OPERATIONS) continue;
      const operation = libraryOperation(model, item, dimensions);
      if (operation) { operations.push(operation); claimed.add(item.candidate); }
    }
    if (!operations.length) continue;
    free = free.filter(c => !claimed.has(c));
    result.operations.push(...operations);
    const first = operations[0], through = operations.every(op => op.through), diameters = [...new Set(operations.map(op => op.diameter))];
    result.models.push({ id: model.id, label: model.label, count: operations.length, through, diameters, defaults: [...new Set(operations.flatMap(op => op.source.defaults))],
      reference: model.reference, grid: picked.grid ? { x: picked.grid.x.step, y: picked.grid.y.step, centered: picked.grid.x.centered && picked.grid.y.centered } : null });
    const kind = through ? (operations.length === 1 ? 'furo passante' : 'furos passantes') : operations.every(op => !op.through) ? (operations.length === 1 ? 'furo cego' : 'furos cegos') : 'furos';
    const grid = picked.grid?.x.step || picked.grid?.y.step ? ` em grade de ${[picked.grid.x.step, picked.grid.y.step].filter(Boolean).map(mmText).join(' × ')} mm${picked.grid.x.centered && picked.grid.y.centered ? ' centralizada' : ''}` : '';
    const defaults = result.models.at(-1).defaults;
    result.notes.push(`${model.label}: ${operations.length} ${kind} ${diameters.map(d => `Ø${mmText(d)}`).join('/')} mm${first.through ? '' : ` com ${mmText(first.depth)} mm de profundidade`}${grid}.${defaults.length ? ` Padrão de referência (${defaults.join(', ')}): confira.` : ''}`);
  }
  if (reading.negated.has('DOBRADICA')) result.notes.push('Sem dobradiça: nenhum furo de caneco aplicado.');
  if (reading.terms.has('ESPECIAL')) result.notes.push('Furação especial na descrição: confira o desenho com o programa da máquina.');
  result.pending = free.length;
  if (result.operations.length) {
    result.notes.push('Furos da biblioteca: a peça é escavada só nesta tela, com posição lida do desenho. Confira na revisão técnica para gravar.');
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
  const library = { version: reading.version, text: reading.text, terms: reading.terms, negated: reading.negated, models: reading.models, notes: reading.notes, pending: reading.pending };
  if (!reading.operations.length) return reading.notes.length ? { ...original, library } : source;
  return { ...original, state: 'validated', validation: { ...original.validation, validated: true },
    frame: { ...frame, confirmed: true, units: 'mm', source: frame.source || LIBRARY_FRAME_SOURCE },
    operations: reading.operations, library };
}

/** Verdadeiro quando o furo veio da biblioteca (e não de um programa conferido). */
export function isLibraryOperation(op) {
  return op?.source?.kind === WOODWORKING_SOURCE_KIND;
}
