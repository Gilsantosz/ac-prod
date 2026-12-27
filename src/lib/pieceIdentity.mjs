/**
 * Identidade da peça: diz O QUE é a peça (porta de giro, pivotante, basculante, frente de gaveta,
 * lateral…), de que linha ela é, onde fica o puxador ou a cava, quantas dobradiças leva e qual
 * lado é a altura. Usa só o que o PCP já traz: descrição do item, rota e colunas do CSV.
 *
 * As regras numéricas foram medidas nas linhas reais do PCP (100.414 linhas, até dez/2026):
 * - Frentes (portas, basculantes e frentes de gaveta): coluna F é a ALTURA e coluna G é a LARGURA.
 * - Dobradiças "nD": até 900 mm = 2, até 1.600 = 3, até 2.000 = 4, acima = 5 (4.537 de 4.538 linhas).
 *   Na basculante a conta é pela largura, porque as dobradiças ficam na borda de cima.
 * - "nD" em frente de gaveta não é furação: a rota dessas peças não passa na furadeira.
 * - Puxador "TOPO" fica na borda curta e "LONGO" na borda comprida (2.103 linhas, sem exceção).
 *
 * O que a descrição não prova (o perfil da cava, a face usinada) sai como pendente, nunca inventado.
 */
import { normalizeDescription } from './pieceDescriptionText.mjs';
import { curveRadii, hasCurvedProfile } from './pieceCurve.mjs';

export const PIECE_IDENTITY_VERSION = 'identidade-5';
const finite = n => typeof n === 'number' && Number.isFinite(n);
const has = (text, pattern) => pattern.test(text);

/** Peças de frente: têm altura (F), largura (G), lado da dobradiça e puxador. */
const FRONT_GROUP = 'frente', BODY_GROUP = 'corpo', DRAWER_GROUP = 'gaveta', FINISH_GROUP = 'acabamento', RAW_GROUP = 'semiacabado', FRONT_PART_GROUP = 'parte da frente';

