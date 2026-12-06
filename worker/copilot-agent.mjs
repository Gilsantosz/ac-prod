// Agente do Copilot: o modelo escolhe e combina as pesquisas do sistema
// (ferramentas) em vez de depender só das regras fixas de intenção.
// Toda ferramenta usa o JWT do usuário (RLS) e o setor selecionado; nenhuma grava dados.
import { callModel } from './copilot-models.mjs';
import { lookupPiece, describePiece } from './copilot-pieces.mjs';
import { CATALOG, OPERATORS, buildCatalogQuery } from './copilot-catalog.mjs';
import { crossComposition, openPiece } from './copilot-composition.mjs';
import { prepareLabels } from './copilot-labels.mjs';
import { planVacations } from './copilot-vacations.mjs';
import { UNAVAILABLE, buildFunctionQuery, describeFound, discover, redact } from './copilot-discovery.mjs';

const DATABASE = 'https://srv2241651.hstgr.cloud';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_STEPS = 8;
const GROUP_PAGE = 1000; // limite de linhas por pedido no PostgREST
const GROUP_MAX_ROWS = 5000;
// Vai junto de um resultado vazio: sem isto o modelo desiste antes de procurar a função da tela.
const EMPTY_HINT = 'Nada nesta consulta. Antes de responder, chame descobrir_sistema com termos do assunto e use a função que a tela do sistema usa. Não cite nomes técnicos na resposta.';
const MAX_TOOL_CALLS_PER_STEP = 3;
const MAX_TOOL_RESULT = 6000;

