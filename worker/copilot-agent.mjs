// Agente do Copilot: o modelo escolhe e combina as pesquisas do sistema
// (ferramentas) em vez de depender só das regras fixas de intenção.
// Toda ferramenta usa o JWT do usuário (RLS) e o setor selecionado; nenhuma grava dados.
import { callModel } from './copilot-models.mjs';
import { lookupPiece, describePiece } from './copilot-pieces.mjs';

const DATABASE = 'https://uozuzdfvnufsjsonswag.supabase.co';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_STEPS = 4;
const MAX_TOOL_CALLS_PER_STEP = 3;
const MAX_TOOL_RESULT = 6000;

export const TOOLS = [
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
    name: 'listar_lotes_em_andamento',
    description: 'Lista os lotes gerais em andamento do setor com o progresso de cada um (peças concluídas, pendentes, faltantes documentadas e percentual). Use para perguntas sobre lotes atrasados, quase prontos ou situação geral da produção.',
    parameters: { type: 'object', properties: {} } } },
];

const truncate = (value) => {
  const text = JSON.stringify(value);
  return text.length > MAX_TOOL_RESULT ? `${text.slice(0, MAX_TOOL_RESULT)}…(resultado truncado)` : text;
};
const scoped = (headers, sectorId) => ({ ...headers, 'x-client-info': `acprod-workspace/1/${sectorId}` });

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
    return { lote: lot.code, contexto: lot.context || '', criado_em: lot.created_at,
      pecas_total: row.total_parts ?? null, concluidas: row.completed_parts ?? null, pendentes: row.pending_parts ?? null,
      percentual: row.progress_percent ?? null, faltantes_documentadas: row.documented_missing_parts ?? null };
  }), aviso: progress.ok ? '' : 'Progresso indisponível; percentuais ausentes não significam zero.' };
}

/** Executa uma ferramenta e devolve o texto entregue ao modelo. `ctx.onSnapshot` recebe o resumo de produção. */
export async function runTool(name, args, ctx) {
  const { body, profile, headers, fetcher, now, loadSnapshot, onSnapshot } = ctx;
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
    if (name === 'listar_lotes_em_andamento') return truncate(await listOngoingLots({ sectorId: body.sectorId, headers, fetcher }));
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
    conversation.push({ role: 'assistant', content: reply.content || null, tool_calls: calls.map((call) => ({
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
