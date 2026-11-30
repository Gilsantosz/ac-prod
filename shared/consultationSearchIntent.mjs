// A bounded, dependency-free read/navigation grammar shared with the Copilot
// Worker. It never resolves display codes into UUIDs or performs a mutation.
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pergunta que pede análise (ordenar, comparar, explicar, priorizar) e não só
 * localizar um registro. Com os dados da operação ligados, ela vai para o agente,
 * que cruza as pesquisas do sistema; a busca fixa só listaria os registros.
 */
export function asksForAnalysis(question) {
  const text = normalize(question);
  return /\bmais (atrasad|lent|critic|urgent|antig|parad|demorad|problemat|atras)/.test(text)
    || /\bmenos (avancad|adiantad|progress|conclu|produt)/.test(text)
    || /\b(por que|porque|por qual motivo|qual (o )?motivo|qual (a )?causa|explique|explica)\b/.test(text)
    || /\b(compar\w*|ranking|prioriz\w*|priorid\w*|pior(es)?|tendencia|risco|gargal\w*|recomend\w*|sugest\w*|plano de acao|analis\w*|diagnost\w*)\b/.test(text)
    || /\b(o que|quanto|quantas? pecas?) (ainda )?falta/.test(text)
    || /\b(acab|termin|conclu|fic|sai|entreg)\w*( \w+)? (primeiro|antes|logo|mais rapido|mais cedo)\b/.test(text)
    || /\b(qual|quais) (deles|delas|desses|dessas|destes|destas)\b/.test(text);
}
export const isConsultationLoadCode = value => typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,59}$/u.test(value) && value === value.trim();
const categories = [
  ['tamburato', /\btamburatos?\b/], ['sorrento', /\bsorrentos?\b/], ['pivotante', /\bpivotantes?\b/],
  ['gallardo', /\bgallardos?\b/], ['maranello', /\bmarane(?:l|ll)os?\b|\bmaranh(?:ao|oes|elos?)\b/], ['regua', /\breguas?\b/],
  // "painel PaiLeo editável" é Painel Edi, não PaiLeo (mesma regra das categorias da consulta).
  ['paileo', /\bpaileos?\b(?!\s+edi(?:t|tave(?:l|is))?\b)/], ['painel_edi', /\b(?:paine(?:l|is)\s+(?:paileos?\s+)?|paileos?\s+)edi(?:t|tave(?:l|is))?\b/], ['mao_amiga', /\bmao\s+amiga\b/], ['filete_miranda', /\bfiletes?\s+miranda\b/],
  ['large', /(?:acima|maior(?:es)?|mais)\s+(?:de|que)\s*1[.,]?200\s*(?:mm|milimetros)?/],
  ['joinery', /\bmarcenaria(?:\s+especial)?\b|\bmao\s+francesa\b/], ['special', /\b(?:pecas?\s+)?especiais\b/],
];
const filterKeys = new Set(['pieceSearch','category','status','population','view']);
const allowedCategories = new Set(['all', ...categories.map(([key]) => key)]);
const allowedStatus = new Set(['all','pending','completed','blocked','review']);
const supported = {
  searchMode: value => ['lot','order','barcode','load','piece'].includes(value),
  searchText: value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && !/[\u0000-\u001f]/.test(value),
  pieceSearch: value => typeof value === 'string' && value.length <= 180 && !/[\u0000-\u001f]/.test(value),
  category: value => allowedCategories.has(value), status: value => allowedStatus.has(value),
  population: value => ['original','replacement'].includes(value), view: value => ['missing','all'].includes(value),
};
export function sanitizeConsultationSearch(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const result = {};
  if (input.kind === 'load' ? isConsultationLoadCode(input.id) : ['general_lot','lot','order','piece'].includes(input.kind) && UUID.test(input.id || '')) { result.kind = input.kind; result.id = input.id; }
  for (const [key, validate] of Object.entries(supported)) if (validate(input[key])) result[key] = input[key];
  if (!result.kind && (!result.searchMode || !result.searchText)) { delete result.searchMode; delete result.searchText; }
  return result;
}
export function consultationSearchHref(input = {}) {
  const params = sanitizeConsultationSearch(input);
  return `/consulta-pedidos${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`;
}
export function isConsultationSearchHref(value) {
  if (typeof value !== 'string' || !/^\/consulta-pedidos(?:\?|$)/.test(value)) return false;
  try {
    const url = new URL(value, 'https://leoflow.net');
    if (url.origin !== 'https://leoflow.net' || url.hash || url.pathname !== '/consulta-pedidos') return false;
    const params = Object.fromEntries(url.searchParams);
    if (url.searchParams.size !== Object.keys(params).length || Object.keys(params).some(key => !['kind','id',...Object.keys(supported)].includes(key))) return false;
    const safe = sanitizeConsultationSearch(params);
    return Object.keys(params).every(key => params[key] === safe[key]);
  } catch { return false; }
}
function extractTarget(text) {
  // "N" belongs to codes such as N00123. Consume it as a number label only
  // with an ordinal/dot, whitespace, or the explicit word "número".
  const generic = '(?:n\\.\\s*[º°]\\s*|n[º°.]\\s*|n\\s+|n[uú]mero\\s*)?\\s*[:#]?\\s*([a-z0-9]+(?:[._/-][a-z0-9]+)*)';
  // A/B (or A e B) before another identifier describes machining sides. Do
  // not mistake that UI descriptor for a program code or eat its N prefix.
  const machiningSide = '(?:\\s+(?:(?:dos?\\s+)?lados?\\s*)?(?:a\\s*(?:/|e)\\s*b|a|b)(?=\\s+[a-z0-9]))?';
  const patterns = [
    ['lot', '\\b(?:lote\\s+geral|pedido\\s+geral|carga)\\s*'],
    ['order', '\\bpedido\\s*'],
    ['lot', '\\blote\\s*(?!(?:geral|do|de|com|e|ou)\\b)'],
    ['barcode', '\\b(?:c[oó]digo\\s+de\\s+barras|rastreabilidade|barcode|etiqueta|c[oó]digo\\s+da\\s+pe[cç]a|c[oó]digo)\\s*'],
    ['barcode', '\\b(?:c[oó]digo(?:\\s+de)?\\s+usinagem|programa(?:\\s+de\\s+usinagem)?|usinagem|item)' + machiningSide + '\\s*'],
    ['barcode', '\\bpe[cç]a\\s*'],
  ];
  const targets = [];
  for (const [searchMode, pattern] of patterns) for (const match of text.matchAll(new RegExp(pattern + generic, 'gi'))) {
    const searchText = match[1].replace(/[.,;!?]+$/, '');
    if (!searchText || searchText.length > 80 || !/\d|[._/-]/.test(searchText)) continue;
    if (/^a\/b$/i.test(searchText) && /^(?:programa\s+de\s+)?usinagem\s+a\/b$/i.test(match[0].trim())) continue;
    targets.push({ searchMode, searchText, span:match[0], index:match.index });
  }
  // The last explicit identifier wins, including two labels of the same kind.
  // A specific label ("pedido geral") wins over its shorter overlapping label.
  targets.sort((a,b) => b.index - a.index || b.span.length - a.span.length);
  if (targets.length) return targets[0];
  return /^[0-9]{8}$/.test(text) ? {searchMode:'barcode',searchText:text,span:text,index:0} : null;
}
const measureSequence = '\\d+(?:[.,]\\d+)?\\s*(?:mm\\s*)?(?:[x×]\\s*\\d+(?:[.,]\\d+)?\\s*(?:mm\\s*)?){1,7}';
function extractMeasure(text, target) {
  // The explicit label also permits the compact chat form "medida2600x120".
  const spokenSequence = measureSequence.replace('[x×]', '(?:[x×]|por)');
  const end = '(?![\\p{L}\\d.,])(?!\\s*[x×])';
  const labeled = new RegExp('\\b(?:medidas?|dimens[oõ]es|filtro)\\s*(?:[:=]|de\\b)?\\s*(' + spokenSequence + ')' + end, 'giu');
  const connected = new RegExp('\\b(?:de|com)\\s*(' + measureSequence + ')' + end, 'giu');
  const raw = new RegExp('(?<![\\p{L}\\d.,])(' + measureSequence + ')' + end, 'giu');
  for (const match of [...text.matchAll(labeled), ...text.matchAll(connected), ...text.matchAll(raw)]) {
    const span = match[1].trim();
    const index = match.index + match[0].indexOf(match[1]);
    if (target && index >= target.index && index < target.index + target.span.length) continue;
    const tokens = span.replace(/mm/gi,'').split(/[x×]|por/i).map(token => token.trim().replace(',','.'));
    if (tokens.some(token => !/^\d+(?:\.\d+)?$/.test(token) || Number(token) <= 0 || Number(token) > 100000)) continue;
    // A trailing mm closes the last dimension in the page's shared grammar;
    // without it, 120 is a progressive prefix and could match 1200.
    return {span, descriptionSpan:match[0].trim(), value:tokens.map(token => String(Number(token))).join('x') + 'mm'};
  }
  return null;
}
function description(text) {
  const explicit = text.match(/\b(?:descri[cç][aã]o|nome)\s*(?:[:=]|para\b|por\b)?\s*["“]?(.+?)(?=["”]|\s+(?:no|do|na|da)\s+(?:lote|pedido)|$)/i)?.[1];
  const quoted = text.match(/["“]([^"”]{1,140})["”]/)?.[1];
  if (explicit || quoted) return (explicit || quoted).trim();
  const product = text.match(/\b(?:prateleira|pra|prat|painel|pan|porta|frente|lateral|fundo|base|tampo|m[aã]o\s+francesa)\b.*$/i)?.[0];
  return product?.replace(/\b(?:do|no|da|na)\s+(?:lote|pedido)\b.*$/i, '').replace(/\b(?:pendentes?|conclu[ií]das?|bloqueadas?|originais|reposi[cç][aã]o|faltantes?)\b.*$/i,'').trim() || '';
}
/** Todos os tipos citados ("pivotante e porta maranelo"); "marcenaria"/"especiais" só quando nenhum tipo específico foi citado. */
export function consultationCategoriesIn(question) {
  const normalized = normalize(question);
  const keys = categories.filter(([, pattern]) => pattern.test(normalized)).map(([key]) => key);
  const specific = keys.filter(key => !['special', 'joinery'].includes(key));
  return specific.length ? specific : keys.filter(key => key === 'joinery').concat(keys.includes('joinery') ? [] : keys);
}
/** Remove os nomes de tipo e palavras vazias do texto livre: "porta maranhão" → "porta". */
export function stripConsultationCategoryTerms(text) {
  let normalized = normalize(text);
  for (const [, pattern] of categories) normalized = normalized.replace(new RegExp(pattern.source, 'g'), ' ');
  return normalized.replace(/\b(?:pecas?|que|estao|esta|na|no|nas|nos|da|do|de|em|e|com|as|os|a|o|tem|ha|quais|quantas?|quantos?)\b/g, ' ').replace(/\s+/g, ' ').trim();
}
export function parseConsultationQuestion(question, { context = null } = {}) {
  const text = String(question || '').trim();
  if (!text || text.length > 4000 || /\b(?:exclu\w*|delet\w*|cancele|cancelar|remov\w*|aplique|aplicar|confirme|confirmar|grave|gravar|salve|salvar|envie|enviar|agende|agendar|imprima|imprimir|exporte|exportar|gere|gerar|baixe|baixar|dar\s+baixa|concluir|conclua|finalizar|finalize|encerre|encerrar)\b/.test(normalize(text))) return null;
  const normalized = normalize(text);
  const freshSearch = /\b(?:outra|nova)\s+(?:busca|consulta|pesquisa)\b|\b(?:buscar|busque|consultar|consulte|pesquisar|pesquise)\s+(?:em\s+)?outr[oa]\s+(?:lote|pedido|codigo|carga)\b|\b(?:outro|outra)\s+(?:lote|pedido|codigo|carga)\b|\b(?:comecar|comece|iniciar|inicie)\s+de\s+novo\b/.test(normalized);
  const clearFilters = /\btodas\s+as\s+pecas\b|\bsem\s+filtros\b|\b(?:limpar|limpe|zerar|zere)\s+(?:os\s+)?filtros\b/.test(normalized);
  const safeContext = sanitizeConsultationSearch(context || {});
  const prior = freshSearch ? {} : clearFilters ? Object.fromEntries(Object.entries(safeContext).filter(([key]) => !filterKeys.has(key))) : safeContext;
  const help = /(?:como|formas?|tipos?|opcoes)\s+(?:de\s+)?(?:buscar|busca|consultar|pesquisar)|como\s+(?:posso\s+)?(?:buscar|consultar|pesquisar)/.test(normalized)
    && /consulta|lotes?|pedidos?|pecas?|medidas|usinagem/.test(normalized);
  let target = extractTarget(text);
  const measure = extractMeasure(text, target);
  const measureText = target ? text.slice(0,target.index) + text.slice(target.index + target.span.length) : text;
  const invalidMeasure = !measure && /\b(?:medidas?|dimens[oõ]es|filtro)\s*(?:[:=]|de\b)?\s*\d[\d.,\s]*(?:mm\s*)?(?:[x×]|por)|(?<![\p{L}\d.,])\d[\d.,\s]*(?:mm\s*)?[x×]/iu.test(measureText);
  // A bare code is unambiguous as a follow-up only when a previous search
  // already supplied its kind. Preserve its case and leading zeroes.
  const dimensionLike = /^(?:medidas?|dimens[oõ]es|filtro)?\s*[:=]?\s*\d[\d.,\s]*(?:mm\s*)?(?:[x×]|por)/i.test(text);
  if ((!target || target.searchText === text) && !measure && !invalidMeasure && !dimensionLike && prior.searchMode && /^[a-z0-9]+(?:[._/-][a-z0-9]+)*$/i.test(text) && text.length <= 80 && /\d|[._/-]/.test(text)) {
    target = {searchMode:prior.searchMode,searchText:text,span:text,index:0};
  }
  const matches = categories.filter(([,pattern]) => pattern.test(normalized));
  // Specific product filters already belong to joinery/special; keep the
  // requested product instead of interpreting those umbrella words as OR.
  const category = matches.find(([key]) => !['special','joinery'].includes(key))?.[0] || matches[0]?.[0];
  const missing = /\bfaltantes?\b.*\b(?:csv|arquivo|conciliacao|relatorio)\b|\b(?:csv|arquivo|conciliacao)\b.*\bfaltantes?\b/.test(normalized);
  const population = /\breposic(?:ao|oes)\b/.test(normalized) ? 'replacement' : /\boriginais\b/.test(normalized) ? 'original' : null;
  const status = /\b(?:nao\s+concluidas?|pendentes?)\b/.test(normalized) ? 'pending'
    : /\b(?:concluidas?|finalizadas?|completas?)\b/.test(normalized) ? 'completed'
      : /\bbloqueadas?\b/.test(normalized) ? 'blocked' : /\brevisar\b|dados\s+(?:a\s+)?revisar/.test(normalized) ? 'review' : null;
  const clean = target ? text.slice(0,target.index) + text.slice(target.index + target.span.length) : text;
  const rawDescription = description(clean);
  const desc = (measure ? rawDescription.replace(measure.descriptionSpan,'') : rawDescription).trim().replace(/(?:\b(?:no|do|na|da|em|com|de)\s*)+$/i,'').trim();
  const explicitPage = /consulta\s+(?:de\s+)?lotes?(?:\s+e\s+pedidos?)?|consulta\s+(?:de\s+)?pedidos?/.test(normalized);
  if (!help && !explicitPage && /\b(?:produtividade|oee|capacidade|ferias|absenteismo)\b/.test(normalized)) return null;
  const readVerb = /\b(?:buscar|busque|procure|pesquisar|pesquise|consultar|consulte|abrir|abra|mostrar|mostre|listar|liste|ver|encontr\w*|localiz\w*|filtr\w*|pecas?|codigo|usinagem|item|etiqueta)\b/.test(normalized);
  const lookupMention = readVerb && /\b(?:lote|pedido|carga|codigo|rastreabilidade|usinagem|item)\b/.test(normalized);
  const bareTarget = target && !text.replace(target.span, '').trim();
  const explicitLookup = target && /^(?:(?:e|no|do|na|da|corrigindo|correcao)\s+)?(?:na\s+verdade\s+)?(?:o\s+|a\s+)?(?:pedido|lote|carga|c[oó]digo|rastreabilidade|barcode|item|pe[cç]a|usinagem|programa)/i.test(text);
  const targetQuestion = target && /\b(?:situacao|status|medidas?)\b/.test(normalized);
  const negationText = normalized.replace(/\bnao\s+concluidas?\b/g,'');
  const negatedFilter = [...negationText.matchAll(/\b(?:nao|sem|exceto|menos)\s+([a-z0-9]+(?:\s+[a-z0-9]+){0,5})/g)].some(([,clause]) => /\b(?:bloqueadas?|pendentes?|concluidas?|finalizadas?|completas?|originais|reposic(?:ao|oes)|faltantes?|revisar)\b/.test(clause) || categories.some(([,pattern]) => pattern.test(clause)));
  const clarification = invalidMeasure
    ? 'A medida informada está incompleta ou inválida. Informe todas as dimensões, por exemplo 2600x120 mm. O filtro anterior não foi reaplicado e nenhuma consulta foi executada.'
    : negatedFilter ? 'A exclusão ou negação desse filtro precisa ser esclarecida. Informe os filtros que deseja incluir; nenhuma consulta foi executada.' : null;
  if (!help && !target && !measure && !desc && !category && !missing && !population && !status && !explicitPage && !lookupMention && !freshSearch && !clearFilters && !clarification) return null;
  // Avoid stealing unrelated operational questions about totals, metrics,
  // vacation scheduling, orders in a load, etc. from their existing handlers.
  const descriptionFollowup = desc && !/^(?:qual|quais|como|quando|onde|por\s+que|porque|quanto|quanta)\b/.test(normalized);
  if (!help && !explicitPage && !measure && !category && !missing && !population && !status && !descriptionFollowup && !bareTarget && !explicitLookup && !targetQuestion && !freshSearch && !clearFilters && !clarification
    && !readVerb && !/^[0-9]{8}$/.test(text)) return null;
  // An incomplete explicit lookup must ask for its identifier instead of
  // silently reusing a previous lot/order/code of a different search.
  const incompleteLookup = !target && lookupMention && !measure && !desc && !category && !missing && !population && !status;
  const base = incompleteLookup ? {} : target ? Object.fromEntries(Object.entries(prior).filter(([key]) => filterKeys.has(key))) : prior;
  const priorMeasure = extractMeasure(base.pieceSearch || '');
  const priorDescription = (priorMeasure ? base.pieceSearch.replace(priorMeasure.span,'') : base.pieceSearch || '').trim();
  let request = sanitizeConsultationSearch({ ...base, ...(target || {}),
    ...(measure || desc ? {pieceSearch:[desc || priorDescription,measure?.value || priorMeasure?.value].filter(Boolean).join(' ').slice(0,180)} : {}),
    ...(category ? {category} : {}), ...(status ? {status} : {}), ...(population ? {population} : {}), ...(missing ? {view:'missing'} : {}),
  });
  if (clarification) request = Object.fromEntries(Object.entries(request).filter(([key]) => !filterKeys.has(key)));
  const hasTarget = Boolean(request.kind || request.searchText);
  return { type:'consultation_search', request, help, requiresTarget:!help && !hasTarget, ...(clarification ? {clarification} : {}),
    filters:Object.fromEntries(Object.entries(request).filter(([key]) => filterKeys.has(key))),
    label: target ? `${target.searchMode === 'lot' ? 'Lote' : target.searchMode === 'order' ? 'Pedido' : 'Peça / usinagem'} ${target.searchText}` : 'Consulta de Lotes e Pedidos' };
}
export function consultationIntentFromHistory(question, history = []) {
  let context = null;
  for (const message of history.slice(-10)) if (message?.role === 'user') {
    const previous = parseConsultationQuestion(message.content, { context });
    // Filters can arrive before the target. Any unrelated user turn breaks
    // the search chain; assistant text can never introduce an identifier.
    context = previous && !previous.help ? previous.request : null;
  }
  return parseConsultationQuestion(question, { context });
}
export function consultationNavigationAnswer(intent) {
  if (intent.clarification) return {content:intent.clarification,actions:[],mode:'consultation_navigation',consultationRequest:intent.request};
  const content = intent.help
    ? 'Na Consulta de Lotes e Pedidos você pode buscar lote, carga, lote do pedido, número do pedido, código de barras/rastreabilidade e programa de usinagem dos lados A/B. Dentro do lote, combine descrição abreviada e medidas como 500x150,75. Também pode filtrar tipo de peça, situação, originais/reposições e faltantes documentados no CSV. Informe o lote, pedido ou código para abrir a consulta filtrada.'
    : intent.requiresTarget
      ? 'Informe o lote, pedido ou código de rastreabilidade/usinagem para consultar as peças com os filtros solicitados. Você também pode abrir um lote e aplicar os filtros na própria consulta.'
      : `Preparei a consulta de ${intent.label}. Abra para conferir os registros autorizados e os filtros solicitados. Se houver códigos semelhantes, escolha o registro correto na lista; nenhum vínculo foi presumido.`;
  const path = consultationSearchHref(intent.request);
  return {content,actions:[{label:'Abrir consulta filtrada',path}],mode:'consultation_navigation',consultationRequest:intent.request};
}

