import { canUserViewRoute } from '@/config/appRoutes';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { searchOrderConsultation } from '@/lib/orderConsultationService';
import { isConsultationTarget } from '@/lib/orderConsultationModel.mjs';
import { consultationIntentFromHistory, parseConsultationQuestion, consultationNavigationAnswer, consultationSearchHref } from '../../../shared/consultationSearchIntent.mjs';

// Narrow canonical search replaces the legacy global/N+1 production lookup.
// Navigation-only conversation never reads production records or invokes a model.
export async function answerConsultationQuestion(question, { user, history = [], conversationContext, includeData = true, signal } = {}) {
  const scope = getWorkspaceContext();
  const stored = conversationContext?.lastConsultationSearch;
  const context = stored && scope?.id && stored.sectorId === scope.id && stored.generation === scope.generation ? stored.request : null;
  const intent = context ? parseConsultationQuestion(question, { context }) : consultationIntentFromHistory(question, history);
  if (!intent) return null;
  if (!user?.id || user.active === false || !canUserViewRoute(user, '/consulta-pedidos')) return { content: 'Seu perfil não possui acesso à Consulta de Lotes e Pedidos.', actions: [], mode: 'consultation_navigation' };
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  const answer = consultationNavigationAnswer(intent);
  answer.contextPatch = { lastConsultationSearch: { sectorId: scope?.id, generation: scope?.generation, request: intent.request } };
  if (!includeData || intent.help || intent.requiresTarget || !intent.request.searchText || !scope?.id) return answer;
  const result = await searchOrderConsultation({ mode: intent.request.searchMode, text: intent.request.searchText }, scope.id, signal);
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  if (getWorkspaceContext() !== scope) throw workspaceError();
  if (result?.sector_id !== scope.id || !Array.isArray(result.options) || result.options.some(option => !isConsultationTarget(option.kind, option.id))) throw new Error('A busca não confirmou os registros do setor atual. Selecione o setor novamente.');
  if (!result.options.length) return { ...answer, content: `Nenhum registro autorizado encontrado para “${intent.request.searchText}”. Confira o código, incluindo os zeros à esquerda.`, actions: [{ label:'Abrir consulta',path:consultationSearchHref(intent.request) }] };
  const options = result.options.slice(0, 5);
  const { searchMode: _mode, searchText: _text, ...filters } = intent.request;
  return { ...answer,
    content: result.options.length === 1 && !result.has_more
      ? `Localizei ${options[0].label || 'o registro'} ${options[0].code}. Abra o detalhamento autorizado com os filtros solicitados.`
      : `Encontrei mais de um registro para “${intent.request.searchText}”. Escolha o lote, pedido ou peça correto; não presumi um vínculo.${result.has_more || result.options.length > 5 ? ' Há mais opções na consulta completa.' : ''}`,
    actions: options.map(option => ({ label:[option.label,option.code,option.context].filter(Boolean).join(' · '), path:consultationSearchHref({ ...filters,kind:option.kind,id:option.id }) }))
      .concat(result.has_more || result.options.length > 5 ? [{label:'Ver todas as opções',path:consultationSearchHref(intent.request)}] : []),
  };
}
