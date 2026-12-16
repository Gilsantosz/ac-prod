import { canUserViewRoute } from '@/config/appRoutes';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { searchOrderConsultation, loadOrderConsultation } from '@/lib/orderConsultationService';
import { buildConsultationView, isConsultationTarget, KIND_LABELS, STATE_LABELS, STAGE_LABELS, CATEGORY_LABELS, CONSULTATION_CATEGORIES } from '@/lib/orderConsultationModel.mjs';
import { formatConsultationMeasures } from '@/lib/consultationMeasures.mjs';
import { parsePieceMeasureSearch, splitPieceSearchQuery } from '@/lib/pieceMeasureSearch.mjs';
import { profileAuthorizationRevision } from '@/lib/profileAuthorizationRevision';
import { consultationCategoriesIn, consultationIntentFromHistory, parseConsultationQuestion, consultationNavigationAnswer, consultationSearchHref, stripConsultationCategoryTerms } from '../../../shared/consultationSearchIntent.mjs';
import { isPieceDetailQuestion } from '../../../shared/pieceAnswers.mjs';
import { answerActiveLotsQuestion, isActiveLotsQuestion } from './aiActiveLotsService';
import { barsChart } from './chatCharts';
import { physicalTraceabilityCode } from '../pieceTraceability.mjs';

const quantity = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 6 });
const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
const aborted = () => new DOMException('Consulta cancelada.', 'AbortError');
// Pedido de desenho/3D: o chat abre o modal de detalhes da peça sem sair da tela atual.
const DRAWING_REQUEST = /\b(desenhos?|3d|tridimensional|visualiza\w*|croqui|imagem|planta|modelo)\b/i;
export const isDrawingRequest = question => DRAWING_REQUEST.test(String(question || ''));
const pieceDetailAction = (row, label) => ({ action: 'open_piece_detail', pieceId: row.id,
  label: label || `Desenho e 3D · ${clean(physicalTraceabilityCode(row) || row.piece_name || 'peça')}` });
/** "desenho 10154168" → pergunta de peça reconhecida pelo mesmo analisador da consulta. */
function normalizeDrawingQuestion(question) {
  if (!isDrawingRequest(question) || /\b(pe[cç]a|pedido|lote|carga|rastreabilidade|c[oó]digo)\b/i.test(question)) return question;
  const code = String(question).match(/\b\d{6,14}\b/)?.[0];
  return code ? `desenho da peça ${code}` : question;
}
function checkScope(scope, signal) {
  if (signal?.aborted) throw aborted();
  if (getWorkspaceContext() !== scope) throw workspaceError();
}

// Stop waiting without cancelling a shared read observed by the page.
function waitForRead(pending, signal) {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(aborted()); };
    signal.addEventListener('abort', abort, { once: true });
    pending.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
    if (signal.aborted) abort();
  });
}

async function readComposition(target, scope, user, signal, queryClient) {
  checkScope(scope, signal);
  // Include the validated profile revision because cell permissions may change
  // without a sector activation. Keep the canonical prefix for invalidation,
  // without borrowing page data that does not carry this authority revision.
  const reusable = queryClient && scope.accountId === user.id && Number.isSafeInteger(scope.generation);
  const pending = reusable ? queryClient.fetchQuery({
    queryKey: ['order-consultation', scope.id, scope.generation, target.kind, target.id,
      'copilot', user.id, profileAuthorizationRevision(user, user.permissions)],
    queryFn: ({ signal: querySignal }) => loadOrderConsultation(target, scope.id, querySignal),
    staleTime: 10_000, gcTime: 120_000, retry: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000 },
  }) : loadOrderConsultation(target, scope.id, signal);
  const snapshot = await waitForRead(pending, signal);
  checkScope(scope, signal);
  if (snapshot?.sector_id !== scope.id || typeof snapshot.found !== 'boolean') throw new Error('A composição não confirmou o setor atual. Atualize a consulta.');
  if (!snapshot.found) return snapshot;
  if (snapshot.target?.kind !== target.kind || snapshot.target?.id !== target.id || !Array.isArray(snapshot.rows)
    || snapshot.rows.length > 50_000 || !Number.isFinite(Date.parse(snapshot.as_of))
    || new Set(snapshot.rows.map(row => row?.id)).size !== snapshot.rows.length
    || snapshot.rows.some(row => !isConsultationTarget('piece', row?.id) || !Array.isArray(row.classification?.categories)
      || !Object.hasOwn(STATE_LABELS, row.progress?.state) || !Array.isArray(row.progress?.pending_steps) || !Array.isArray(row.progress?.required_steps)
      || !Number.isFinite(row.counted_quantity) || row.counted_quantity < 0)) {
    throw new Error('Não foi possível confirmar a composição completa. Atualize a consulta; nenhum total parcial foi usado.');
  }
  return snapshot;
}