/** Ordem importa: a primeira regra que casa define o produto. */
const PRODUCTS = [
  ['mao-amiga', 'Mão-amiga', FINISH_GROUP, /\bMAO AMIGA\b/],
  ['chapa-pivotante', 'Chapa da porta pivotante', RAW_GROUP, /\bCHAPA PIVOTANTE\b/],
  ['porta-pivotante', 'Porta pivotante', FRONT_GROUP, /\bPIVOTANTE\b/],
  ['chapa-sequenziato', 'Chapa da porta Sequenziato', RAW_GROUP, /\bCHAPA SEQUENZIATO\b/],
  ['porta-sequenziato', 'Porta Sequenziato', FRONT_GROUP, /\bSEQUENZIATO\b/],
  ['chapa-tamburato', 'Chapa de tamburato', RAW_GROUP, /\bCHAPA TAMBURATO\b/],
  ['tamburato', 'Tamburato', BODY_GROUP, /\bTAMBURATO\b/],
  ['mascara-eletro', 'Máscara de eletro (faixa)', BODY_GROUP, /\bMASCARA ELETRO\b/],
  ['peseira', 'Peseira (pé da cama)', BODY_GROUP, /\bPESEIRA\b/],
  ['chapa-piettra', 'Chapa da Linha Piettra', BODY_GROUP, /\bPIETTRA\b/],
  ['gallardo-zero-vidro', 'Porta Gallardo Zero com vidro', FRONT_GROUP, /\bGALLARDO ZERO VIDRO\b/],
  ['gallardo-zero', 'Porta Gallardo Zero (provençal)', FRONT_GROUP, /\bGALLARDO ZERO\b/],
  ['gallardo-leger', 'Porta Gallardo Leger (provençal)', FRONT_GROUP, /\bGALLARDO LEGER\b/],
  ['gallardo-travessa', 'Travessa da porta Gallardo', FRONT_PART_GROUP, /\bGALLARDO TRAVESSA\b/],
  ['gallardo-miolo', 'Miolo da porta Gallardo', FRONT_PART_GROUP, /\bGALLARDO MIOLO\b/],
  ['gallardo-painel', 'Fundo da porta Gallardo', FRONT_PART_GROUP, /\bGALLARDO PAINEL\b/],
  ['porta-treviso', 'Porta Treviso', FRONT_GROUP, /\bTREVISO\b/],
  ['porta-ventilada', 'Porta ventilada', FRONT_GROUP, /\bPORTA VENTILADA\b/],
  ['tampo-engrossurado', 'Tampo engrossurado', BODY_GROUP, /\bENGROSSURADO\b/],
  ['travessa-puxador', 'Travessa do puxador Maranello', FINISH_GROUP, /\bTRAV(?:ESSA)? MARANELLO\b/],
  ['contra-frente', 'Contrafrente de gaveta', DRAWER_GROUP, /\bCONTRA ?FRENTE\b/],
  ['gaveta-porta-tempero', 'Traseira do porta-tempero', DRAWER_GROUP, /\bTRASEIRA PORTA TEMPERO\b/],
  ['frente-gaveta', 'Frente de gaveta', FRONT_GROUP, /\b(?:FR|FRENTE) (?:DE )?GAV(?:ETA)?\b/],
  ['basculante', 'Porta basculante', FRONT_GROUP, /\bBASC(?:ULANTE)?\b/],
  ['painel-porta-joias', 'Painel do porta-joias', BODY_GROUP, /\bPORTA JOIAS\b/],
  ['porta-correr', 'Porta de correr', FRONT_GROUP, /\b(?:DES|CORR|CORRER|DESLIZANTES?) (?:FLOW|RO\d+|DOMINUS|[A-Z])|\bPTA (?:DES|CORR)\b/],
  ['porta-giro', 'Porta de giro', FRONT_GROUP, /\b(?:PTAS?|PORTAS?(?! (?:TEMPERO|JOIAS|TALHER|PANO|TOALHA|LATA))|DORM)\b/],
  ['lateral-gaveta', 'Lateral de gaveta', DRAWER_GROUP, /\bLAT(?:ERAL)?\b.*\bGAV(?:ETA)?\b/],
  ['traseira-gaveta', 'Traseira de gaveta', DRAWER_GROUP, /\bTRASEIRA\b.*\bGAV(?:ETA)?\b/],
  ['fundo-gaveta', 'Fundo de gaveta', DRAWER_GROUP, /\bFUNDO\b.*\bGAV(?:ETA)?\b/],
  ['divisao-gaveta', 'Divisão de gaveta', DRAWER_GROUP, /\bDIVISAO\b.*\bGAV(?:ETA)?\b/],
  ['prateleira', 'Prateleira', BODY_GROUP, /\bPRATELEIRA\b/],
  ['lateral', 'Lateral', BODY_GROUP, /^(?:CN |CP )?(?:CURVO )?LAT(?:ERAL|ERAIS)?\b/],
  ['divisoria', 'Divisória', BODY_GROUP, /\bDIVISORIA\b/],
  ['travessa', 'Travessa', BODY_GROUP, /\bTRAV(?:ESSA)?\b/],
  ['tamponamento', 'Tamponamento', FINISH_GROUP, /\bTAMPONAMENTO\b/],
  ['tampo', 'Tampo', BODY_GROUP, /\bTAMPO\b/],
  ['base', 'Base', BODY_GROUP, /\b(?:BASE|TETO)\b/],
  ['traseira', 'Traseira', BODY_GROUP, /\bTRAS(?:EIRA)?\b/],
  ['fundo', 'Fundo', BODY_GROUP, /\bFUNDO\b/],
  ['rodape', 'Rodapé', FINISH_GROUP, /\bRODAPE\b/],
  ['regua-paileo', 'Régua do painel Paileo', FINISH_GROUP, /\bREGUA PAILEO\b/],
  ['paileo-edit', 'Painel Paileo Edit', FINISH_GROUP, /\b(?:PAILEO|PAINEL) EDIT\b/],
  ['ripado', 'Painel Paileo (ripado)', FINISH_GROUP, /\bPAILEO\b/],
  ['regua', 'Régua', FINISH_GROUP, /\b(?:REGUA|SARRAFO|FILETE)\b/],
  ['fechamento', 'Fechamento', FINISH_GROUP, /\b(?:FECHAMENTO|VISTAS?|TESTEIRA|AFASTADOR|REFORCO)\b/],
  ['painel', 'Painel', BODY_GROUP, /\b(?:PAINEL|CURVO|NICHO)\b/],
];

