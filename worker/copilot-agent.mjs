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

const DATABASE = 'https://uozuzdfvnufsjsonswag.supabase.co';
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
    description: 'Consulta genérica e só de leitura a qualquer tabela do sistema (as do CATÁLOGO DE DADOS ou as achadas com descobrir_sistema), com filtros, ordenação e limite. Devolve as linhas e o total que atende aos filtros. Use para cruzar dados: alertas, reposições, ocorrências e paradas, qualidade, metas, pedidos, capas, expedição, volumes, operadores, lotes, peças, apontamentos e bipagens.',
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
    description: 'Resumo verificado de produção, metas, atingimento, paradas e não conformidades do setor selecionado, por célula e unidade (peças, metros, chapas). Use para perguntas sobre desempenho, metas, gargalos, paradas, refugo ou qualidade.',
    parameters: { type: 'object', properties: {
      dias: { type: 'integer', description: 'Período em dias até hoje (1 a 31). Use 1 para hoje.' },
      ontem: { type: 'boolean', description: 'true para consultar somente o dia de ontem.' },
      celula: { type: 'string', description: 'Nome exato de uma célula para filtrar (opcional).' },
    } } } },
  { type: 'function', function: {
    name: 'buscar_pecas',
    description: 'Busca peças do setor por código de rastreabilidade (8 dígitos com zeros à esquerda), pedido, lote, descrição abreviada ou medidas (ex.: "lateral 500x150"). Retorna medidas, material, pedido, lote e etapa atual.',
    parameters: { type: 'object', properties: {
      texto: { type: 'string', description: 'Texto de busca: código, pedido, lote, descrição e/ou medidas.' },
    }, required: ['texto'] } } },
  { type: 'function', function: {
    name: 'ultimas_movimentacoes',
    description: 'Últimas bipagens da coleta (data/hora, célula, operador, peça, lote, pedido, resultado) e últimos apontamentos de produção (data, célula, quantidade, origem). Use para "última coleta", "o que foi produzido agora", "quem bipou por último", "a coleta está parada?".',
    parameters: { type: 'object', properties: {
      celula: { type: 'string', description: 'Nome exato da célula para filtrar (opcional).' },
      quantidade: { type: 'integer', description: 'Quantos registros de cada tipo (1 a 20, padrão 10).' },
    } } } },
  { type: 'function', function: {
    name: 'montar_grafico',
    description: 'Desenha um gráfico abaixo da resposta (até 3 por resposta) com dados já consultados nesta conversa. Use "bars" para comparar quantidades (células, defeitos, motivos de parada, clientes) e "progress" para percentuais de 0 a 100 (progresso de lotes, atingimento de meta).',
    parameters: { type: 'object', properties: {
      tipo: { type: 'string', enum: ['bars', 'progress'] },
      titulo: { type: 'string', description: 'Título curto, pode começar com um emoji.' },
      unidade: { type: 'string', description: 'Unidade dos valores (peças, min, m, %).' },
      itens: { type: 'array', description: 'Até 12 itens.', items: { type: 'object', properties: {
        rotulo: { type: 'string' }, valor: { type: 'number' }, detalhe: { type: 'string' },
        cor: { type: 'string', enum: ['green', 'amber', 'red', 'blue', 'slate'] } }, required: ['rotulo', 'valor'] } },
    }, required: ['tipo', 'titulo', 'itens'] } } },
  { type: 'function', function: {
    name: 'listar_lotes_em_andamento',
    description: 'Lista os lotes gerais em andamento do setor com o progresso de cada um (peças concluídas, pendentes, faltantes documentadas e percentual). Use para perguntas sobre lotes atrasados, quase prontos ou situação geral da produção.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
    name: 'cruzar_lote_pedido_carga',
    description: 'Cruza lote, pedido e carga: informe um, dois ou os três e receba os pedidos que atendem à combinação, com lote geral, cliente, cargas, peças, concluídas, faltantes por etapa, bloqueadas e reposições. Use para "o que falta na carga X", "o pedido Y está em qual carga", "situação do lote Z na carga X". Anexa botões para abrir o lote e a carga.',
    parameters: { type: 'object', properties: { lote: { type: 'string' }, pedido: { type: 'string' }, carga: { type: 'string' } } } } },
  { type: 'function', function: {
    name: 'abrir_peca',
    description: 'Localiza uma peça pelo código e anexa no chat o botão que abre o desenho, a visão 3D, o roteiro e a posição no processo. Use sempre que o usuário pedir para ver, desenhar, mostrar ou detalhar uma peça.',
    parameters: { type: 'object', properties: { codigo: { type: 'string', description: 'Código de rastreabilidade, usinagem ou etiqueta.' } }, required: ['codigo'] } } },
  { type: 'function', function: {
    name: 'preparar_etiquetas',
    description: 'Anexa no chat o botão que abre a lista de peças para imprimir ou baixar etiquetas (todas, só as faltantes ou peças escolhidas) e para pedir reposição (refazer peça) com confirmação do usuário. Use sempre que pedirem etiqueta, reimpressão, refazer ou repor peça. Você não grava nada: o usuário confirma no botão.',
    parameters: { type: 'object', properties: { lote: { type: 'string' }, pedido: { type: 'string' }, carga: { type: 'string' },
      pecas: { type: 'array', items: { type: 'string' }, description: 'Códigos das peças escolhidas.' }, somente_faltantes: { type: 'boolean' } } } } },
  { type: 'function', function: {
    name: 'planejar_ferias',
    description: 'Monta o planejamento de férias de um grupo (células e turnos) numa janela de datas usando o gerador automático do sistema, que só inclui quem tem período aquisitivo com saldo permitido na janela e respeita prazo de concessão e cobertura da equipe. Anexa o botão que abre a proposta pronta para revisão. Use para planejar, distribuir ou agendar férias.',
    parameters: { type: 'object', properties: {
      de: { type: 'string', description: 'Início da janela, AAAA-MM-DD.' }, ate: { type: 'string', description: 'Fim da janela, AAAA-MM-DD (até 12 meses).' },
      celulas: { type: 'array', items: { type: 'string' }, description: 'Nomes exatos das células (ex.: Embalagem, Marcenaria).' },
      turnos: { type: 'array', items: { type: 'string' }, description: 'Turnos: 1, 2 ou 3.' } }, required: ['de', 'ate'] } } },
  { type: 'function', function: {
    name: 'descobrir_sistema',
    description: 'Procura no banco, ao vivo, as funções (as mesmas das telas: dashboard, desempenho, PCP, consulta, conciliação, reposição, relatórios) e as tabelas disponíveis para este usuário, inclusive as criadas recentemente. Use sempre que o catálogo principal não responder, ou quando a pergunta for sobre um indicador que uma tela calcula. Os nomes no banco são em inglês: busque com termos em inglês e português.',
    parameters: { type: 'object', properties: {
      termos: { type: 'string', description: 'Palavras separadas por espaço, ex.: "ranking performance operator desempenho" ou "import conciliation pcp csv".' },
    }, required: ['termos'] } } },
  { type: 'function', function: {
    name: 'consultar_funcao',
    description: 'Executa, só para leitura, uma função achada com descobrir_sistema, passando os parâmetros com os nomes exatos. Devolve o mesmo resultado que a tela do sistema usa.',
    parameters: { type: 'object', properties: {
      funcao: { type: 'string' },
      parametros: { type: 'string', description: 'JSON com os parâmetros, ex.: {"p_from":"2026-11-01","p_to":"2026-11-30"}; datas em AAAA-MM-DD; listas como array.' },
    }, required: ['funcao'] } } },
  { type: 'function', function: {
    name: 'agrupar_dados',
    description: 'Conta ou soma registros de uma tabela agrupando por até 3 colunas (ex.: peças por cor de MDF, reposições por motivo, apontamentos somados por célula). Use no lugar de consultar_dados quando a pergunta pedir totais, ranking ou distribuição.',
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

/** Executa uma ferramenta e devolve o texto entregue ao modelo. `ctx.onSnapshot` recebe o resumo de produção. */
export async function runTool(name, args, ctx) {
  const { body, profile, headers, fetcher, now, loadSnapshot, onSnapshot } = ctx;
  if (name !== 'montar_grafico' && TOOLS.some((tool) => tool.function.name === name)) ctx.onStep?.(name);
  try {
    if (name === 'consultar_producao') {
      const days = Math.min(31, Math.max(1, Math.round(Number(args.dias) || body.days || 7)));
      const question = args.ontem ? 'ontem' : `ultimos ${days} dias`;
      const snapshot = await loadSnapshot({ ...body, question, days, cell: typeof args.celula === 'string' ? args.celula.slice(0, 100) : body.cell },
        profile, headers, fetcher, now);
      onSnapshot?.(snapshot);
      return truncate(snapshot);
    }
    if (name === 'buscar_pecas') {
      const text = String(args.texto || '').trim().slice(0, 120);
      if (!text) return truncate({ erro: 'Informe o texto de busca.' });
      const found = await lookupPiece({ code: text, sectorId: body.sectorId, headers, fetcher });
      if (!found) return truncate({ erro: 'Busca de peças indisponível; não significa que a peça não exista.' });
      return truncate({ busca: text, encontradas: found.rows.length, ha_mais: found.hasMore, pecas: found.rows.map(describePiece) });
    }
    if (name === 'montar_grafico') {
      const items = (Array.isArray(args.itens) ? args.itens : []).slice(0, 12)
        .map((item) => ({ label: String(item?.rotulo ?? '').slice(0, 60), value: Number(item?.valor),
          ...(item?.detalhe ? { hint: String(item.detalhe).slice(0, 40) } : {}), ...(item?.cor ? { tone: item.cor } : {}) }))
        .filter((item) => item.label && Number.isFinite(item.value) && item.value >= 0);
      if (!['bars', 'progress'].includes(args.tipo) || !items.length) return truncate({ erro: 'Gráfico sem itens válidos.' });
      ctx.onChart?.({ type: args.tipo, title: String(args.titulo || '').slice(0, 80), ...(args.unidade ? { unit: String(args.unidade).slice(0, 12) } : {}), items });
      return truncate({ ok: true, aviso: 'Gráfico anexado à resposta; não repita todos os números no texto.' });
    }
    if (name === 'consultar_dados') {
      const scope = { headers: scoped(headers, body.sectorId), fetcher };
      let built;
      try { built = await tableQuery(args, scope); } catch (error) { return truncate({ erro: error.message }); }
      const response = await fetcher(`${DATABASE}/rest/v1/${built.table}?${built.query}`, {
        headers: { ...scope.headers, Prefer: 'count=exact' }, signal: AbortSignal.timeout(10000) });
      if (!response.ok) return truncate({ erro: `${built.table}: consulta indisponível ou sem permissão; não representa ausência de registros.` });
      const rows = redact(await response.json());
      const total = Number(response.headers.get('Content-Range')?.split('/')[1]);
      return truncate({ tabela: built.table, total_que_atende_aos_filtros: Number.isFinite(total) ? total : null,
        linhas_devolvidas: Array.isArray(rows) ? rows.length : 0, limite: built.limit,
        ...(Array.isArray(rows) && !rows.length ? { proximo_passo: EMPTY_HINT } : {}), linhas: withBrasiliaTimes(rows) });
    }
    if (name === 'descobrir_sistema') {
      const found = await discover({ database: DATABASE, headers: scoped(headers, body.sectorId), fetcher, terms: String(args.termos || ''), limit: 10 });
      return truncate(found ? describeFound(found) : { erro: UNAVAILABLE });
    }
    if (name === 'cruzar_lote_pedido_carga') {
      try { return truncate(await crossComposition(args, { database: DATABASE, headers: scoped(headers, body.sectorId), fetcher }, ctx.onAction)); }
      catch (error) { return truncate({ erro: error.message }); }
    }
    if (name === 'abrir_peca') {
      try { return truncate(await openPiece(args, { sectorId: body.sectorId, headers, fetcher }, ctx.onAction)); }
      catch (error) { return truncate({ erro: error.message }); }
    }
    if (name === 'preparar_etiquetas') {
      try { return truncate(await prepareLabels(args, { database: DATABASE, sectorId: body.sectorId, headers, scopedHeaders: scoped(headers, body.sectorId), fetcher }, ctx.onAction)); }
      catch (error) { return truncate({ erro: error.message }); }
    }
    if (name === 'planejar_ferias') {
      try { return truncate(planVacations(args, ctx.onAction)); } catch (error) { return truncate({ erro: error.message }); }
    }
    if (name === 'consultar_funcao') return truncate(await callFunction(args, { headers: scoped(headers, body.sectorId), fetcher }));
    if (name === 'agrupar_dados') {
      try { return truncate(await groupRows(args, { headers: scoped(headers, body.sectorId), fetcher })); }
      catch (error) { return truncate({ erro: error.message }); }
    }
    if (name === 'listar_lotes_em_andamento') return truncate(await listOngoingLots({ sectorId: body.sectorId, headers, fetcher }));
    if (name === 'ultimas_movimentacoes') {
      const limit = Math.min(20, Math.max(1, Math.round(Number(args.quantidade) || 10)));
      return truncate(await latestMovements({ sectorId: body.sectorId, headers, fetcher, limit, now,
        cell: typeof args.celula === 'string' ? args.celula.trim().slice(0, 100) : '' }));
    }
    return truncate({ erro: `Ferramenta desconhecida: ${name}.` });
  } catch (error) {
    // Mensagens de HttpError são próprias do sistema (escopo, setor); outras ficam genéricas.
    return truncate({ erro: error?.status ? error.message : 'Consulta indisponível no momento; não representa zero.' });
  }
}

/**
 * Laço do agente: até MAX_STEPS chamadas de modelo, executando as ferramentas
 * pedidas. Sem ferramentas (conversa geral), é uma única chamada.
 */
export async function runAgent({ env, messages, withTools, ctx, fetcher, now, provider: forced = 'auto' }) {
  const conversation = [...messages];
  let used = { provider: forced === 'gemini' ? 'gemini' : 'cloudflare', model: '' };
  const tools = withTools ? TOOLS : [];
  const evidence = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    const last = step === MAX_STEPS - 1;
    const { reply, provider, model } = await callModel(env, { messages: conversation, tools, toolChoice: last ? 'none' : 'auto', maxTokens: 1600 }, { fetcher, now, provider: forced });
    used = { provider, model };
    if (!reply.toolCalls.length || !withTools || last) {
      return { content: reply.content, ...used, evidence, conversation, stepLimitHit: last && withTools && evidence.length > 0 && !reply.content };
    }
    const calls = reply.toolCalls.slice(0, MAX_TOOL_CALLS_PER_STEP);
    conversation.push({ role: 'assistant', content: reply.content || '', tool_calls: calls.map((call) => ({
      id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      ...(call.extra ? { extra_content: call.extra } : {}) })) });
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

export function unsupportedFigures(answer, sources) {
  const source = sources.join('\n');
  const codes = digitsIn(source); const values = numbersIn(source);
  const missing = [];
  for (const code of digitsIn(answer.replace(/\b(?:19|20)\d{2}-\d{2}-\d{2}\b/g, ''))) {
    if (!codes.has(code) && ![...codes].some((known) => known.endsWith(code) || code.endsWith(known))) missing.push(code);
  }
  const percents = String(answer).replace(/(\d),(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?(?=\s?%)/g) || [];
  for (const percent of percents) {
    const value = Number(percent);
    if (!values.some((known) => Math.abs(known - value) <= 1)) missing.push(`${percent}%`);
  }
  return [...new Set(missing)];
}

const transientProviderError = (error) => !error?.status; // HttpError (cota, escopo, setor) tem status próprio.

/**
 * Resposta final do agente com as duas camadas de confiança:
 * 1. Conferência dos números contra os dados; se falhar, o mesmo modelo refaz uma vez.
 * 2. Segunda opinião do Gemini (só com chave configurada) quando o gpt-oss tropeça:
 *    erro passageiro do Workers AI, resposta vazia, limite de passos ou números
 *    que continuam sem respaldo depois de refazer.
 */
export async function answerWithAgent({ env, messages, withTools, ctx, fetcher, now }) {
  const context = messages.slice(1).map((message) => message.content || '');
  const check = (result) => (result.evidence.length ? unsupportedFigures(result.content, [...result.evidence, ...context]) : []);
  let first = null; let reason = '';
  try { first = await runAgent({ env, messages, withTools, ctx, fetcher, now }); }
  catch (error) { if (!env.GEMINI_API_KEY || !transientProviderError(error)) throw error; reason = 'falha do modelo principal'; }

  if (first) {
    let missing = first.content ? check(first) : [];
    if (missing.length) {
      const retry = await callModel(env, { maxTokens: 1600, toolChoice: 'none', tools: [], messages: [...first.conversation,
        { role: 'assistant', content: first.content },
        { role: 'user', content: `Conferência automática: ${missing.join(', ')} não aparece(m) nos dados consultados. Refaça a resposta usando somente os valores retornados pelas ferramentas; se o dado não existir, diga que não foi encontrado.` }] },
      { fetcher, now, provider: first.provider === 'gemini' ? 'gemini' : 'auto' });
      first = { ...first, content: retry.reply.content || first.content, provider: retry.provider, model: retry.model };
      missing = check(first);
    }
    const stumbled = !first.content || first.stepLimitHit || missing.length;
    if (!stumbled) return { content: first.content, provider: first.provider, model: first.model, review: first.evidence.length ? 'conferido' : '' };
    reason = !first.content ? 'resposta vazia' : first.stepLimitHit ? 'limite de passos' : `números sem respaldo (${missing.join(', ')})`;
    if (!env.GEMINI_API_KEY || first.provider === 'gemini') {
      if (!first.content) return { content: '', provider: first.provider, model: first.model };
      return { content: `${first.content}\n\n⚠️ Confira: ${missing.join(', ')} não foi encontrado nos dados consultados.`, provider: first.provider, model: first.model, review: 'divergente' };
    }
  }

  const second = await runAgent({ env, messages, withTools, ctx, fetcher, now, provider: 'gemini' });
  const missing = second.content ? check(second) : [];
  return { content: missing.length ? `${second.content}\n\n⚠️ Confira: ${missing.join(', ')} não foi encontrado nos dados consultados.` : second.content,
    provider: 'gemini', model: second.model, review: 'segunda_opiniao', reviewReason: reason };
}
