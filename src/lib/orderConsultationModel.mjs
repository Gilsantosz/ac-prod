/** Pure read model. Never changes production routing, piece counts or scan records. */
import { isConsultationLoadCode } from '../../shared/consultationSearchIntent.mjs';
import { consultationMeasureSequence } from './consultationMeasures.mjs';
import { matchesPieceMeasureSequence, parsePieceMeasureSearch } from './pieceMeasureSearch.mjs';
export const CONSULTATION_CATEGORIES = [
  ['tamburato', 'Tamburato'], ['sorrento', 'Sorrento'], ['pivotante', 'Pivotante'],
  ['gallardo', 'Gallardo'], ['maranello', 'Maranelo'],
  ['regua', 'Réguas'], ['paileo', 'PaiLeo'], ['painel_edi', 'Painel Edi'],
  ['mao_amiga', 'Mão amiga'], ['filete_miranda', 'Filete Miranda'], ['large', 'Dimensões > 1.200 mm'],
  ['joinery', 'Marcenaria especial'],
];
export const CATEGORY_LABELS = Object.fromEntries([...CONSULTATION_CATEGORIES,
  ['mao_francesa', 'Mão francesa'], ['borda_curva', 'Borda curva'],
  ['painel_grande', 'Painel grande'], ['dimensao_especial', 'Dimensão acima de 1.200 mm']]);