/**
 * Pergunta ou pedido em linguagem natural (interrogação, "quantas…", "me diga…",
 * "a peça já passou…"), em oposição a um comando de busca ("lote 16081",
 * "buscar peça 00012345", "pendentes no pedido 55").
 */
export function isNaturalQuestion(question) {
  const text = normalize(question);
  return text.includes('?')
    || /\b(qual|quais|quanto|quanta|quantos|quantas|quem|quando|onde|aonde|como|cade|porque|por que|o que|que dia|que horas)\b/.test(text)
    || /\b(me (diga|diz|fala|fale|informe|informa|explica|explique|conta|ajude|ajuda|passa|passe|de)|preciso|quero|queria|gostaria|pode|poderia|consegue|voce|vc|sera|tem como|saber)\b/.test(text)
    || /^(e )?(tem|ha|existe\w*|ja|esta|estao|foi|foram|falta|faltam)\b/.test(text)
    || /\b(situacao|status|andamento|resumo|detalhes?|informac\w*|historico|medidas? d[aeo]s?)\b/.test(text)
    || /\b(ja (foi|foram|passou|passaram|saiu|ficou|esta)|foi (produzid|embalad|expedid|cortad|bipad|coletad)\w*|passou por|ainda (falta|nao))\b/.test(text);
}