export const TOOLS = [
  { type: 'function', function: {
    name: 'consultar_dados',
    description: 'Lê linhas de uma tabela do catálogo (ou achada com descobrir_sistema) com filtros, ordem e limite; devolve as linhas e o total que atende aos filtros.',
    parameters: { type: 'object', properties: {
      tabela: { type: 'string', description: 'Nome da tabela do catálogo ou devolvido por descobrir_sistema.' },
      colunas: { type: 'array', items: { type: 'string' }, description: 'Colunas a ler (opcional; padrão: todas do catálogo).' },
      filtros: { type: 'array', description: 'Até 8 filtros combinados com E.', items: { type: 'object', properties: {
        coluna: { type: 'string' }, operador: { type: 'string', enum: OPERATORS }, valor: { type: 'string', description: 'Valor; para "in" separe por vírgula; para "is" use null/true/false; datas em AAAA-MM-DD.' } }, required: ['coluna', 'operador', 'valor'] } },
      ordenar: { type: 'string', description: 'coluna.asc ou coluna.desc' },
      limite: { type: 'integer', description: 'Máximo de linhas (1 a 200, padrão 50).' },
    }, required: ['tabela'] } } },
  { type: 'function', function: {
    name: 'consultar_producao',
    description: 'Resumo verificado de produção, metas, atingimento, paradas e não conformidades por célula e unidade. Período: dias até hoje, ontem, ou de/ate (até 31 dias; para comparar, chame uma vez por período).',
    parameters: { type: 'object', properties: {
      dias: { type: 'integer', description: 'Dias até hoje (1 a 31; 1 = hoje).' },
      ontem: { type: 'boolean', description: 'Só o dia de ontem.' },
      celula: { type: 'string', description: 'Célula (nome exato, opcional).' },
      de: { type: 'string', description: 'Início AAAA-MM-DD (com ate).' }, ate: { type: 'string', description: 'Fim AAAA-MM-DD.' },
    } } } },
  { type: 'function', function: {
    name: 'buscar_pecas',
    description: 'Busca peças por código (8 dígitos), pedido, lote, descrição ou medidas (ex.: "lateral 500x150 16081"); devolve medidas, material, pedido, lote e etapa atual.',
    parameters: { type: 'object', properties: {
      texto: { type: 'string', description: 'Código, pedido, lote, descrição e/ou medidas.' },
    }, required: ['texto'] } } },
  { type: 'function', function: {
    name: 'ultimas_movimentacoes',
    description: 'Últimas bipagens (hora, célula, operador, peça, lote, pedido, resultado) e últimos apontamentos de produção. Para "última coleta", "quem bipou por último", "a coleta está parada?".',
    parameters: { type: 'object', properties: {
      celula: { type: 'string', description: 'Nome exato da célula para filtrar (opcional).' },
      quantidade: { type: 'integer', description: 'Registros de cada tipo (1 a 20, padrão 10).' },
    } } } },
  { type: 'function', function: {
    name: 'montar_grafico',
    description: 'Gráfico abaixo da resposta (até 3) com dados já consultados: "bars" compara quantidades; "progress" mostra percentuais 0–100.',
    parameters: { type: 'object', properties: {
      tipo: { type: 'string', enum: ['bars', 'progress'] },
      titulo: { type: 'string', description: 'Título curto.' },
      unidade: { type: 'string', description: 'Unidade dos valores (peças, min, m, %).' },
      itens: { type: 'array', description: 'Até 12 itens.', items: { type: 'object', properties: {
        rotulo: { type: 'string' }, valor: { type: 'number' }, detalhe: { type: 'string' },
        cor: { type: 'string', enum: ['green', 'amber', 'red', 'blue', 'slate'] } }, required: ['rotulo', 'valor'] } },
    }, required: ['tipo', 'titulo', 'itens'] } } },
  { type: 'function', function: {
    name: 'listar_lotes_em_andamento',
    description: 'Lotes gerais em andamento com progresso (peças, concluídas, pendentes, faltantes documentadas, %, data de criação). Para lotes atrasados, quase prontos ou situação geral.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
    name: 'cruzar_lote_pedido_carga',
    description: 'Lote, pedido e/ou carga → pedidos com lote geral, cliente, cargas, peças, concluídas, faltando por etapa, bloqueadas e reposições. Para "o que falta na carga X", "em qual carga está o pedido Y". Anexa botões do lote e da carga.',
    parameters: { type: 'object', properties: { lote: { type: 'string' }, pedido: { type: 'string' }, carga: { type: 'string' } } } } },
  { type: 'function', function: {
    name: 'abrir_peca',
    description: 'Localiza a peça pelo código e anexa o botão do desenho, 3D, roteiro e posição no processo. Para ver, mostrar ou detalhar uma peça.',
    parameters: { type: 'object', properties: { codigo: { type: 'string', description: 'Código de rastreabilidade, usinagem ou etiqueta.' } }, required: ['codigo'] } } },
  { type: 'function', function: {
    name: 'preparar_etiquetas',
    description: 'Anexa o botão de etiquetas (todas, faltantes ou peças escolhidas) e de reposição (refazer peça); o usuário confirma no botão, nada é gravado aqui.',
    parameters: { type: 'object', properties: { lote: { type: 'string' }, pedido: { type: 'string' }, carga: { type: 'string' },
      pecas: { type: 'array', items: { type: 'string' }, description: 'Códigos das peças escolhidas.' }, somente_faltantes: { type: 'boolean' } } } } },
  { type: 'function', function: {
    name: 'planejar_ferias',
    description: 'Abre o gerador de férias do sistema para células e turnos numa janela de datas (só quem tem período aquisitivo elegível; respeita concessão e cobertura). Anexa o botão da proposta para revisão.',
    parameters: { type: 'object', properties: {
      de: { type: 'string', description: 'Início da janela, AAAA-MM-DD.' }, ate: { type: 'string', description: 'Fim da janela, AAAA-MM-DD (até 12 meses).' },
      celulas: { type: 'array', items: { type: 'string' }, description: 'Nomes exatos das células (ex.: Embalagem, Marcenaria).' },
      turnos: { type: 'array', items: { type: 'string' }, description: 'Turnos: 1, 2 ou 3.' } }, required: ['de', 'ate'] } } },
  { type: 'function', function: {
    name: 'descobrir_sistema',
    description: 'Procura, ao vivo, funções das telas (dashboard, desempenho, PCP, conciliação, reposição, relatórios) e tabelas liberadas para o usuário. Use quando o catálogo não responder. Nomes do banco em inglês: busque em inglês e português.',
    parameters: { type: 'object', properties: {
      termos: { type: 'string', description: 'Palavras separadas por espaço, ex.: "ranking performance operator desempenho" ou "import conciliation pcp csv".' },
    }, required: ['termos'] } } },
  { type: 'function', function: {
    name: 'consultar_funcao',
    description: 'Executa (só leitura) uma função achada com descobrir_sistema, com os parâmetros de nomes exatos.',
    parameters: { type: 'object', properties: {
      funcao: { type: 'string' },
      parametros: { type: 'string', description: 'JSON com os parâmetros, ex.: {"p_from":"2026-11-01","p_to":"2026-11-30"}; datas em AAAA-MM-DD; listas como array.' },
    }, required: ['funcao'] } } },
  { type: 'function', function: {
    name: 'agrupar_dados',
    description: 'Conta ou soma registros agrupando por até 3 colunas (ex.: reposições por motivo, produção somada por célula). Para totais, rankings e distribuições.',
    parameters: { type: 'object', properties: {
      tabela: { type: 'string' },
      agrupar_por: { type: 'array', items: { type: 'string' } },
      somar: { type: 'string', description: 'Coluna numérica a somar (opcional; sem ela, apenas conta).' },
      filtros: { type: 'array', items: { type: 'object', properties: {
        coluna: { type: 'string' }, operador: { type: 'string', enum: OPERATORS }, valor: { type: 'string', description: 'Valor; para "in" separe por vírgula.' } }, required: ['coluna', 'operador', 'valor'] } },
    }, required: ['tabela', 'agrupar_por'] } } },
];