function filterDescription(request, parsed) {
  const values = [request.population === 'replacement' ? 'Reposições' : 'Peças originais'];
  if (parsed.measureSearch) values.push(`medidas exatas ${parsed.measureSearch.replace(/\s*mm$/i, '')} mm`);
  if (parsed.descriptionSearch) values.push(`descrição “${clean(parsed.descriptionSearch)}”`);
  if (request.category && request.category !== 'all') values.push(CATEGORY_LABELS[request.category] || (request.category === 'special' ? 'peças especiais' : request.category === 'large' ? 'dimensões > 1.200 mm' : request.category));
  if (request.status && request.status !== 'all') values.push(request.status === 'review' ? 'dados a revisar' : request.status === 'pending' ? 'não concluídas, incluindo bloqueadas e roteiros a revisar' : STATE_LABELS[request.status]);
  return values.join(' · ');
}

function describePiece(row) {
  const cells = [clean(row.piece_name || row.description) || 'Descrição não informada', `quantidade ${row.counted_quantity > 0 ? quantity(row.counted_quantity) : 'inválida/não informada'}`,
    `rastreabilidade ${clean(physicalTraceabilityCode(row)) || 'não informada'}`, formatConsultationMeasures(row),
    `material ${clean(row.material) || 'não informado'}`, STATE_LABELS[row.progress.state]];
  // The composition proves a route, but does not assert a cell assignment.
  if (row.progress.required_steps.length) cells.push(`roteiro: ${row.progress.required_steps.map(step => STAGE_LABELS[step] || clean(step)).join(' → ')}`);
  if (row.progress.pending_steps.length) cells.push(`etapas pendentes: ${row.progress.pending_steps.map(step => STAGE_LABELS[step] || clean(step)).join(', ')}`);
  if (row.needs_review) cells.push('dados a revisar');
  return `• ${cells.join(' · ')}`;
}

const KIND_EMOJI = { general_lot: '🏭', lot: '🏭', order: '🧾', piece: '🧱', load: '🚚' };
const STATE_TONES = { completed: 'green', pending: 'amber', blocked: 'red', unknown: 'slate' };

// Situação e tipos da população inteira (não só a página de 5 registros).
function compositionCharts(snapshot, view, population) {
  const states = {};
  for (const row of snapshot.rows) {
    if (Boolean(row.is_replacement) !== (population === 'replacement')) continue;
    states[row.progress.state] = (states[row.progress.state] || 0) + row.counted_quantity;
  }
  const situation = Object.entries(STATE_LABELS).map(([state, label]) => ({ label, value: states[state] || 0, tone: STATE_TONES[state] }))
    .filter(item => item.value > 0);
  return [
    situation.length ? { type: 'bars', title: '📊 Situação das peças', unit: 'peças', items: situation } : null,
    barsChart('🧩 Tipos de peça', CONSULTATION_CATEGORIES.map(([code, label]) => [label, view.summary.categories?.[code] || 0]), { unit: 'peças' }),
  ].filter(Boolean);
}