/**
 * Linhas de porta e frente. `placement` diz em que borda o puxador fica: "abertura" segue a posição
 * da porta (inferior = borda de cima, superior = borda de baixo, porta alta = lateral) e "deitada" é
 * sempre a borda de cima ou de baixo. `half` é a meia cava: da abertura até a metade da largura.
 * A foto das portas prontas prova a porta inferior e a meia cava; superior e porta alta foram
 * confirmadas pela produção em 26/12/2026. `section` é o corte do
 * perfil em `pieceShape.mjs`: só tem nome quando foi medido; enquanto for null o 3D marca a borda e não escava nada.
 */
const LINES = [
  { id: 'maranello', label: 'Maranello', kind: 'puxador', pattern: /\bMARANELLO\b/, placement: text => has(text, /\bTOPO\b/) ? 'curta' : has(text, /\bLONGO\b/) ? 'comprida' : null, section: 'chanfro' },
  { id: 'sorrento-meia-cava', label: 'Sorrento meia cava', kind: 'cava', pattern: /\bSORRENTO MEIA CAVA\b/, placement: () => 'deitada', half: true, section: 'cava' },
  { id: 'sorrento-f458', label: 'Sorrento F458', kind: 'cava', pattern: /\bSORRENTO F458\b/, placement: () => 'abertura', section: null },
  { id: 'sorrento-1100', label: 'Sorrento 1100', kind: 'cava', pattern: /\bSORRENTO 1100\b/, placement: () => 'abertura', length: 1100, section: 'cava' },
  { id: 'sorrento-linear', label: 'Sorrento linear', kind: 'cava', pattern: /\bSORRENTO LINEAR\b/, placement: () => 'abertura', section: 'cava' },
  { id: 'sorrento', label: 'Sorrento', kind: 'cava', pattern: /\bSORRENTO\b/, placement: () => 'abertura', section: 'cava' },
  { id: 'perfil-gola', label: 'Perfil gola', kind: 'cava', pattern: /\bPERFIL GOLA\b/, placement: () => 'abertura', section: null },
  { id: 'perfil-embutido', label: 'Perfil embutido no topo', kind: 'puxador', pattern: /\bPERFIL EMBUT/, placement: () => 'abertura', section: null },
  { id: 'gallardo-vidro', label: 'Gallardo Zero com vidro', kind: 'moldura', pattern: /\bGALLARDO ZERO VIDRO\b/ },
  { id: 'gallardo', label: 'Gallardo', kind: 'moldura', pattern: /\bGALLARDO\b/ },
  { id: 'freggio', label: 'Freggio', kind: 'frisado', pattern: /\bFREGGIO\b/ },
  { id: 'paileo', label: 'Paileo', kind: 'ripado', pattern: /\bPAILEO\b/ },
  { id: 'treviso', label: 'Treviso', kind: 'moldura', pattern: /\bTREVISO\b/ },
  { id: 'primma', label: 'Primma', kind: 'linha', pattern: /\bPRIMMA\b/ },
  { id: 'ventilada', label: 'Ventilada', kind: 'usinada', pattern: /\bVENTILADA\b/ },
];

/** Etapas da rota que mudam a geometria da peça. */
const PROCESSES = [
  ['CANAL', 'canal'], ['FURAR', 'furação'], ['USI ESPECIAL', 'usinagem especial'], ['USINAGEM', 'usinagem'], ['MARANELLO', 'puxador Maranello'], ['SORRENTO', 'cava Sorrento'],
  ['GALLARDO ZERO', 'moldura Gallardo'], ['GALVIDRO', 'moldura para vidro'], ['RASGO FREGGIO', 'frisos Freggio'], ['RASGO PAILEO', 'ripado Paileo'], ['PAILEO EDIT', 'Paileo Edit'],
  ['PORTA PIVOTANTE', 'porta pivotante'], ['PORTA SEQUENZIATO', 'porta Sequenziato'], ['PORTA JOIAS', 'porta-joias'], ['CANTO ARREDONDADO', 'canto arredondado'], ['ESPIGA', 'espiga'], ['FACETOPO', 'usinagem de topo'],
];

/** Dobradiças pela medida ao longo da borda em que elas ficam. */
export function hingeCountFor(length) {
  if (!finite(length) || length <= 0) return null;
  return length <= 900 ? 2 : length <= 1600 ? 3 : length <= 2000 ? 4 : 5;
}