export const CONSULTATION_PACKAGING = {
  paileo: {code:'special_box',label:'Embalagem especial: caixa',detail:'PaiLeo deve receber embalagem especial em caixa.'},
  painel_edi: {code:'standard_packaging',label:'Embalagem padrão',detail:'Painel Edi deve receber embalagem padrão.'},
};
export const STATE_LABELS = { pending: 'Pendente', completed: 'Concluída', blocked: 'Bloqueada', unknown: 'Roteiro a revisar' };
export const KIND_LABELS = { general_lot: 'Lote', lot: 'Lote do pedido', order: 'Pedido', piece: 'Peça', load: 'Carga' };
export const STAGE_LABELS = { cut: 'Corte', edge: 'Borda', cnc: 'Usinagem', drill: 'Furação', maranello: 'Maranello', joinery: 'Marcenaria', separation: 'Separação', packaging: 'Embalagem', shipping: 'Expedição' };
export const isConsultationTarget = (kind,id) => kind === 'load' ? isConsultationLoadCode(id) : ['general_lot','lot','order','piece'].includes(kind)
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '');
const positive = value => value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value)>0;
export const formatConsultationMeasure = value => positive(value) ? Number(value).toLocaleString('pt-BR',{maximumFractionDigits:2}) : '—';
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export const CONSULTATION_EXCLUDED_STATUSES = ['cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida'];
const excludedStatuses = new Set(CONSULTATION_EXCLUDED_STATUSES);
// Same operational aliases as productionStagePolicyService, without importing its database client.
const stepAliases = Object.fromEntries([
  ['cut', ['cut','corte','cutting']], ['edge', ['edge','borda','bordo','edging']],
  ['drill', ['drill','drilling','fura','furacao','furadeira']], ['cnc', ['cnc','usinagem','usinagemcnc']],
  ['joinery', ['joinery','marcenaria']], ['separation', ['separation','separacao']],
  ['packaging', ['packaging','packing','embalagem']], ['shipping', ['shipping','dispatch','expedition','expedicao']],
].flatMap(([canonical, aliases]) => aliases.map(alias => [alias, canonical])));
export const canonicalStep = value => {
  const key = normalize(value).trim().replace(/\s+/g, '_');
  return stepAliases[key.replace(/[_-]/g, '')] || key;
};
const rules = [
  ['tamburato', /\btamburato\b/], ['sorrento', /\bsorrento\b/], ['pivotante', /\bpivotantes?\b/],
  ['mao_francesa', /\bmao[\s-]+francesa\b/], ['mao_amiga', /\bmao[\s-]+amiga\b/],
  ['gallardo', /\bgallardos?\b/], ['maranello', /\bmaranell?os?\b/],
  ['regua', /\breguas?\b/], ['paileo', /\bpaileos?\b/],
  // Painel editável: "PAINEL EDI", "PAINEL PAILEO EDIT", "PAINEL EDITÁVEL"... (mesma regra do banco).
  // Separadores explícitos (não \b) para "_" contar como separador igual no Postgres.
  ['painel_edi', /(?:^|[^a-z0-9])(?:paine(?:l|is)|paileos?)(?:[^a-z0-9].*)?[^a-z0-9]edi(?:t|tave(?:l|is))?(?:[^a-z0-9]|$)/s],
  ['filete_miranda', /\bfiletes?\b.*\bmiranda\b/],
];
// Painel Edi e PaiLeo são produtos diferentes (embalagem padrão × caixa): o painel
// editável que cita PaiLeo no nome conta só como Painel Edi.
const exclusiveCategories = [['painel_edi', 'paileo']];
// Consultation grouping only: never adds or completes a production route step.
const joineryProducts = new Set(['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi','borda_curva']);
// Peças com borda curva: a coladeira não borda a curva, então a fita (B1) da borda curva é
// aplicada na Marcenaria, mesmo sem Marcenaria no roteiro. Vale para o painel porta-joias e
// para a peça que traz "curvo/curva" no nome. Em "CN- CURVO ..." a palavra é o nome do módulo:
// só conta a peça que também diz arredondada/arr/curva (a travessa vertical é reta).
// O arquivo do Promob não traz a fita por lado; "a peça leva fita" = o roteiro tem Bordo.
// Mesma regra em private.consultation_features_v2 (casos em consultationCategoryCases.fixture.mjs).
const jewelryPanelPattern = /(?:^|[^a-z0-9])paine(?:l|is)[^a-z0-9]+porta[^a-z0-9]*joias?(?:[^a-z0-9]|$)/;
const curvedModulePattern = /(?:^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?(?:[^a-z0-9]|$)/g;
const curvedWordPattern = /(?:^|[^a-z0-9])curv[oa]s?(?:[^a-z0-9]|$)/;
const roundedWordPattern = /(?:^|[^a-z0-9])(?:arredondad[oa]s?|arr)(?:[^a-z0-9]|$)/;
const hasCurvedEdgeName = text => {
  if (jewelryPanelPattern.test(text)) return true;
  const rest = text.replace(curvedModulePattern, ' ');
  return curvedWordPattern.test(rest) || (rest !== text && roundedWordPattern.test(rest));
};
const pieceSteps = piece => [piece.current_stage, ...(Array.isArray(piece.route_steps) ? piece.route_steps : []),
  ...(Array.isArray(piece.completed_steps) ? piece.completed_steps : [])].map(canonicalStep);
export const isMaranelloCrosspiece = piece => {
  const text = normalize(`${piece?.piece_name || ''} ${piece?.description || ''}`);
  return /\btravessas?\b/.test(text) && /\bmaranell?os?\b/.test(text);
};
// Travessas belong to the common flow; historical route/readings remain intact.
export const isCommonMaranelloCrosspiece = isMaranelloCrosspiece;
export function classifyConsultationPiece(piece) {
  const text=normalize(`${piece.piece_name || ''} ${piece.description || ''}`);
  const material=normalize(piece.material);
  const categories=[], reasons=[], review_reasons=[];
  for (const [code,pattern] of rules) {
    if (code === 'maranello' && isMaranelloCrosspiece(piece)) continue;
    if (pattern.test(text)) {
      categories.push(code);
      reasons.push({category:code,source:'Texto importado',detail:`${CATEGORY_LABELS[code]} identificado no nome/descrição. Conta peças/componentes, não conjuntos montados.`});
    } else if (pattern.test(material)) review_reasons.push(`${CATEGORY_LABELS[code]} consta apenas no material; confirmar o tipo da peça.`);
  }
  for (const [winner, loser] of exclusiveCategories) {
    if (!categories.includes(winner) || !categories.includes(loser)) continue;
    categories.splice(categories.indexOf(loser), 1);
    reasons.splice(reasons.findIndex(reason => reason.category === loser), 1);
  }
  const joinerySteps = pieceSteps(piece);
  if (hasCurvedEdgeName(text) && joinerySteps.includes('edge')) {
    categories.push('borda_curva');
    reasons.push({category:'borda_curva',source:'Texto importado + roteiro com Bordo',detail:'Peça com borda curva que leva fita de bordo (B1). A coladeira não borda a curva: a fita da borda curva é aplicada na Marcenaria, mesmo sem Marcenaria no roteiro.'});
  }
  const registeredJoinery = !isCommonMaranelloCrosspiece(piece)
    && (piece.manual_joinery === true || piece.requires_joinery === true || joinerySteps.includes('joinery'));
  const productJoinery = categories.filter(category => joineryProducts.has(category));
  if (registeredJoinery || productJoinery.length) {
    categories.push('joinery');
    reasons.push({category:'joinery',source:piece.manual_joinery === true ? 'Cadastro de marcenaria manual' : registeredJoinery ? 'Cadastro / roteiro produtivo' : 'Tipo de produto',
      detail:piece.manual_joinery === true ? piece.manual_joinery_reason || 'Peça especial cadastrada para baixa manual na Marcenaria.' : registeredJoinery ? 'Peça com Marcenaria indicada no cadastro ou no roteiro produtivo.' : `${productJoinery.map(code=>CATEGORY_LABELS[code]).join(', ')}: produto especial de Marcenaria. Agrupamento de consulta; o roteiro cadastrado continua sendo usado para a situação produtiva.`});
  }
  if (!positive(piece.length) || !positive(piece.width)) review_reasons.push('Comprimento ou largura ausente/inválido. Conferir medidas da peça em milímetros.');
  if (positive(piece.length) && positive(piece.width) && Number(piece.length)>1200 && Number(piece.width)>1200) {
    const panel=/\b(painel|paineis)\b/.test(text);
    const knownProduct=categories.some(code=>code!=='joinery');
    const category=panel ? 'painel_grande' : 'dimensao_especial';
    categories.push(category);
    reasons.push({category,source:'Dimensões da peça',detail:panel ? 'Painel com comprimento e largura estritamente maiores que 1.200 mm.' : knownProduct ? 'Produto identificado no nome/descrição, com comprimento e largura maiores que 1.200 mm.' : 'Comprimento e largura maiores que 1.200 mm. O texto não confirma o tipo do produto.'});
    if (!panel && !knownProduct) review_reasons.push('Dimensão especial: confirmar o tipo do produto.');
  }
  const packagingRules=Object.entries(CONSULTATION_PACKAGING).filter(([code])=>categories.includes(code));
  let packaging=packagingRules.length===1 ? packagingRules[0][1] : null;
  if (packagingRules.length>1) {
    review_reasons.push('Mais de um tipo de embalagem identificado: confirmar se o produto é PaiLeo ou Painel Edi.');
    packaging={code:'review',label:'Embalagem a revisar',detail:'Confirmar o tipo do produto antes de definir a embalagem.'};
  }
  if (!text.trim()) review_reasons.push('Nome/descrição ausente; classificação textual não disponível.');
  return {categories,reasons,packaging,review_reasons,needs_review:review_reasons.length>0,version:6};
}
const logisticsSteps = new Set(['packaging', 'shipping']);
export function consultationProgress(piece, { includeLogistics = false, routeMode } = {}) {
  const steps=Array.isArray(piece.route_steps) ? piece.route_steps : [];
  const completed=Array.isArray(piece.completed_steps) ? piece.completed_steps : [];
  const route = steps.map(canonicalStep).filter(Boolean);
  const productive = route.filter(step => step !== 'separation' && !logisticsSteps.has(step));
  const required_steps = [...new Set(routeMode
    ? routeMode === 'extended' && productive.length ? [...productive, 'separation', 'packaging'] : productive
    : route.filter(step => includeLogistics || !logisticsSteps.has(step)))];
  const done=new Set(completed.map(canonicalStep));
  const pending_steps=required_steps.filter(s=>!done.has(s));
  return {required_steps,pending_steps,state:piece.is_blocked===true ? 'blocked' : !required_steps.length ? 'unknown' : pending_steps.length ? 'pending' : 'completed'};
}
export function decorateConsultationPieces(pieces) {
  const unique=new Map();
  for (const piece of pieces) {
    if (!piece.id || piece.is_active!==true || excludedStatuses.has(normalize(piece.status).trim())) continue;
    const classification=classifyConsultationPiece(piece),progress=consultationProgress(piece);
    unique.set(piece.id,{...piece,classification,progress,
      needs_review:classification.needs_review || progress.state==='unknown' || !positive(piece.quantity),
      counted_quantity:positive(piece.quantity) ? Number(piece.quantity) : 0,
      is_replacement:piece.is_replacement===true,
    });
  }
  return [...unique.values()].sort((a,b)=>String(a.traceability_code || '').localeCompare(String(b.traceability_code || '')) || a.id.localeCompare(b.id));
}
const special=row=>row.classification.categories.length>0;
const matchCategory=(row,code)=>code==='all' || (code==='special' && special(row)) ||
  (code==='large' && row.classification.categories.some(tag=>['painel_grande','dimensao_especial'].includes(tag))) || row.classification.categories.includes(code);

// Loaded snapshots are immutable. Cache only projections of their row array;
// replacement snapshots naturally invalidate these entries and WeakMap lets
// expired query data go. No user/sector data is keyed by a display lot number.
const preparedRows = new WeakMap();
const searchRows = new WeakMap();
const EMPTY_ROWS = [];
function prepare(rows) {
  let prepared = preparedRows.get(rows);
  if (prepared) return prepared;
  const groups = Object.fromEntries(['original','replacement'].map(population => [population, {
    rows: [], summary: { quantity:0,records:0,special_quantity:0,special_pending_quantity:0,
      review_records:0,invalid_quantity_records:0,categories:Object.fromEntries(CONSULTATION_CATEGORIES.map(([code])=>[code,0])) },
  }]));
  for (const row of rows) {
    const group = groups[row.is_replacement ? 'replacement' : 'original'], summary=group.summary;
    group.rows.push(row); summary.records+=1; summary.quantity+=row.counted_quantity;
    if (special(row)) {
      summary.special_quantity+=row.counted_quantity;
      if (row.progress.state!=='completed') summary.special_pending_quantity+=row.counted_quantity;
    }
    if (row.needs_review) summary.review_records+=1;
    if (!positive(row.quantity)) summary.invalid_quantity_records+=1;
    for (const [code] of CONSULTATION_CATEGORIES) if (matchCategory(row,code)) summary.categories[code]+=row.counted_quantity;
  }
  for (const group of Object.values(groups)) {
    group.summary.original_quantity=groups.original.summary.quantity;
    group.summary.replacement_quantity=groups.replacement.summary.quantity;
  }
  prepared={groups,filters:new Map()}; preparedRows.set(rows,prepared); return prepared;
}
function searchable(row) {
  let value=searchRows.get(row);
  if (!value) { value={}; searchRows.set(row,value); }
  return value;
}

// Both the screen and the PDF use this complete filtered population, before pagination.
export function filterConsultationRows(snapshot,{category='all',status='all',population='original',measureSearch='',descriptionSearch=''}={}) {
  const prepared=prepare(snapshot?.rows || EMPTY_ROWS);
  const key=JSON.stringify([category,status,population,measureSearch,descriptionSearch]);
  if (prepared.filters.has(key)) return prepared.filters.get(key);
  const measurements = parsePieceMeasureSearch(measureSearch);
  const descriptionTerms = normalize(descriptionSearch).trim().split(/\s+/).filter(Boolean);
  const result=prepared.groups[population==='replacement'?'replacement':'original'].rows.filter(row=>matchCategory(row,category) &&
    measurements && (!measurements.values.length || matchesPieceMeasureSequence(searchable(row).measures ??= consultationMeasureSequence(row), measurements)) &&
    (!descriptionTerms.length || descriptionTerms.every(term => (searchable(row).text ??= normalize(`${row.piece_name || ''} ${row.description || ''} ${row.source_description || ''}`)).includes(term))) &&
    (status==='all' || (status==='review' && row.needs_review) ||
      (status==='pending' && row.progress.state!=='completed') || row.progress.state===status));
  if (prepared.filters.size>=4) prepared.filters.delete(prepared.filters.keys().next().value);
  prepared.filters.set(key,result); return result;
}

export function buildConsultationView(snapshot,{category='all',status='all',population='original',measureSearch='',descriptionSearch='',page=1,pageSize=50}={}) {
  if (!snapshot?.found) return snapshot;
  const prepared=prepare(snapshot.rows || EMPTY_ROWS);
  const sum=items=>items.reduce((total,row)=>total+row.counted_quantity,0);
  const filtered=filterConsultationRows(snapshot,{category,status,population,measureSearch,descriptionSearch});
  const size=Math.max(1,Math.min(100,Number(pageSize)||50));
  const current=Math.max(1,Math.min(Math.ceil(filtered.length/size)||1,Math.floor(Number(page)||1)));
  return {...snapshot,population,page:current,page_size:size,
    summary:prepared.groups[population==='replacement'?'replacement':'original'].summary,
    filtered_records:filtered.length,filtered_quantity:sum(filtered),rows:filtered.slice((current-1)*size,current*size)};
}