const truncate = (value) => {
  const text = JSON.stringify(value);
  return text.length > MAX_TOOL_RESULT ? `${text.slice(0, MAX_TOOL_RESULT)}…(resultado truncado)` : text;
};
const scoped = (headers, sectorId) => ({ ...headers, 'x-client-info': `acprod-workspace/1/${sectorId}` });

// Horários convertidos no servidor: o modelo erra conta de fuso (testado: 02:07 UTC
// virou "20:07"). Cada timestamp ganha um campo *_brasilia pronto para exibir.
const BRT = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
export function withBrasiliaTimes(rows) {
  if (!Array.isArray(rows)) return rows;
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const out = { ...row };
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'string' && TIMESTAMP.test(value) && /(_at|_em)$/.test(key)) {
        const date = new Date(value);
        if (!Number.isNaN(date.getTime())) out[`${key}_brasilia`] = BRT.format(date).replace(',', '');
      }
    }
    return out;
  });
}

async function listOngoingLots({ sectorId, headers, fetcher }) {
  // Função STABLE: GET mantém a garantia de que as ferramentas só leem.
  const response = await fetcher(`${DATABASE}/rest/v1/rpc/list_order_consultation_lots_v1?p_limit=30`, {
    method: 'GET', headers: scoped(headers, sectorId), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return { erro: 'Lista de lotes indisponível ou sem permissão; não representa zero.' };
  const lots = (await response.json() || []).filter((row) => row?.kind === 'general_lot' && UUID.test(row.id || '')).slice(0, 30);
  if (!lots.length) return { lotes: [] };
  const query = new URLSearchParams({ select: 'id,total_parts,completed_parts,pending_parts,progress_percent,documented_missing_parts',
    id: `in.(${lots.map((lot) => lot.id).join(',')})` });
  const progress = await fetcher(`${DATABASE}/rest/v1/promob_import_batches?${query}`, { headers: scoped(headers, sectorId), signal: AbortSignal.timeout(8000) });
  const rows = progress.ok ? await progress.json() : [];
  const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.id, row]));
  return { lotes: lots.map((lot) => {
    const row = byId.get(lot.id) || {};
    return { lote: lot.code, contexto: lot.context || '', criado_em: lot.created_at, criado_em_brasilia: withBrasiliaTimes([{ created_at: lot.created_at }])[0].created_at_brasilia,
      pecas_total: row.total_parts ?? null, concluidas: row.completed_parts ?? null, pendentes: row.pending_parts ?? null,
      percentual: row.progress_percent ?? null, faltantes_documentadas: row.documented_missing_parts ?? null };
  }), aviso: progress.ok ? '' : 'Progresso indisponível; percentuais ausentes não significam zero.' };
}

