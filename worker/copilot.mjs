import { COPILOT_VERSION, HttpError, validateBody, dateRange, explicitRange, canUseCopilot, scopeCells, publicApiKey, summarize, systemPrompt, agentToolsPrompt } from './copilot-core.mjs';
import { answerWithAgent, dropPhantomButtons } from './copilot-agent.mjs';
import { PRIMARY_MODEL, QUOTA_MESSAGE } from './copilot-models.mjs';
import { matchRecipe, answerWithRecipe, planRoute, RECIPE_HINTS } from './copilot-recipes.mjs';
import { webSearchCapabilities, WEB_REVISION } from './copilot-web.mjs';
import { consultationNavigationAnswer } from '../shared/consultationSearchIntent.mjs';
import { lookupPiece, pieceAnswer } from './copilot-pieces.mjs';

const DATABASE = 'https://srv2241651.hstgr.cloud';
const TRUSTED_ORIGINS = new Set(['https://leoflow.net', 'https://ac-prod2.gilsantos-pereira.workers.dev', 'https://gilsantosz.github.io']);
const LIMIT_BYTES = 24000;
function headersFor(request) {
  const origin = request.headers.get('Origin');
  return { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'X-Copilot-Revision': WEB_REVISION, Vary: 'Origin',
    ...(origin && (TRUSTED_ORIGINS.has(origin) || origin === new URL(request.url).origin)
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Expose-Headers': 'X-Copilot-Revision' } : {}) };
}
const json = (request, value, status = 200) => new Response(JSON.stringify(value), { status, headers: headersFor(request) });
async function bodyJson(request) {
  if (!request.headers.get('Content-Type')?.includes('application/json')) throw new HttpError(415, 'Envie JSON.');
  if (Number(request.headers.get('Content-Length')) > LIMIT_BYTES) throw new HttpError(413, 'Conversa muito longa. Inicie uma nova conversa.');
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'Pergunta ausente.');
  let length = 0; let text = ''; const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    length += value.byteLength;
    if (length > LIMIT_BYTES) { await reader.cancel(); throw new HttpError(413, 'Conversa muito longa.'); }
    text += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()); } catch { throw new HttpError(400, 'JSON inválido.'); }
}
async function authenticated(request, fetcher) {
  const authorization = request.headers.get('Authorization') || '';
  const apikey = request.headers.get('apikey') || '';
  if (!/^Bearer \S+$/.test(authorization) || !publicApiKey(apikey)) throw new HttpError(401, 'Entre novamente no sistema para usar a IA.');
  const headers = { authorization, apikey };
  const auth = await fetcher(`${DATABASE}/auth/v1/user`, { headers, signal: AbortSignal.timeout(8000) });
  if (!auth.ok) throw new HttpError(401, 'Sua sessão expirou. Entre novamente.');
  const identity = await auth.json();
  if (!identity.id) throw new HttpError(401, 'Sessão inválida.');
  const query = new URLSearchParams({ select: 'id,role,active,permissions,cell,managed_cells', id: `eq.${identity.id}`, limit: '1' });
  const response = await fetcher(`${DATABASE}/rest/v1/profiles?${query}`, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new HttpError(403, 'Não foi possível confirmar sua permissão para IA.');
  const [profile] = await response.json();
  if (!canUseCopilot(profile)) throw new HttpError(403, 'Seu perfil não possui permissão para IA Operacional.');
  return { profile, headers };
}
async function readRows(table, params, headers, fetcher, cap = 4000) {
  const data = []; let total = null;
  for (let offset = 0; offset < cap;) {
    const query = new URLSearchParams(params); query.set('limit', String(Math.min(1000, cap - offset))); query.set('offset', String(offset));
    const response = await fetcher(`${DATABASE}/rest/v1/${table}?${query}`, {
      headers: { ...headers, Prefer: 'count=exact' }, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { data, total, complete: false, warning: `${table}: consulta indisponível ou não autorizada; não representa zero.` };
    const page = await response.json();
    if (!Array.isArray(page)) return { data, total, complete: false, warning: `${table}: resposta inválida.` };
    const count = response.headers.get('Content-Range')?.split('/')[1];
    total = count && /^\d+$/.test(count) ? Number(count) : null;
    data.push(...page); offset += page.length;
    if (!page.length || (total !== null && data.length >= total)) break;
    if (total === null) break; // Cannot establish completeness: do not guess.
  }
  const complete = total !== null && data.length >= total;
  return { data, total, complete, warning: complete ? '' : `${table}: cobertura parcial (${data.length} registros lidos); não representa o total do período.` };
}
const inFilter = (values) => `in.(${values.map((value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')})`;
export async function loadSnapshot(body, profile, headers, fetcher, now = new Date()) {
  const range = body.range ? explicitRange(body.range.de, body.range.ate, now) : dateRange(body.question, body.days, now);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.sectorId)) throw new HttpError(400, 'Selecione o setor para consultar produção sem misturar LSM e CS.');
  const [sectors, memberships, mappings, cells] = await Promise.all([
    readRows('sectors', { select: 'id,name', active: 'eq.true', id: `eq.${body.sectorId}` }, headers, fetcher),
    profile.role === 'admin' ? Promise.resolve({ data: [], complete: true })
      : readRows('sector_profiles', { select: 'sector_id', profile_id: `eq.${profile.id}`, sector_id: `eq.${body.sectorId}` }, headers, fetcher),
    readRows('sector_cells', { select: 'sector_id,cell_id' }, headers, fetcher),
    readRows('cells', { select: 'id,name', active: 'eq.true' }, headers, fetcher),
  ]);
  if (![sectors, memberships, mappings, cells].every((item) => item.complete)) throw new HttpError(403, 'Não foi possível comprovar o escopo do setor. A análise continuará sem dados internos.');
  if (!sectors.data.length || (profile.role !== 'admin' && !memberships.data.length)) throw new HttpError(403, 'Setor fora do seu escopo de acesso.');
  const selectedIds = new Set(mappings.data.filter((item) => item.sector_id === body.sectorId).map((item) => item.cell_id));
  const scoped = scopeCells(profile, cells.data.filter((cell) => selectedIds.has(cell.id)), body.cell);
  // Legacy production rows identify cells by name, not by sector. Refuse ambiguous mappings.
  const ambiguous = scoped.some((cell) => mappings.data.some((item) => item.cell_id === cell.id && item.sector_id !== body.sectorId)
    || cells.data.some((other) => other.name === cell.name && other.id !== cell.id));
  if (ambiguous) throw new HttpError(409, 'Célula compartilhada entre setores ou nome duplicado: os registros legados não permitem separar a produção com segurança. Escolha uma célula exclusiva.');
  if (scoped.length > 50) throw new HttpError(400, 'Selecione uma célula: este setor excede o limite de 50 células por análise.');
  const names = scoped.map((cell) => cell.name);
  const dates = { and: `(date.gte.${range.startDate},date.lte.${range.endDate})` };
  const specs = {
    production_entries: { select: 'date,shift,cell,produced,realized_quantity,scrap,is_rework,metric_unit,unit_of_measure,approval_status', ...dates, cell: inFilter(names), order: 'date.desc,id.asc' },
    production_daily_goals: { select: 'date,shift,cell_name,target,metric_unit', ...dates, cell_name: inFilter(names), order: 'date.desc,id.asc' },
    occurrences: { select: 'cell,reason,reason_category,downtime,duration_minutes', ...dates, cell: inFilter(names), order: 'date.desc,id.asc' },
    quality_nonconformities: { select: 'cell_name,defect_name,defect_code,quantity,status',
      and: `(created_at.gte.${range.startDate}T00:00:00-03:00,created_at.lt.${nextDate(range.endDate)}T00:00:00-03:00)`,
      cell_name: inFilter(names), order: 'created_at.desc,id.asc' },
  };
  const scopedHeaders = { ...headers, 'x-client-info': `acprod-workspace/1/${body.sectorId}` };
  const rows = Object.fromEntries(await Promise.all(Object.entries(specs).map(async ([table, params]) => [table, await readRows(table, params, scopedHeaders, fetcher)])));
  return { generatedAt: now.toISOString(), sector: sectors.data[0].name, cells: names,
    ...summarize(rows, range), scopeBasis: 'Supabase JWT/RLS + sector_profiles + sector_cells + células do perfil; vínculos atuais',
    scopeNotice: 'Registros legados vinculados pela célula; transferências históricas de células entre setores precisam ser verificadas antes de comparar períodos.' };
}
function nextDate(value) { const date = new Date(`${value}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + 1); return date.toISOString().slice(0, 10); }
export async function handleRequest(request, env, fetcher = fetch) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith('/api/copilot')) return env.ASSETS.fetch(request);
  try {
    const origin = request.headers.get('Origin');
    if (origin && !TRUSTED_ORIGINS.has(origin) && origin !== new URL(request.url).origin) throw new HttpError(403, 'Origem não autorizada.');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: headersFor(request) });
    if (!['/api/copilot/status', '/api/copilot/chat'].includes(path)) throw new HttpError(404, 'Endpoint não encontrado.');
    if ((path.endsWith('/status') && request.method !== 'GET') || (path.endsWith('/chat') && request.method !== 'POST')) throw new HttpError(405, 'Método não permitido.');
    // Rate limiting must be bound before allowing inference; no fail-open paid calls.
    if (!env.COPILOT_LIMITER || !env.COPILOT_IP_LIMITER) throw new HttpError(503, 'Proteção de uso da IA indisponível.');
    const ipLimit = await env.COPILOT_IP_LIMITER.limit({ key: `ip:${request.headers.get('CF-Connecting-IP') || 'unknown'}` });
    if (!ipLimit.success) throw new HttpError(429, 'Muitas consultas. Tente novamente em um minuto.');
    const { profile, headers } = await authenticated(request, fetcher);
    if (path.endsWith('/status')) return json(request, { version: COPILOT_VERSION, conversational: Boolean(env.AI), fallback: 'recipes',
      ...webSearchCapabilities({ ...env, COPILOT_WEB_PROVIDER: 'off' }), model: env.COPILOT_MODEL || PRIMARY_MODEL });
    const userLimit = await env.COPILOT_LIMITER.limit({ key: `user:${profile.id}` });
    if (!userLimit.success) throw new HttpError(429, 'Limite de consultas atingido. Tente novamente em um minuto.');
    const body = validateBody(await bodyJson(request));
    if (body.webSearch) throw new HttpError(403, 'Pesquisa externa desativada para preservar o sigilo dos dados. Use os comandos e relatórios locais.');
    // Com setor e agente disponíveis, toda pergunta em linguagem natural vai ao agente
    // (que consulta e cruza os dados); o atalho fica para comandos de busca.
    const sectorReady = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.sectorId);
    // Receita sem IA (buscas claras), atalho da Consulta (comandos de busca) ou agente.
    const route = planRoute(body.question, body.history, { sectorReady, ai: Boolean(env.AI) });
    const consultation = route.kind === 'consultation' ? route.consultation : null;
    if (consultation) {
      // Reuse the page's canonical authorization; this narrow command needs no
      // production snapshot or inference. Codes remain text until the page's
      // authorized search resolves the exact record/ambiguity.
      const scopedHeaders = { ...headers, 'Content-Type':'application/json',
        ...(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.sectorId) ? {'x-client-info':`acprod-workspace/1/${body.sectorId}`} : {}) };
      const access = await fetcher(`${DATABASE}/rest/v1/rpc/can_view_order_consultation`, { method:'GET',headers:scopedHeaders,signal:AbortSignal.timeout(8000) });
      if (!access.ok || await access.json() !== true) throw new HttpError(403, 'Seu perfil não possui acesso à Consulta de Lotes e Pedidos.');
      const navigation = consultationNavigationAnswer(consultation);
      // Pergunta sobre uma peça: responde direto com os dados autorizados da consulta.
      const code = !consultation.clarification && consultation.request.searchMode === 'barcode' && !consultation.request.kind ? consultation.request.searchText : null;
      const piece = code ? await lookupPiece({ code, sectorId: body.sectorId, headers, fetcher }) : null;
      const answer = piece ? { ...navigation, content: pieceAnswer(code, piece), mode: 'consultation_piece',
        actions: navigation.actions.map(action => ({ ...action, label: 'Abrir na consulta' })) } : navigation;
      return json(request, { ...answer, version:COPILOT_VERSION,generatedAt:new Date().toISOString(),webUsed:false,sources:[],snapshot:null });
    }
    if (!env.AI && route.kind !== 'recipe') throw new HttpError(503, `Motor conversacional não configurado. ${RECIPE_HINTS}`);
    const now = new Date(); let snapshot = null;
    // Com "Consultar dados da operação" e setor válido, o modelo recebe as pesquisas do
    // sistema como ferramentas e decide quais chamar (produção, peças, lotes).
    // Com um setor válido, o agente sempre tem as pesquisas do sistema (só leitura,
    // RLS do usuário) e decide quando usá-las; a caixa "Consultar dados" não é exigida.
    const withTools = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.sectorId);
    // Dados pedidos sem setor válido: nada é lido e a tela recebe o aviso de indisponível.
    if (body.includeData && !withTools) snapshot = { generatedAt: now.toISOString(), status: 'unavailable', warning: 'Selecione o setor para consultar produção sem misturar LSM e CS.' };
    const promptSnapshot = withTools ? { status: 'tools', warning: 'Dados internos somente pelas ferramentas desta conversa.' } : snapshot;
    const messages = [{ role: 'system', content: systemPrompt(now.toISOString(), promptSnapshot) + (withTools ? agentToolsPrompt() : '') },
      ...body.history, { role: 'user', content: body.question }];
    const charts = [];
    const steps = new Set(); // pesquisas feitas, mostradas na tela junto da resposta
    const actions = new Map(); // botões que o app executa com as permissões do usuário
    const ctx = { body, profile, headers, fetcher, now, loadSnapshot, onStep: (name) => steps.add(name),
      onAction: (action) => { if (actions.size < 8) actions.set(action.path || `${action.action}:${action.kind || ''}:${action.pieceId || action.id}`, action); }, onSnapshot: (value) => { snapshot = value; }, onChart: (chart) => { if (charts.length < 3) charts.push(chart); } };
    const reply = ({ content, provider, model, review = '', reviewReason = '', mode = 'conversation' }) => json(request, { content: actions.size ? content : dropPhantomButtons(content), mode, model, provider, review, reviewReason, ...(charts.length ? { charts: charts.slice(0, 3) } : {}), ...(steps.size ? { steps: [...steps] } : {}), ...(actions.size ? { actions: [...actions.values()] } : {}), version: COPILOT_VERSION, generatedAt: now.toISOString(), webUsed: false,
      sources: [], snapshot: snapshot ? { generatedAt: snapshot.generatedAt, sector: snapshot.sector, cells: snapshot.cells, range: snapshot.range,
        coverage: snapshot.coverage, warnings: snapshot.warnings || [], warning: snapshot.warning || '', status: snapshot.status || 'available', scopeNotice: snapshot.scopeNotice } : null });
    // Resposta direta das buscas, sem IA: exata, instantânea e sem gastar a cota grátis.
    const byRecipe = async (recipe, notice = '') => {
      const out = await answerWithRecipe(recipe, ctx);
      charts.push(...out.charts);
      return reply({ content: notice ? `${notice}\n\n${out.content}` : out.content, provider: 'sistema', model: '', review: 'exato', mode: 'recipe' });
    };
    if (route.kind === 'recipe') return await byRecipe(route.recipe);
    let answer;
    try { answer = await answerWithAgent({ env, messages, withTools, ctx, now }); }
    catch (error) {
      // Sem IA no momento (cota do dia esgotada ou falha passageira): responde pelas buscas quando dá.
      const offline = (error instanceof HttpError && error.status === 429 && error.message === QUOTA_MESSAGE) || !(error instanceof HttpError);
      const recipe = offline && withTools ? matchRecipe(body.question, { mode: 'fallback' }) : null;
      if (!(error instanceof HttpError)) console.error('copilot_ai_offline', String(error?.message || error).split('\n')[0].replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 160));
      if (recipe) {
        steps.clear(); actions.clear(); charts.length = 0; snapshot = null;
        return await byRecipe(recipe, error instanceof HttpError ? '⚡ A cota gratuita de IA de hoje acabou (volta às 21h); respondi direto pelas buscas do sistema.' : '⚡ A IA não respondeu agora; respondi direto pelas buscas do sistema.');
      }
      if (offline && error instanceof HttpError) throw new HttpError(429, `${QUOTA_MESSAGE.replace(' As buscas de lote, pedido e peça continuam funcionando.', '')} ${RECIPE_HINTS}`);
      throw error;
    }
    if (!answer.content) throw new HttpError(503, 'O modelo não retornou uma resposta. Tente novamente.');
    return reply(answer);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 503;
    // Do not log tokens, conversation, names or provider error bodies. Only the
    // error code/first line (ex.: "5006: Error: oneOf...") so failures are diagnosable.
    if (!(error instanceof HttpError)) console.error('copilot_error', String(error?.message || error).split('\n')[0].replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 160));
    return json(request, { error: error instanceof HttpError ? error.message : 'A IA está temporariamente indisponível ou atingiu a cota do provedor. Use Comandos e relatórios ou tente novamente.', version: COPILOT_VERSION }, status);
  }
}
export default { fetch: (request, env) => handleRequest(request, env) };

