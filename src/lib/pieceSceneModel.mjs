// Regras puras do visualizador 3D da peça (vistas, estado das usinagens,
// câmera). Ficam fora do componente para serem testadas sem WebGL.
const finite = n => typeof n === 'number' && Number.isFinite(n);

/** [chave, rótulo curto, nome acessível] */
export const SCENE_VIEWS = [
  ['perspective', '3D', 'Perspectiva 3D'],
  ['A', 'Face A', 'Face A (frente)'],
  ['B', 'Face B', 'Face B (verso)'],
  ['Y+', 'Topo', 'Topo superior'],
  ['Y-', 'Base', 'Topo inferior (base)'],
  ['X-', 'Esq.', 'Topo esquerdo'],
  ['X+', 'Dir.', 'Topo direito'],
];
/**
 * Porta, frente e painel ripado ficam em pé, como no móvel: o comprimento (F, eixo X) é a altura.
 * Os nomes acompanham o que se vê: o topo passa a ser X+ e, olhando a face A, Y+ fica à esquerda.
 */
const STANDING_NAMES = { 'Y+': ['Esq.', 'Topo esquerdo'], 'Y-': ['Dir.', 'Topo direito'], 'X-': ['Base', 'Topo inferior (base)'], 'X+': ['Topo', 'Topo superior'] };
const STANDING_ORDER = ['perspective', 'A', 'B', 'X+', 'X-', 'Y+', 'Y-'];
export const sceneViews = standing => standing ? STANDING_ORDER.map(key => STANDING_NAMES[key] ? [key, ...STANDING_NAMES[key]] : SCENE_VIEWS.find(view => view[0] === key)) : SCENE_VIEWS;
export const edgeName = (side, standing) => sceneViews(standing).find(view => view[0] === side)?.[2].replace(' (base)', '').toLowerCase() || side;
/** Direção da câmera 3D: mostra o lado cortado, de cima e um pouco de lado. */
export const perspectiveDirection = (standing, fromBack) => standing ? [.62, fromBack ? .85 : -.85, fromBack ? -1.05 : 1.05] : [.85, .62, fromBack ? -1.05 : 1.05];

const DIRECTIONS = { perspective: [1, .65, 1], A: [0, 0, 1], B: [0, 0, -1], 'Y+': [0, 1, .0001], 'Y-': [0, -1, .0001], 'X-': [-1, 0, 0], 'X+': [1, 0, 0] };
/** O terceiro valor de Y± evita o alinhamento exato com o "up" da câmera. */
export const viewDirection = name => (DIRECTIONS[name] || DIRECTIONS.perspective).slice();
export const isFaceView = name => name !== 'perspective' && Object.hasOwn(DIRECTIONS, name);

/** Chave estável para ligar a linha da tabela à marca no 3D. */
export function operationKey(op, index = 0) {
  if (op?.id !== undefined && op?.id !== null && op.id !== '') return String(op.id);
  return `op-${op?.type || 'x'}-${op?.face || 'x'}-${finite(op?.x) ? op.x : index}-${finite(op?.y) ? op.y : index}`;
}

/**
 * Estado de uma usinagem para a legenda e para a cor da marca.
 * Só uma operação conferida (validada) afirma passante ou cego; as demais ficam pendentes.
 */
export function operationTone(op, validated) {
  if (!validated) return { tone: 'pending', label: 'Pendente' };
  if (op?.through === true) return { tone: 'through', label: 'Passante' };
  if (op?.through === false) return { tone: 'blind', label: 'Cego' };
  return { tone: 'blind', label: 'Validada' };
}
export const TONE_COLORS = { through: 0xdc2626, blind: 0x2563eb, pending: 0xd97706, active: 0x0f766e };

/** A marca só aparece quando a face da operação está virada para a câmera. */
export function isFacing(normal, point, camera) {
  return normal[0] * (camera[0] - point[0]) + normal[1] * (camera[1] - point[1]) + normal[2] * (camera[2] - point[2]) > 0;
}

/** Planos de corte proporcionais à distância: evitam cintilação em peças grandes. */
export function clipPlanes(distance) {
  const d = finite(distance) && distance > 0 ? distance : 1;
  return { near: Math.max(.4, d / 250), far: Math.max(d * 40, 5000) };
}

/**
 * Área livre do quadro: a peça fica entre as barras (em cima) e a legenda (embaixo), nunca atrás delas.
 * @returns {{scale:number,shift:number}} quanto aumentar a meia-altura e quantos pixels descer o centro.
 */
export function clearArea(height, top = 0, bottom = 0) {
  if (!(height > 0)) return { scale: 1, shift: 0 };
  const free = Math.max(height * .45, height - top - bottom);
  return { scale: height / free, shift: top + bottom > height * .55 ? 0 : (top - bottom) / 2 };
}

/** Distância da câmera para enquadrar uma caixa projetada (meias-medidas em tela). */
export function fitDistance({ halfWidth, halfHeight, halfDepth = 0, aspect = 1, fovDegrees = 40, margin = 1.12 }) {
  const tangent = Math.tan(fovDegrees * Math.PI / 360);
  return Math.max(halfHeight, halfWidth / Math.max(aspect, .01), 1) / tangent * margin + halfDepth;
}