export function routeProcesses(route) {
  let rest = normalizeRoute(route);
  const found = [];
  for (const [key, label] of PROCESSES) if (rest.includes(key)) { found.push({ key, label }); rest = rest.replace(key, ' '); }
  return found;
}
const normalizeRoute = route => String(route ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

const dimensionTail = /\s\d+(?:\.\d+)?X\d.*$/;

/**
 * @param {object} input
 * @param {string} input.name descrição do item (coluna L)
 * @param {string} [input.route] rota (coluna AA)
 * @param {string} [input.cavaColor] coluna V ("COR CAVA …")
 * @param {{a:string|null,b:string|null}} [input.programs] colunas P e Q (programas das faces A e B)
 * @param {number[]} [input.dimensions] [F, G, espessura] em mm
 */
export function identifyPiece({ name, route = '', cavaColor = '', programs = null, dimensions = null } = {}) {
  const text = normalizeDescription(name).replace(dimensionTail, ''), steps = routeProcesses(route), hasRoute = Boolean(normalizeRoute(route));
  const stepKeys = new Set(steps.map(step => step.key));
  const match = PRODUCTS.find(([, , , pattern]) => pattern.test(text));
  const line = LINES.find(item => item.pattern.test(text)) || null;
  let [id, label, group] = match || ['desconhecido', 'Peça sem tipo reconhecido', null];
  // "TRASEIRA/CONTRA FRENTE PORTA TEMPERO" são partes de gaveta, não portas. "PORTA CEGA" é uma porta fixa.
  const blind = id === 'porta-giro' && /\bCEGA\b/.test(text);
  if (blind) label = 'Porta cega (fixa)';
  const front = group === FRONT_GROUP, dims = Array.isArray(dimensions) && dimensions.length >= 2 && dimensions.slice(0, 2).every(n => finite(n) && n > 0) ? dimensions : null;
  const hand = front ? (/\b(?:DIR|DIREITA)\b/.test(text) ? 'direita' : /\b(?:ESQ|ESQUERDA)\b/.test(text) ? 'esquerda' : null) : null;
  const position = /\bINF(?:ERIOR)?\b/.test(text) ? 'inferior' : /\bSUP(?:ERIOR)?\b/.test(text) ? 'superior' : null;
  const result = {
    version: PIECE_IDENTITY_VERSION, product: id, label, group, front, hand, position, text, fill: null,
    line: line ? { id: line.id, label: line.label, kind: line.kind } : null,
    // Frentes: F é a altura. As outras peças não têm "em cima" provado pelo PCP.
    axes: front ? { vertical: 'F', horizontal: 'G' } : null,
    processes: steps.map(step => id === 'mao-amiga' && step.key === 'MARANELLO' ? 'corte de 45° (rota Maranello)' : step.label), banded: hasRoute ? /BORDE/.test(normalizeRoute(route)) : null, curved: curvedByName(text, stepKeys), hinges: null, handle: null, finished: null, notes: [], pending: [],
  };

  if (['porta-giro', 'basculante'].includes(id) && !blind) result.hinges = readHinges(text, id, dims, stepKeys, hasRoute);
  if (result.hinges?.conflict) result.notes.push(result.hinges.conflict);
  if (id === 'frente-gaveta' && /\b\d ?D\b/.test(text)) result.notes.push('"2D" em frente de gaveta não é dobradiça: a rota não passa na furadeira.');
  if (/\bSEM PUX/.test(text)) result.handle = { none: true, label: 'Sem puxador' };
  else if (line && (line.kind === 'puxador' || line.kind === 'cava') && front) {
    result.handle = readHandle(line, text, id, position, dims, cavaColor);
    if (!line.section) result.pending.push(`corte (perfil) ${line.kind === 'cava' ? 'da cava' : 'do puxador'} ${line.label}`);
  }
  // Nas Sorrento o programa B só existe quando a peça tem furação e cava (358 de 358): uma em cada face.
  if (result.handle?.kind === 'cava' && programs?.b && stepKeys.has('FURAR')) result.notes.push('A cava e a furação ficam em faces opostas (programas A e B). O desenho do PCP mostra só a face A.');
  else if (programs?.b) result.notes.push('Há um programa para a face B: o desenho do PCP mostra só a face A.');
  // Chapa que ainda vai ser prensada: o nome traz a medida acabada; F e G vêm com a sobra de corte dos dois lados.
  const named = dims?.length === 3 && String(name ?? '').toUpperCase().replace(/(\d),(\d)/g, '$1.$2').match(/(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)/);
  if (named && Number(named[3]) === dims[2]) {
    const net = [Number(named[1]), Number(named[2])], extra = net.map((n, i) => dims[i] - n);
    if (extra[0] > 0 && extra[0] <= 60 && extra[0] === extra[1]) result.finished = { dimensions: net, trim: extra.map(n => n / 2) };
  }
  if (group === RAW_GROUP) result.notes.push(`Chapa de 6 mm que reveste ${id === 'chapa-tamburato' ? 'o tamburato' : 'a porta'}; sai do corte com sobra para o esquadro.`);
  if (id === 'porta-treviso') result.fill = /\bTECIDO\b/.test(text) ? 'tecido' : 'palha';
  if (id === 'gallardo-zero-vidro') result.fill = 'vidro';
  if (id === 'gallardo-leger') result.notes.push(dims?.[2] <= 8 ? 'Moldura de 6 mm: é o acabamento, colado na frente de uma chapa lisa do mesmo item do pedido.' : 'Chapa lisa: leva a moldura de 6 mm colada na frente.');
  if (id === 'gallardo-travessa') result.notes.push('Cortada com 135 mm: rende duas travessas de 65 mm.');
  if (id === 'porta-pivotante') result.notes.push('Gira num pivô: não leva dobradiça de caneco.');
  return result;
}

/** "CN- CURVO" no começo é o nome do módulo: só vale como curva o que descreve a própria peça. */
const curvedByName = (text, steps) => steps.has('CANTO ARREDONDADO') || /\b(?:CURV[OA]|ARR|ARREDONDAD[OA]S?|RAIO)\b/.test(text.replace(/^CN CURVO\b/, '')) ? 'descrição' : null;

function readHinges(text, product, dims, steps, hasRoute) {
  const stated = Number(text.match(/\b(\d) ?D(?:OB)?\b/)?.[1]) || null;
  // Porta: ao longo da altura (F). Basculante: ao longo da largura (G), na borda de cima.
  const along = product === 'basculante' ? 'G' : 'F', length = dims ? dims[along === 'F' ? 0 : 1] : null, expected = hingeCountFor(length);
  const withoutHardware = /\bSEM DOB/.test(text), withoutHoles = /\bSEM DOB\w* SEM FUR/.test(text) || (hasRoute && !steps.has('FURAR'))
    || (withoutHardware && !steps.has('FURAR') && !/\bCOM FUR/.test(text));
  const count = stated ?? expected;
  return {
    count, stated, expected, along, drilled: !withoutHoles, hardware: !withoutHardware,
    source: stated ? 'descrição' : expected ? 'altura da porta' : null,
    label: withoutHoles ? 'Sem furação de dobradiça' : `${count ?? '?'} ${count === 1 ? 'dobradiça' : 'dobradiças'}${withoutHardware ? ', só a furação (sem a ferragem)' : ''}`,
    conflict: stated && expected && stated !== expected ? `A descrição pede ${stated} dobradiças; para ${Math.round(length)} mm o padrão da fábrica são ${expected}.` : null,
  };
}

function readHandle(line, text, product, position, dims, cavaColor) {
  const wanted = line.placement?.(text) || null, color = String(cavaColor || '').replace(/^\s*COR CAVA\s*/i, '').trim() || null;
  // axis = eixo da peça ao longo do qual o puxador corre (F = em pé, G = deitado).
  let axis = null;
  if (dims && (wanted === 'curta' || wanted === 'comprida')) axis = (dims[0] >= dims[1]) === (wanted === 'comprida') ? 'F' : 'G';
  // Gaveta e basculante abrem pela borda deitada.
  if (wanted === 'abertura' && (product === 'frente-gaveta' || product === 'basculante')) axis = 'G';
  if (wanted === 'abertura' && product !== 'frente-gaveta' && product !== 'basculante' && dims) axis = dims[0] >= dims[1] ? 'F' : null;
  // Porta inferior abre por cima e superior por baixo; a cava 1100 e a F458 são sempre da porta alta, na lateral.
  const byPosition = wanted === 'abertura' && product === 'porta-giro' && position && !line.length && line.id !== 'sorrento-f458';
  if (byPosition || wanted === 'deitada') axis = 'G';
  const edge = axis === 'G' ? (product === 'basculante' || (product === 'porta-giro' && position === 'superior') ? 'de baixo' : 'de cima')
    : axis === 'F' ? 'oposta às dobradiças' : null;
  return { none: false, line: line.id, label: line.label, kind: line.kind, axis, axisProof: byPosition || wanted === 'deitada' ? 'posição da porta' : null, edge, length: line.length || null, half: Boolean(line.half), color, section: line.section };
}

/** Linha do CSV → identidade. Aceita a peça do sistema com `cut_plan` (rota e cor da cava vêm dele). */
export function identifyFromPiece(piece, dimensions) {
  const plan = piece?.cut_plan;
  return identifyPiece({ name: plan?.description || piece?.piece_name || piece?.description || '', route: plan?.route || '', cavaColor: plan?.cava_color || '', programs: plan?.programs || null, dimensions });
}

const EDGES = { F: ['Y-', 'Y+'], G: ['X-', 'X+'] };
const opposite = face => face?.[0] + (face?.[1] === '+' ? '-' : '+');

/**
 * Junta a identidade com o que o desenho mostra: em que borda estão as dobradiças (pelos canecos),
 * em que borda está o puxador (lado grosso do desenho) e qual é a face de alinhamento.
 * `proof` diz de onde veio cada lado: "desenho" ou "estimado".
 */
export function placeIdentity(identity, { cups = [], handleFace = null, dimensions } = {}) {
  if (!identity) return null;
  // A frente da porta é a face oposta aos canecos; sem canecos no desenho, vale a face A.
  const cupFace = cups.length && cups.every(cup => cup.face === cups[0].face) ? cups[0].face : null;
  const placed = { hingeFace: null, handleFace: null, openingFace: null, front: { side: cupFace === 'A' ? 'B' : 'A', proof: cupFace ? 'dobradiças do desenho' : 'estimado' } };
  const { hinges, handle } = identity;
  // Maranello sem canecos: o único programa é o A e o chanfro dele fica atrás, logo a frente é a face B.
  if (!cupFace && handle?.line === 'maranello') placed.front = { side: 'B', proof: 'chanfro atrás' };
  if (hinges?.drilled && cups.length && dimensions) {
    const faces = EDGES[hinges.along], size = dimensions[hinges.along === 'F' ? 1 : 0], across = cup => hinges.along === 'F' ? cup.y : cup.x;
    const near = cups.filter(cup => across(cup) < size / 2).length;
    if (near === 0 || near === cups.length) placed.hingeFace = { face: near ? faces[0] : faces[1], proof: 'desenho' };
    placed.cups = { found: cups.length, expected: hinges.count, match: hinges.count === cups.length };
  }
  // Lado por onde a porta abre: é dele que a meia cava parte.
  if (placed.hingeFace) placed.openingFace = { face: opposite(placed.hingeFace.face), proof: placed.hingeFace.proof };
  if (handle && !handle.none) {
    if (handleFace && (!handle.axis || handle.axisProof || EDGES[handle.axis].includes(handleFace))) placed.handleFace = { face: handleFace, proof: 'desenho' };
    else if (handle.axis && hinges && placed.hingeFace && EDGES[handle.axis].includes(placed.hingeFace.face)) placed.handleFace = { face: opposite(placed.hingeFace.face), proof: 'dobradiças do desenho' };
    else if (handle.axis === 'G') placed.handleFace = { face: handle.edge === 'de baixo' ? 'X-' : 'X+', proof: handle.axisProof && identity.position ? handle.axisProof : 'estimado' };
  }
  return placed;
}

/** Identidade, bordas e face de alinhamento de uma peça já lida: base da ficha lateral e das referências do 3D. */
export function describePiece(piece, dimensions, operations = []) {
  const named = identifyFromPiece(piece, dimensions), drawing = piece?.drawing_reconstruction || null;
  const identity = drawing?.profile && hasCurvedProfile(drawing.profile) ? { ...named, curved: 'desenho', radii: curveRadii(drawing.profile) } : named;
  const cups = operations.filter(op => op?.type === 'hole' && (op.face === 'A' || op.face === 'B') && op.diameter >= 26 && op.diameter <= 40);
  return { identity, placement: placeIdentity(identity, { cups, handleFace: drawing?.handle_face || null, dimensions }), alignment: drawing?.alignment?.face ? drawing.alignment : null,
    // Quadro lido do desenho e as outras chapas do mesmo produto, quando o pedido já foi lido.
    frame: drawing?.inner_frame || null, partners: Array.isArray(piece?.order_partners) ? piece.order_partners : null };
}

/** Porta, frente e painel ripado aparecem em pé, com a altura (F) na vertical; as outras peças, deitadas. */
export const standsUp = identity => Boolean(identity && (identity.front || identity.product === 'ripado' || identity.product === 'paileo-edit'));
const EDGE_LABELS = { 'Y+': 'borda superior (Y+)', 'Y-': 'borda inferior (Y−)', 'X-': 'borda esquerda (X−)', 'X+': 'borda direita (X+)' };
const STANDING_LABELS = { 'X+': 'borda de cima (X+)', 'X-': 'borda de baixo (X−)', 'Y+': 'lateral esquerda da face A (Y+)', 'Y-': 'lateral direita da face A (Y−)' };
const PROOF_LABELS = { desenho: 'pelo desenho', estimado: 'estimado, confira', 'dobradiças do desenho': 'oposta às dobradiças do desenho', 'posição da porta': 'pela posição da porta' };

/** Linhas da ficha lateral: [rótulo, valor]. Só entra o que foi lido. */
export function identityFacts({ identity, placement, alignment }, shape = null) {
  if (!identity || identity.product === 'desconhecido') return [];
  const names = standsUp(identity) ? STANDING_LABELS : EDGE_LABELS, at = placed => placed ? `${names[placed.face]} · ${PROOF_LABELS[placed.proof]}` : null;
  const facts = [['Tipo', [identity.label, identity.position, identity.hand && `mão ${identity.hand}`].filter(Boolean).join(' · ')]];
  if (identity.line) facts.push(['Linha', identity.line.label]);
  if (identity.axes) facts.push(['Altura', 'coluna F']);
  if (identity.hinges) {
    const cups = placement?.cups;
    facts.push(['Dobradiças', [identity.hinges.label, cups && (cups.match ? `${cups.found} no desenho` : `desenho mostra ${cups.found}`), at(placement?.hingeFace)].filter(Boolean).join(' · ')]);
  }
  if (identity.handle?.none) facts.push(['Puxador', 'sem puxador']);
  else if (identity.handle) facts.push([identity.handle.kind === 'cava' ? 'Cava' : 'Puxador', [identity.handle.label, identity.handle.length && `${identity.handle.length} mm`, identity.handle.half && 'metade da largura, a partir da abertura',
    identity.handle.color && `cor ${identity.handle.color}`, placement?.handleFace ? at(placement.handleFace) : identity.handle.edge && `borda ${identity.handle.edge}`].filter(Boolean).join(' · ')]);
  facts.push(['Alinhamento', alignment ? `${names[alignment.face]} · pela seta "A" do desenho` : 'sem seta de alinhamento lida']);
  if (identity.finished) facts.push(['Medida acabada', `${identity.finished.dimensions.map(n => String(n).replace('.', ',')).join(' × ')} mm`]);
  if (identity.processes.length) facts.push(['Usinagem', identity.processes.join(', ')]);
  if (shape) facts.push(...shape.facts);
  const pending = [...identity.pending, ...(shape?.pending || [])];
  if (pending.length) facts.push(['Falta conferir', pending.join('; ')]);
  return facts;
}

const HANDLE_BAND_MM = 30;
/**
 * Referências desenhadas sobre a peça (coordenadas da peça, centro na origem):
 * faixa do puxador ou cava, linha das dobradiças, seta de alinhamento e setas do veio.
 */
export function identityReferences({ identity, placement, alignment }, dimensions, { grain = null, handleWidth = null, shape = null } = {}) {
  if (!identity || !Array.isArray(dimensions) || dimensions.length !== 3 || !dimensions.every(n => finite(n) && n > 0)) return [];
  const [length, width, thickness] = dimensions, half = [length / 2, width / 2], z = thickness / 2, reach = Math.max(length, width), out = [];
  const edge = face => ({ axis: face[0] === 'X' ? 0 : 1, sign: face[1] === '+' ? 1 : -1 });
  // Ponto na borda `face`, a `along` mm do centro e `inside` mm para dentro da peça.
  const point = (face, along, inside, height = z) => { const { axis, sign } = edge(face), p = [0, 0, height]; p[axis] = sign * (half[axis] - inside); p[1 - axis] = along; return p; };
  if (placement?.handleFace) {
    const { face, proof } = placement.handleFace, cut = shape?.cuts?.find(item => item.face === face) || null, reachIn = Math.min(cut ? cut.width : finite(handleWidth) && handleWidth > 0 ? handleWidth : HANDLE_BAND_MM, half[edge(face).axis]);
    // Com o corte já feito na peça, a referência é só o contorno, na face em que ele abre.
    const from = cut ? cut.span[0] - half[1 - edge(face).axis] : -half[1 - edge(face).axis], to = cut ? cut.span[1] - half[1 - edge(face).axis] : half[1 - edge(face).axis], height = cut?.side === 'B' ? -z : z;
    out.push({ key: 'handle', kind: 'band', tone: 'handle', label: `${identity.handle.half ? 'Meia cava' : `${identity.handle.kind === 'cava' ? 'Cava' : 'Puxador'} ${identity.handle.label}`}${cut?.kind === 'chanfro' ? ', atrás da porta' : ''}${proof === 'estimado' ? ' (confira a borda)' : ''}`, dashed: proof === 'estimado', outline: Boolean(cut),
      corners: [point(face, from, 0, height), point(face, to, 0, height), point(face, to, reachIn, height), point(face, from, reachIn, height)], face, depth: thickness, anchor: cut ? point(face, (from + to) / 2, Math.min(cut.width + reach * .08, half[edge(face).axis]), height) : point(face, from + (to - from) * .86, reachIn / 2, height) });
  }
  if (shape?.trim) {
    const [x, y] = [0, 1].map(axis => half[axis] - shape.trim[axis]), lift = z + .3;
    out.push({ key: 'trim', kind: 'outline', tone: 'trim', label: 'Medida acabada, depois do esquadro', points: [[-x, -y, lift], [x, -y, lift], [x, y, lift], [-x, y, lift]], anchor: [-x * .55, -y, lift] });
  }
  if (shape?.pivot) {
    // Um eixo de cada lado: só um deles vale, conforme a abertura da porta.
    const { faces, inset } = shape.pivot, span = half[0] - (shape.trim?.[0] || 0);
    faces.forEach((face, index) => { const at = along => point(face, along, inset, z + .4); out.push({ key: `pivot-${index + 1}`, kind: 'line', tone: 'hinge', dashed: true, label: 'Pivô possível', points: [at(-span), at(span)], anchor: at(span * (index ? -.7 : .7)) }); });
  }
  if (placement?.hingeFace) {
    const { face } = placement.hingeFace, span = half[1 - edge(face).axis];
    out.push({ key: 'hinge', kind: 'line', tone: 'hinge', label: 'Lado das dobradiças', points: [point(face, -span, 0, z + .4), point(face, span, 0, z + .4)], anchor: point(face, -span * .5, 0) });
  }
  if (alignment) {
    const { face } = alignment, { axis } = edge(face), limit = half[1 - axis], raw = Array.isArray(alignment.at) ? alignment.at[1 - axis] - limit : 0, along = Math.max(-limit, Math.min(limit, finite(raw) ? raw : 0)), size = Math.max(18, reach * .06);
    out.push({ key: 'alignment', kind: 'arrow', tone: 'alignment', label: 'Face de alinhamento (A)', points: [point(face, -limit, 0, 0), point(face, limit, 0, 0)], from: point(face, along, -size * 1.6, 0), to: point(face, along, -size * .08, 0), size, anchor: point(face, along, -size * 1.9, 0) });
  }
  if (grain?.axis === 'F' || grain?.axis === 'G') {
    const axis = grain.axis === 'F' ? 0 : 1, run = Math.min(half[axis] * .3, reach * .16), a = [0, 0, z + .5], b = [0, 0, z + .5]; a[axis] = -run; b[axis] = run;
    out.push({ key: 'grain', kind: 'grain', tone: 'grain', label: 'Sentido do veio', points: [a, b], size: Math.max(8, run * .18), anchor: [axis === 0 ? -run : 0, axis === 0 ? 0 : -run, z] });
  }
  return out;
}