// One canonical lookup followed by at most one complete composition. No model.
export async function answerConsultationQuestion(question, { user, history = [], conversationContext, includeData = true, signal, queryClient } = {}) {
  const scope = getWorkspaceContext();
  const stored = conversationContext?.lastConsultationSearch;
  const context = stored && scope?.id && stored.sectorId === scope.id && stored.generation === scope.generation
    && (!scope.accountId || stored.accountId === scope.accountId) ? stored.request : null;
  const drawing = isDrawingRequest(question);
  question = normalizeDrawingQuestion(question);
  const intent = history.length ? consultationIntentFromHistory(question, history) : parseConsultationQuestion(question, { context });
  const activeLots = isActiveLotsQuestion(question);
  if (!intent && !activeLots) return null;
  // "Espessura do filete miranda": categoria sem lote/pedido é pergunta sobre a peça, não um pedido de alvo.
  if (!activeLots && intent.requiresTarget && intent.request?.category && !intent.request?.pieceSearch && isPieceDetailQuestion(question)) return null;
  if (!user?.id || user.active === false || !canUserViewRoute(user, '/consulta-pedidos')) return { content: 'Seu perfil não possui acesso à Consulta de Lotes e Pedidos.', actions: [], mode: 'consultation_navigation' };
  if (signal?.aborted) throw aborted();
  if (scope?.accountId && scope.accountId !== user.id) throw workspaceError();
  // Sem lote/pedido: "quais lotes estão em andamento", "pivotante", "filete miranda",
  // "peças na marcenaria" respondem com os lotes em andamento do setor, sem pedir o alvo.
  const crossLots = intent && !intent.help && !intent.clarification && intent.requiresTarget && intent.request?.category;
  if ((activeLots && (!intent || intent.requiresTarget)) || crossLots) {
    if (!includeData || !scope?.id) return { content: scope?.id ? 'Abra a Consulta de Lotes e Pedidos para ver os lotes em andamento.' : 'Selecione um setor para eu listar os lotes em andamento.', actions: [{ label: 'Abrir consulta', path: intent ? consultationSearchHref(intent.request) : '/consulta-pedidos' }], mode: 'consultation_navigation' };
    const found = intent?.request?.category ? consultationCategoriesIn(question) : [];
    const categories = found.length ? found : intent?.request?.category ? [intent.request.category] : [];
    return answerActiveLotsQuestion(user, { signal, request: categories.length ? { categories,
      pieceSearch: stripConsultationCategoryTerms(intent.request.pieceSearch || ''), status: intent.request.status || null } : null });
  }
  const answer = consultationNavigationAnswer(intent);
  answer.contextPatch = { lastConsultationSearch: { accountId: scope?.accountId, sectorId: scope?.id, generation: scope?.generation, request: intent.request } };
  if (!includeData || intent.help || intent.requiresTarget || intent.clarification || !scope?.id) return answer;
  const request = intent.request;
  const parsed = splitPieceSearchQuery(request.pieceSearch || '');
  const measurements = parsePieceMeasureSearch(parsed.measureSearch, { progressive: false });
  if (parsed.measureSearch && !measurements) return { ...answer, content: `A medida “${clean(parsed.measureSearch)}” está incompleta ou inválida. Não apliquei esse filtro nem calculei quantidades. Informe as medidas completas em milímetros.` };
  let target;
  if (isConsultationTarget(request.kind, request.id)) target = { kind: request.kind, id: request.id };
  else {
    const result = await searchOrderConsultation({ mode: request.searchMode, text: request.searchText,
      authorizationRevision: profileAuthorizationRevision(user, user.permissions) }, scope.id, signal);
    checkScope(scope, signal);
    if (result?.sector_id !== scope.id || !Array.isArray(result.options) || typeof result.has_more !== 'boolean'
      || result.options.some(option => !isConsultationTarget(option.kind, option.id))) throw new Error('A busca não confirmou os registros do setor atual. Selecione o setor novamente.');
    if (!result.options.length) {
      const label = request.searchMode === 'order' ? 'Pedido' : request.searchMode === 'lot' ? 'Lote' : 'Código';
      return { ...answer, content: `${label} “${clean(request.searchText)}” não encontrado entre os registros autorizados deste setor. Confira o código, incluindo os zeros à esquerda.${request.pieceSearch ? ` Recebi o filtro “${clean(request.pieceSearch)}”, mas ele não foi aplicado porque o alvo não foi localizado.` : ''}`, actions: [{ label: 'Abrir consulta', path: consultationSearchHref(request) }] };
    }
    const exact = result.options.filter(option => option.code === request.searchText);
    target = !result.has_more && exact.length === 1 ? exact[0]
      : request.searchMode === 'barcode' && !result.has_more && result.options.length === 1 ? result.options[0] : null;
    if (!target) {
      const { searchMode: _mode, searchText: _text, ...filters } = request;
      return { ...answer, content: `${result.options.length === 1 && !result.has_more ? 'Encontrei um código semelhante' : 'Encontrei mais de um registro'} para “${clean(request.searchText)}”. Escolha o lote, pedido ou peça correto para aplicar os filtros e calcular as quantidades.${result.has_more || result.options.length > 5 ? ' Há mais opções na consulta completa.' : ''}`,
        actions: result.options.slice(0, 5).map(option => ({ label: [option.label, option.code, option.context].filter(Boolean).join(' · '), path: consultationSearchHref({ ...filters, kind: option.kind, id: option.id }) }))
          .concat(result.has_more || result.options.length > 5 ? [{ label: 'Ver todas as opções', path: consultationSearchHref(request) }] : []),
      };
    }
  }
  const filters = Object.fromEntries(Object.entries(request).filter(([key]) => ['pieceSearch', 'category', 'status', 'population', 'view'].includes(key)));
  // The destination must use the same completed, exact dimensions as the answer.
  if (parsed.measureSearch) filters.pieceSearch = [parsed.descriptionSearch, `${measurements.values.join('x')}mm`].filter(Boolean).join(' ');
  const actions = [{ label: 'Abrir consulta detalhada', path: consultationSearchHref({ ...filters, kind: target.kind, id: target.id }) }];
  if (request.view === 'missing') return { ...answer, content: `Localizei ${target.label || KIND_LABELS[target.kind] || 'o registro'}${target.code ? ` ${clean(target.code)}` : ''}. Os faltantes do CSV exigem a conciliação persistida e validada do lote. Abra a consulta filtrada para conferir essa lista; não usei pendências do roteiro como total de faltantes do arquivo.`, actions };
  const snapshot = await readComposition({ kind: target.kind, id: target.id }, scope, user, signal, queryClient);
  if (!snapshot.found) {
    const canOpenHistory = snapshot.production_closed && canUserViewRoute(user, '/pcp');
    return { ...answer, content: (snapshot.production_closed
      ? `Este registro está encerrado na produção. ${canOpenHistory ? 'Consulte o histórico de importações PCP para conferir a composição' : 'Solicite ao responsável a consulta ao histórico'}; nenhum total de peças ativas foi presumido.`
      : 'O registro não está mais disponível nesta consulta. Atualize para conferir a situação; nenhum total foi presumido.')
      + (request.pieceSearch ? ` O filtro “${clean(request.pieceSearch)}” foi recebido, mas não foi aplicado sem uma composição ativa confirmada.` : ''),
    actions: canOpenHistory ? [{ label: 'Abrir histórico PCP', path: `/pcp?tab=history&historySearch=${encodeURIComponent(snapshot.history_search || target.code || request.searchText || '')}` }] : actions };
  }
  const population = target.kind === 'piece' ? snapshot.rows[0]?.is_replacement ? 'replacement' : 'original' : filters.population || 'original';
  const view = buildConsultationView(snapshot, { ...filters, population, measureSearch: parsed.measureSearch ? `${measurements.values.join('x')}mm` : '', descriptionSearch: parsed.descriptionSearch, pageSize: 5 });
  const invalidQuantity = view.summary.invalid_quantity_records;
  const archived = snapshot.target.archived === true;
  const content = [
    `${KIND_EMOJI[target.kind] || '🔎'} ${KIND_LABELS[target.kind]} ${clean(snapshot.target.code || target.code || '')}. ${filterDescription({ ...request, population }, parsed)}.`,
    `🔎 Encontrei ${quantity(view.filtered_quantity)} peça(s) com quantidade válida em ${quantity(view.filtered_records)} registro(s) correspondente(s)${archived ? ' entre os registros ativos disponíveis' : ''}.`,
    `📊 ${archived ? 'Há detalhes arquivados. Estes resultados abrangem somente os registros ativos disponíveis e não representam o total histórico. População ativa disponível' : 'Composição completa dessa população'}: ${quantity(view.summary.records)} registro(s), ${quantity(view.summary.quantity)} peça(s) com quantidade válida.${invalidQuantity ? ` Há ${quantity(invalidQuantity)} registro(s) com quantidade inválida na população; essas quantidades não foram presumidas.` : ''}`,
    ...(view.rows.length ? [`🗂️ ${view.filtered_records > 5 ? 'Primeiros 5 registros correspondentes:' : 'Registros correspondentes:'}\n${view.rows.map(describePiece).join('\n')}`] : [archived ? 'Nenhum registro ativo disponível corresponde aos filtros informados. O histórico pode conter outros registros arquivados.' : 'Nenhuma peça corresponde aos filtros informados na composição completa.']),
    `🕒 Fonte: composição autorizada da Consulta de Lotes e Pedidos. Leitura em ${new Date(snapshot.as_of).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Brasília).`,
  ].join('\n\n');
  checkScope(scope, signal);
  // Uma peça: botão (ou abertura direta, se pedido) do desenho/3D em modal, sem trocar de página.
  const pieceRow = target.kind === 'piece' ? view.rows[0] || snapshot.rows[0] : null;
  const charts = target.kind === 'piece' ? undefined : compositionCharts(snapshot, view, population);
  if (pieceRow) return { ...answer, content: drawing ? `Abri o desenho e o 3D da peça.\n\n${content}` : content,
    actions: [pieceDetailAction(pieceRow, 'Ver desenho e 3D'), ...actions], openPieceId: drawing ? pieceRow.id : null };
  // Desenho de várias peças: um botão por peça abre o modal na própria tela.
  const drawingActions = drawing ? view.rows.slice(0, 5).map(row => pieceDetailAction(row)) : [];
  return { ...answer, content: drawing && drawingActions.length ? `${content}\n\n👉 Toque em uma peça para abrir o desenho e o 3D aqui mesmo.` : content,
    actions: [...drawingActions, ...actions], ...(charts?.length ? { charts } : {}) };
}