/** Afastamento entre camadas na vista explodida da peça. */
export const layerSpread = dimensions => Math.max(40, Math.max(dimensions[0], dimensions[1]) * .08);

/**
 * Linhas e posições das cotas (comprimento, largura e espessura) no referencial da peça,
 * desenhadas na face A. Mesmo desenho do protótipo aprovado.
 */
export function dimensionGeometry([length, width, thickness]) {
  const reach = Math.max(length, width), off = reach * .07, tick = reach * .012, z = thickness / 2;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const a = [-length / 2, -width / 2 - off, z], b = [length / 2, -width / 2 - off, z];
  const c = [length / 2 + off, -width / 2, z], d = [length / 2 + off, width / 2, z];
  const e = [length / 2 + off * 1.6, -width / 2, -thickness / 2], f = [length / 2 + off * 1.6, -width / 2, thickness / 2];
  const segments = [
    [a, b], [[-length / 2, -width / 2 - off - tick, z], [-length / 2, -width / 2 - off + tick, z]], [[length / 2, -width / 2 - off - tick, z], [length / 2, -width / 2 - off + tick, z]],
    [[-length / 2, -width / 2, z], [-length / 2, -width / 2 - off, z]], [[length / 2, -width / 2, z], [length / 2, -width / 2 - off, z]],
    [c, d], [[length / 2 + off - tick, -width / 2, z], [length / 2 + off + tick, -width / 2, z]], [[length / 2 + off - tick, width / 2, z], [length / 2 + off + tick, width / 2, z]],
    [[length / 2, -width / 2, z], [length / 2 + off, -width / 2, z]], [[length / 2, width / 2, z], [length / 2 + off, width / 2, z]],
    [e, f], [[length / 2, -width / 2, -thickness / 2], e], [[length / 2, -width / 2, thickness / 2], f],
  ];
  return { segments, labels: [mid(a, b), mid(c, d), mid(e, f)], offset: off };
}

const number = text => text == null ? null : Number.parseFloat(String(text).replace(',', '.'));
/**
 * Texto de chão de fábrica para parâmetros de usinagem ("furos grandes passantes Ø8; pequenos
 * cegos Ø5 prof 12"). Só devolve ajustes de SIMULAÇÃO por operação: nada é gravado nem escavado.
 * `targets` = [{ key, op }]; só furos (type 'hole') entram.
 */
export function interpretMachiningText(text, targets) {
  const holes = targets.filter(target => target.op?.type === 'hole'), patches = {}, summary = [], ignored = [];
  const diameters = holes.map(target => target.op.diameter).filter(value => finite(value) && value > 0);
  const sizeSplit = diameters.length > 1 && Math.min(...diameters) < Math.max(...diameters) ? (Math.min(...diameters) + Math.max(...diameters)) / 2 : null;
  const xs = holes.map(target => target.op.x).filter(finite), xSplit = xs.length > 1 ? (Math.min(...xs) + Math.max(...xs)) / 2 : null;
  for (const clause of String(text || '').toLowerCase().split(/[;\n]|\.\s/).map(part => part.trim()).filter(Boolean)) {
    const through = /passante|transpass|atravess|vazad/.test(clause) ? true : /cego|n[aã]o passa/.test(clause) ? false : null;
    const diameterMatch = clause.match(/(?:ø|⌀|di[aâ]m(?:etro)?\.?|\bd)\s*(\d+(?:[.,]\d+)?)/) || clause.match(/(\d+(?:[.,]\d+)?)\s*mm(?!\s*de\s*prof)/);
    const depthMatch = clause.match(/prof(?:undidade)?\.?\s*(?:de\s*)?(\d+(?:[.,]\d+)?)/), faceMatch = clause.match(/(?:face|lado)\s*([ab])\b/);
    if (through === null && !diameterMatch && !depthMatch && !faceMatch) continue;
    let chosen = holes;
    const big = /grande|maior/.test(clause), small = /pequen|menor/.test(clause), left = /esquerd/.test(clause), right = /direit/.test(clause);
    if ((big || small) && sizeSplit === null) { ignored.push(clause); continue; }
    if (big) chosen = chosen.filter(target => target.op.diameter > sizeSplit); else if (small) chosen = chosen.filter(target => target.op.diameter <= sizeSplit);
    if ((left || right) && xSplit !== null) chosen = chosen.filter(target => left ? target.op.x < xSplit : target.op.x >= xSplit);
    const diameter = number(diameterMatch?.[1]), depth = number(depthMatch?.[1]), face = faceMatch?.[1]?.toUpperCase();
    for (const { key, op } of chosen) {
      const patch = patches[key] || (patches[key] = {});
      if (through !== null) patch.through = through;
      if (finite(diameter) && diameter > 0) patch.diameter = diameter;
      if (finite(depth) && depth > 0) patch.depth = depth;
      if (face && (op.face === null || op.face === undefined || op.face === 'A' || op.face === 'B')) patch.face = face;
    }
    if (chosen.length) summary.push(`${chosen.length} furo(s): ${[through === null ? null : through ? 'passante' : 'cego', finite(diameter) ? `Ø${diameterMatch[1]}` : null, finite(depth) ? `prof. ${depthMatch[1]}` : null, face ? `face ${face}` : null].filter(Boolean).join(', ')}`);
  }
  return { patches, summary, ignored, hit: Object.keys(patches).length };
}