// As bipagens têm uma política RLS cara por linha (~1 ms): ler "as mais recentes"
// sem janela varre a tabela inteira (7–9 s). A janela cresce só se não achar nada.
const SCAN_WINDOWS_DAYS = [2, 10, 45];

async function latestMovements({ sectorId, headers, fetcher, cell, limit, now = new Date() }) {
  const read = async (table, select, extra = {}) => {
    const query = new URLSearchParams({ select, order: 'created_at.desc', limit: String(limit), ...extra });
    if (cell) query.set(table === 'production_collection_events' ? 'cell_name' : 'cell', `eq.${cell}`);
    const response = await fetcher(`${DATABASE}/rest/v1/${table}?${query}`, {
      headers: scoped(headers, sectorId), signal: AbortSignal.timeout(15000) }); // RLS + setor pedido
    if (!response.ok) return { erro: `${table}: leitura indisponível ou sem permissão; não representa ausência de registros.` };
    const rows = await response.json();
    return Array.isArray(rows) ? withBrasiliaTimes(rows) : { erro: `${table}: resposta inválida.` };
  };
  const scanColumns = 'created_at,occurred_at,cell_name,operator_name_snapshot,station_name,piece_code,lot_code,general_lot_code,order_number,customer_name,status,result_status,final_reason_code';
  const scansPromise = (async () => {
    for (const days of SCAN_WINDOWS_DAYS) {
      const since = new Date(now.getTime() - days * 86400000).toISOString();
      const rows = await read('production_collection_events', scanColumns, { created_at: `gte.${since}` });
      if (!Array.isArray(rows) || rows.length) return { janela_dias: days, linhas: rows };
    }
    return { janela_dias: SCAN_WINDOWS_DAYS.at(-1), linhas: [], aviso: `Nenhuma bipagem nos últimos ${SCAN_WINDOWS_DAYS.at(-1)} dias neste setor.` };
  })();
  const [scans, entries] = await Promise.all([scansPromise,
    read('production_entries', 'created_at,date,hour,shift,cell,realized_quantity,produced,metric_unit,source,entry_mode,is_manual,operator_name_snapshot,lot_code,order_number,approval_status')]);
  return { fuso: 'use os campos *_brasilia (já no horário de Brasília); não converta datas', ultimas_bipagens: scans, ultimos_apontamentos: entries };
}

/** Monta a consulta validando a tabela no catálogo principal ou, fora dele, na descoberta. */
async function tableQuery(args, { headers, fetcher }) {
  const table = String(args.tabela || '');
  if (Object.hasOwn(CATALOG, table)) return buildCatalogQuery(args);
  const found = await discover({ database: DATABASE, headers, fetcher, name: table.slice(0, 63), limit: 1 });
  if (!found) throw new Error(UNAVAILABLE);
  const relation = found.relations.find((item) => item.name === table);
  return buildCatalogQuery(args, relation && { columns: relation.columns.map((column) => column.name) });
}