const GREETING = /^(oi|ola|bom dia|boa tarde|boa noite|obrigad\w*|valeu)\b[\s,.!:;-]*/;
const NAVIGATION = /^(abrir|abra|abre|ir para|va para|me leve)\b|^onde fica (a |o )?(tela|pagina|aba|menu|opcao|botao)\b|^como (eu )?(registr|lanc|fac|faz|uso|usar|abr)/;

/**
 * Com um setor aberto, decide quem responde: o agente (IA com as pesquisas do
 * sistema) ou os atalhos locais (grátis, instantâneos e exatos). Toda pergunta em
 * linguagem natural vai ao agente; o atalho fica para comando de busca com alvo
 * concreto, medidas de uma peça por código, esclarecimento de filtro, cumprimento
 * e navegação.
 */
export function routeToAgent(question, history = []) {
  if (asksForAnalysis(question)) return true;
  const greeted = normalize(question);
  const text = greeted.replace(GREETING, '');
  if (!text || (text !== greeted && /^(tudo bem|tudo bom|copilot\w*|pessoal)?[\s?!.]*$/.test(text))) return false;
  if (NAVIGATION.test(text)) return false;
  const intent = history.length ? consultationIntentFromHistory(question, history) : parseConsultationQuestion(question);
  // Filtro inválido pede esclarecimento; medidas/material de uma peça por código têm
  // resposta exata e grátis na própria consulta.
  if (intent?.clarification) return false;
  if (intent && !intent.requiresTarget && intent.request?.searchMode === 'barcode' && !intent.request.kind
    && /\b(medidas?|espessura|comprimento|largura|dimens\w*|tamanho|material)\b/.test(text)) return false;
  if (isNaturalQuestion(text)) return true;
  if (intent) {
    if (!(intent.requiresTarget || intent.help)) return false;
    // Filtro de peça (medida, descrição) sem lote/pedido: o atalho pede o alvo, sem
    // reaproveitar contexto antigo. Perguntas sem alvo e sem esse filtro vão ao agente.
    return !(intent.request?.pieceSearch || intent.request?.measure);
  }
  return true;
}