async function groupRows(args, { headers, fetcher }) {
  const groups = (Array.isArray(args.agrupar_por) ? args.agrupar_por : []).map(String).slice(0, 3);
  if (!groups.length) return { erro: 'Informe ao menos uma coluna em agrupar_por.' };
  const sum = String(args.somar || '').trim();
  const built = await tableQuery({ tabela: args.tabela, filtros: args.filtros, colunas: [...new Set([...groups, ...(sum ? [sum] : [])])] }, { headers, fetcher });
  const totals = new Map(); let read = 0; let total = null;
  for (let offset = 0; offset < GROUP_MAX_ROWS; offset += GROUP_PAGE) {
    built.query.set('limit', String(GROUP_PAGE)); built.query.set('offset', String(offset));
    const response = await fetcher(`${DATABASE}/rest/v1/${built.table}?${built.query}`, {
      headers: { ...headers, ...(offset ? {} : { Prefer: 'count=exact' }) }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return { erro: `${built.table}: consulta indisponível ou sem permissão; não representa zero.` };
    if (!offset) { const count = Number(response.headers.get('Content-Range')?.split('/')[1]); total = Number.isFinite(count) ? count : null; }
    const rows = await response.json();
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      const key = JSON.stringify(groups.map((column) => row[column] ?? null));
      const group = totals.get(key) || { ...Object.fromEntries(groups.map((column) => [column, row[column] ?? null])), registros: 0, ...(sum ? { soma: 0 } : {}) };
      group.registros += 1;
      if (sum) group.soma = Math.round((group.soma + (Number(row[sum]) || 0)) * 1000) / 1000;
      totals.set(key, group);
    }
    read += rows.length;
    if (rows.length < GROUP_PAGE || (total !== null && read >= total)) break;
  }
  const list = [...totals.values()].sort((a, b) => (sum ? b.soma - a.soma : b.registros - a.registros));
  const complete = total === null ? read < GROUP_MAX_ROWS : read >= total;
  return { tabela: built.table, registros_lidos: read, total_que_atende_aos_filtros: total, completo: complete,
    ...(complete ? {} : { aviso: 'Leitura parcial: os totais não representam tudo. Restrinja os filtros.' }),
    ...(read ? {} : { proximo_passo: EMPTY_HINT }),
    grupos_encontrados: list.length, grupos: list.slice(0, 40) };
}

async function callFunction(args, { headers, fetcher }) {
  const name = String(args.funcao || '').slice(0, 63);
  const found = await discover({ database: DATABASE, headers, fetcher, name, limit: 5 });
  if (!found) return { erro: UNAVAILABLE };
  const candidates = found.functions.filter((item) => item.name === name);
  if (!candidates.length) return { erro: `Função não liberada: ${name || '(vazia)'}. Use descobrir_sistema.` };
  let parameters = args.parametros ?? {};
  if (typeof parameters === 'string') {
    try { parameters = parameters.trim() ? JSON.parse(parameters) : {}; } catch { return { erro: 'Parâmetros inválidos: envie um JSON, ex.: {"p_from":"2026-11-01"}.' }; }
  }
  let query = null; let problem = '';
  for (const entry of candidates) { // funções com mesmo nome e parâmetros diferentes
    try { query = buildFunctionQuery(entry, parameters); break; } catch (error) { problem = error.message; }
  }
  if (!query) return { erro: problem };
  // GET: o PostgREST executa em transação somente leitura.
  const response = await fetcher(`${DATABASE}/rest/v1/rpc/${name}?${query}`, { method: 'GET', headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) return { erro: `${name}: consulta indisponível, sem permissão ou parâmetros inválidos; não representa zero.` };
  const data = redact(await response.json());
  return { funcao: name, resultado: Array.isArray(data) ? withBrasiliaTimes(data) : data };
}

/** Executa uma ferramenta e devolve o resultado (objeto). `ctx.onSnapshot` recebe o resumo de produção. */
export async function toolData(name, args, ctx) {
  const { body, profile, headers, fetcher, now, loadSnapshot, onSnapshot } = ctx;
  if (name !== 'montar_grafico' && TOOLS.some((tool) => tool.function.name === name)) ctx.onStep?.(name);
  try {
    if (name === 'consultar_producao') {
      const days = Math.min(31, Math.max(1, Math.round(Number(args.dias) || body.days || 7)));
      const question = args.ontem ? 'ontem' : `ultimos ${days} dias`;
      const range = !args.ontem && (args.de || args.ate) ? { de: String(args.de || args.ate).slice(0, 10), ate: String(args.ate || args.de).slice(0, 10) } : null;
      const snapshot = await loadSnapshot({ ...body, question, days, range, cell: typeof args.celula === 'string' ? args.celula.slice(0, 100) : body.cell },
        profile, headers, fetcher, now);
      onSnapshot?.(snapshot);
      return (snapshot);
    }
    if (name === 'buscar_pecas') {
      const text = String(args.texto || '').trim().slice(0, 120);
      if (!text) return ({ erro: 'Informe o texto de busca.' });
      const found = await lookupPiece({ code: text, sectorId: body.sectorId, headers, fetcher });
      if (!found) return ({ erro: 'Busca de peças indisponível; não significa que a peça não exista.' });
      return ({ busca: text, encontradas: found.rows.length, ha_mais: found.hasMore, pecas: found.rows.map(describePiece) });
    }
    if (name === 'montar_grafico') {
      const items = (Array.isArray(args.itens) ? args.itens : []).slice(0, 12)
        .map((item) => ({ label: String(item?.rotulo ?? '').slice(0, 60), value: Number(item?.valor),
          ...(item?.detalhe ? { hint: String(item.detalhe).slice(0, 40) } : {}), ...(item?.cor ? { tone: item.cor } : {}) }))
        .filter((item) => item.label && Number.isFinite(item.value) && item.value >= 0);
      if (!['bars', 'progress'].includes(args.tipo) || !items.length) return ({ erro: 'Gráfico sem itens válidos.' });
      ctx.onChart?.({ type: args.tipo, title: String(args.titulo || '').slice(0, 80), ...(args.unidade ? { unit: String(args.unidade).slice(0, 12) } : {}), items });
      return ({ ok: true, aviso: 'Gráfico anexado à resposta; não repita todos os números no texto.' });
    }
    if (name === 'consultar_dados') {
      const scope = { headers: scoped(headers, body.sectorId), fetcher };
      let built;
      try { built = await tableQuery(args, scope); } catch (error) { return ({ erro: error.message }); }
      const response = await fetcher(`${DATABASE}/rest/v1/${built.table}?${built.query}`, {
        headers: { ...scope.headers, Prefer: 'count=exact' }, signal: AbortSignal.timeout(10000) });
      if (!response.ok) return ({ erro: `${built.table}: consulta indisponível ou sem permissão; não representa ausência de registros.` });
      const rows = redact(await response.json());
      const total = Number(response.headers.get('Content-Range')?.split('/')[1]);
      return ({ tabela: built.table, total_que_atende_aos_filtros: Number.isFinite(total) ? total : null,
        linhas_devolvidas: Array.isArray(rows) ? rows.length : 0, limite: built.limit,
        ...(Array.isArray(rows) && !rows.length ? { proximo_passo: EMPTY_HINT } : {}), linhas: withBrasiliaTimes(rows) });
    }
    if (name === 'descobrir_sistema') {
      const found = await discover({ database: DATABASE, headers: scoped(headers, body.sectorId), fetcher, terms: String(args.termos || ''), limit: 10 });
      return (found ? describeFound(found) : { erro: UNAVAILABLE });
    }
    if (name === 'cruzar_lote_pedido_carga') {
      try { return (await crossComposition(args, { database: DATABASE, headers: scoped(headers, body.sectorId), fetcher }, ctx.onAction)); }
      catch (error) { return ({ erro: error.message }); }
    }
    if (name === 'abrir_peca') {
      try { return (await openPiece(args, { sectorId: body.sectorId, headers, fetcher }, ctx.onAction)); }
      catch (error) { return ({ erro: error.message }); }
    }
    if (name === 'preparar_etiquetas') {
      try { return (await prepareLabels(args, { database: DATABASE, sectorId: body.sectorId, headers, scopedHeaders: scoped(headers, body.sectorId), fetcher }, ctx.onAction)); }
      catch (error) { return ({ erro: error.message }); }
    }
    if (name === 'planejar_ferias') {
      try { return (planVacations(args, ctx.onAction)); } catch (error) { return ({ erro: error.message }); }
    }
    if (name === 'consultar_funcao') return (await callFunction(args, { headers: scoped(headers, body.sectorId), fetcher }));
    if (name === 'agrupar_dados') {
      try { return (await groupRows(args, { headers: scoped(headers, body.sectorId), fetcher })); }
      catch (error) { return ({ erro: error.message }); }
    }
    if (name === 'listar_lotes_em_andamento') return (await listOngoingLots({ sectorId: body.sectorId, headers, fetcher }));
    if (name === 'ultimas_movimentacoes') {
      const limit = Math.min(20, Math.max(1, Math.round(Number(args.quantidade) || 10)));
      return (await latestMovements({ sectorId: body.sectorId, headers, fetcher, limit, now,
        cell: typeof args.celula === 'string' ? args.celula.trim().slice(0, 100) : '' }));
    }
    return ({ erro: `Ferramenta desconhecida: ${name}.` });
  } catch (error) {
    // Mensagens de HttpError são próprias do sistema (escopo, setor); outras ficam genéricas.
    return ({ erro: error?.status ? error.message : 'Consulta indisponível no momento; não representa zero.' });
  }
}

/** O mesmo resultado, em texto compacto para o modelo (limitado a MAX_TOOL_RESULT). */
export async function runTool(name, args, ctx) { return truncate(await toolData(name, args, ctx)); }

/**
 * Laço do agente: até MAX_STEPS chamadas de modelo, executando as ferramentas
 * pedidas. Sem ferramentas (conversa geral), é uma única chamada.
 */
export async function runAgent({ env, messages, withTools, ctx, now }) {
  const conversation = [...messages];
  let used = { provider: 'cloudflare', model: '' };
  const tools = withTools ? TOOLS : [];
  const evidence = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    const last = step === MAX_STEPS - 1;
    const { reply, provider, model } = await callModel(env, { messages: conversation, tools, toolChoice: last ? 'none' : 'auto', maxTokens: 1600 }, { now });
    used = { provider, model };
    if (!reply.toolCalls.length || !withTools || last) {
      return { content: reply.content, ...used, evidence, conversation, stepLimitHit: last && withTools && evidence.length > 0 && !reply.content };
    }
    const calls = reply.toolCalls.slice(0, MAX_TOOL_CALLS_PER_STEP);
    conversation.push({ role: 'assistant', content: reply.content || '', tool_calls: calls.map((call) => ({
      id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) });
    for (const call of calls) {
      const content = await runTool(call.name, call.arguments, ctx);
      evidence.push(content);
      conversation.push({ role: 'tool', tool_call_id: call.id, content });
    }
  }
  return { content: '', ...used, evidence, conversation, stepLimitHit: true };
}

// ---------------------------------------------------------------------------
// Conferência dos números (sem IA, custo zero)
// Códigos (5+ dígitos: lote, pedido, peça) e percentuais citados na resposta
// precisam existir nos dados das ferramentas, na pergunta ou no histórico.
// Somas e diferenças calculadas a partir dos dados continuam permitidas.
// ---------------------------------------------------------------------------
const digitsIn = (text) => new Set(String(text).match(/\d{5,}/g) || []);
const numbersIn = (text) => (String(text).replace(/(\d)\.(?=\d{3}\b)/g, '$1').replace(/(\d),(\d)/g, '$1.$2')
  .match(/\d+(?:\.\d+)?/g) || []).map(Number);

/**
 * Percentuais calculados a partir dos números que a própria resposta cita e que existem
 * nos dados (ex.: 640 contra 700 = -8,6%; 4 de 7 = 57%; 4 e 3 = 57% e 43% do total).
 * Só números citados entram, para a conta não "achar" qualquer percentual por acaso.
 */
function derivedPercents(answer, values) {
  const known = new Set(values);
  const cited = [...new Set(numbersIn(String(answer).replace(/\d+(?:[.,]\d+)?\s?%/g, '')))].filter((value) => value > 0 && known.has(value)).slice(0, 30);
  const out = [];
  const add = (part, whole) => { if (whole > 0) { const ratio = (part / whole) * 100; out.push(ratio, Math.abs(ratio - 100)); } };
  for (const a of cited) for (const b of cited) {
    add(a, b);
    for (const c of cited) if (c !== b) add(a, b + c);
  }
  return out;
}
export function unsupportedFigures(answer, sources) {
  const source = sources.join('\n');
  const codes = digitsIn(source); const values = numbersIn(source);
  const missing = [];
  for (const code of digitsIn(answer.replace(/\b(?:19|20)\d{2}-\d{2}-\d{2}\b/g, ''))) {
    if (!codes.has(code) && ![...codes].some((known) => known.endsWith(code) || code.endsWith(known))) missing.push(code);
  }
  const percents = String(answer).replace(/(\d),(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?(?=\s?%)/g) || [];
  const derived = derivedPercents(answer, values);
  for (const percent of percents) {
    const value = Number(percent);
    if (!values.some((known) => Math.abs(known - value) <= 1) && !derived.some((known) => Math.abs(known - value) <= 1)) missing.push(`${percent}%`);
  }
  return [...new Set(missing)];
}

/**
 * Sem botão anexado nesta resposta, tira as frases que prometem botões "abaixo"
 * (o modelo às vezes repete o hábito) e a lista de botões que vem logo depois.
 */
export function dropPhantomButtons(content) {
  const lines = String(content || '').split('\n');
  const out = []; let skippingList = false;
  for (const line of lines) {
    const mentions = /bot(?:ão|ões|oes|ao)\b/i.test(line) && /\b(abaixo|dispon[ií]ve(?:l|is)|anexad)/i.test(line);
    if (mentions) {
      const kept = line.split(/(?<=[.!?])\s+/).filter((sentence) => !(/bot(?:ão|ões|oes|ao)\b/i.test(sentence))).join(' ').trim();
      skippingList = !kept && /:\s*\**\s*$/.test(line.trim());
      if (kept && !/^[\s>*_⚙️🔘-]*$/u.test(kept)) out.push(kept);
      continue;
    }
    if (skippingList && /^\s*[-*•]\s+\S.{0,40}$/.test(line)) continue;
    skippingList = false;
    out.push(line);
  }
  return out.join('\n').replace(/(?:\n\s*-{3,}\s*)+\s*$/, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Resposta final do agente, só com o modelo grátis (sem provedor pago de reserva):
 * 1. Sem resposta depois das pesquisas (limite de passos ou texto vazio): uma
 *    chamada extra, sem ferramentas, pede a resposta com o que já foi consultado.
 * 2. Conferência dos números contra os dados; se falhar, o mesmo modelo refaz uma
 *    vez; se continuar sem respaldo, a resposta sai com o aviso "⚠️ Confira".
 * Cota esgotada e erros de acesso sobem como HttpError (o Worker decide o que fazer).
 */
export async function answerWithAgent({ env, messages, withTools, ctx, now }) {
  const context = messages.slice(1).map((message) => message.content || '');
  const check = (result) => (result.evidence.length ? unsupportedFigures(result.content, [...result.evidence, ...context]) : []);
  const followUp = async (result, instruction) => {
    const { reply, provider, model } = await callModel(env, { maxTokens: 1600, toolChoice: 'none', tools: [], messages: [...result.conversation,
      ...(result.content ? [{ role: 'assistant', content: result.content }] : []), { role: 'user', content: instruction }] }, { now });
    return { ...result, content: reply.content || result.content, provider, model };
  };
  let first = await runAgent({ env, messages, withTools, ctx, now });
  let reviewReason = '';
  if (!first.content && first.evidence.length) {
    reviewReason = first.stepLimitHit ? 'limite de passos' : 'resposta vazia';
    first = await followUp(first, 'Responda agora à pergunta original usando somente os dados já consultados acima. Se algo não foi encontrado, diga o que faltou.');
  }
  if (!first.content) return { content: '', provider: first.provider, model: first.model };
  let missing = check(first);
  if (missing.length) {
    first = await followUp(first, `Conferência automática: ${missing.join(', ')} não aparece(m) nos dados consultados. Refaça a resposta usando somente os valores retornados pelas ferramentas; se o dado não existir, diga que não foi encontrado.`);
    missing = check(first);
  }
  if (missing.length) {
    return { content: `${first.content}\n\n⚠️ Confira: ${missing.join(', ')} não foi encontrado nos dados consultados.`, provider: first.provider, model: first.model,
      review: 'divergente', reviewReason: `números sem respaldo (${missing.join(', ')})` };
  }
  return { content: first.content, provider: first.provider, model: first.model, review: first.evidence.length ? 'conferido' : '', ...(reviewReason ? { reviewReason } : {}) };
}
