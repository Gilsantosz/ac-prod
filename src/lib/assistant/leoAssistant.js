import {
  buildInsightsAnswer,
  buildLotAnswer,
  classifyAssistantIntent,
  extractLotSearch,
  findNavigationTopic,
  NAVIGATION_TOPICS,
  canAccessTopic,
  normalizeText,
} from './assistantEngine';
import { fetchLotSnapshot, fetchProductionSnapshot } from './assistantData';
import { askOperationalCopilot, isOperationalAiQuestion } from '@/lib/ai/aiPromptService';
import { answerProductionQuestion, isProductionSearchQuestion } from '@/lib/ai/aiProductionSearchService';
import { answerConsultationQuestion } from '@/lib/ai/aiConsultationSearchService';
import { answerPieceQuestion, isPieceDetailQuestion } from '@/lib/ai/aiPieceSearchService';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { routeToAgent } from '../../../shared/consultationSearchIntent.mjs';

// Carregado só quando a pergunta vai para o agente (mantém o chat leve e isolado).
async function askAgent(question, options) {
  const { askConversation } = await import('@/lib/ai/aiConversationService');
  return askConversation(question, options);
}

function navigationResponse(topic) {
  return {
    content: `Use a tela “${topic.label}” para ${topic.description}. Posso abrir essa área para você.`,
    actions: [{ label: `Abrir ${topic.label}`, path: topic.path }],
  };
}

export async function askLeoAssistant(question, context = {}) {
  const { user, lastLotCode, currentPath, conversationContext, history, queryClient, signal } = context;
  // Perguntas de análise (mais atrasados, por quê, comparar, o que falta) vão para o
  // agente com os dados do setor aberto; os atalhos abaixo só localizam registros.
  const workspace = getWorkspaceContext();
  if (workspace?.id && routeToAgent(question, history || [])) {
    try {
      const answer = await askAgent(question, { user, history: history || [], includeData: true, sectorId: workspace.id, signal, queryClient });
      return { content: answer.content, actions: answer.actions || [], charts: answer.charts, mode: 'conversation' };
    } catch (error) {
      // Sem o agente (rede, cota, indisponível), segue para as respostas locais.
      if (error?.name === 'AbortError' || signal?.aborted) throw error;
    }
  }
  const consultation = await answerConsultationQuestion(question, { user, conversationContext, history, queryClient, signal });
  if (consultation) return consultation;
  // Medidas, material ou desenho de peças sem código: busca as peças do setor.
  if (isPieceDetailQuestion(question)) {
    const pieces = await answerPieceQuestion(question, { user, signal });
    if (pieces) return pieces;
  }
  if (isOperationalAiQuestion(question)) {
    return askOperationalCopilot(question, { user, conversationContext, history, queryClient, signal });
  }
  if (isProductionSearchQuestion(question)) {
    return answerProductionQuestion(question, { user });
  }
  const intent = classifyAssistantIntent(question, { lastLotCode });

  if (intent === 'lot_missing_code') {
    return {
      content: 'Informe o código do lote ou do pedido. Exemplo: “Qual a situação do lote LOTE-123?”',
      actions: [{ label: 'Abrir Kanban', path: '/rastreabilidade' }],
    };
  }

  if (intent === 'lot') {
    const search = extractLotSearch(question) || lastLotCode;
    const snapshot = await fetchLotSnapshot(search);
    if (!snapshot.matches.length) {
      return {
        content: `Não encontrei lote ou pedido correspondente a “${search}”. Confira o código e tente novamente.`,
        actions: [{ label: 'Buscar no Kanban', path: '/rastreabilidade' }],
      };
    }
    if (snapshot.matches.length > 1) {
      return {
        content: `Encontrei ${snapshot.matches.length} lotes. Informe um código mais completo:\n${snapshot.matches.map((lot) => `• ${lot.lot_code} · ${lot.production_orders?.order_code || 'pedido sem código'}`).join('\n')}`,
        actions: [{ label: 'Abrir Kanban', path: '/rastreabilidade' }],
      };
    }

    return {
      content: buildLotAnswer(snapshot),
      actions: [{ label: 'Abrir Kanban', path: '/rastreabilidade' }],
      context: { lastLotCode: snapshot.lot.lot_code },
    };
  }

  if (intent === 'insights') {
    const snapshot = await fetchProductionSnapshot();
    return {
      content: buildInsightsAnswer(snapshot),
      actions: [
        { label: 'Abrir Painéis', path: '/' },
        { label: 'Ver Ocorrências', path: '/ocorrencias' },
      ],
    };
  }

  if (intent === 'greeting') {
    return {
      content: 'Olá! Posso localizar lotes, explicar a situação completa da rota, analisar produtividade e levar você até a tela correta. O que deseja consultar?',
      suggestions: ['Situação de um lote', 'Insights dos últimos 7 dias', 'Como registrar produção?'],
    };
  }

  if (intent === 'thanks') {
    return { content: 'Por nada. Quando precisar, posso continuar acompanhando lotes e indicadores com você.' };
  }

  const normalized = normalizeText(question);

  if (/\boee\b/.test(normalized)) {
    return {
      content: 'O OEE mede a efetividade do processo combinando disponibilidade, performance e qualidade. No Leo Flow, ele ajuda a identificar se a perda vem de parada, ritmo abaixo do esperado ou refugo.',
      actions: [{ label: 'Abrir OEE', path: '/oee' }],
    };
  }

  if (/\beficiencia\b/.test(normalized)) {
    return {
      content: 'A eficiência compara o total produzido com a meta do período. Quando ela cai, cruze o resultado com paradas, refugo, célula e turno para encontrar a causa.',
      actions: [{ label: 'Abrir Painéis', path: '/' }],
    };
  }

  if (/\b(rastreabilidade|rota do lote)\b/.test(normalized)) {
    return {
      content: 'A rastreabilidade acompanha o lote desde a importação do Promob até corte, bordo, usinagem, marcenaria, separação, embalagem e expedição. Cada movimentação registrada forma o histórico consultado pelo assistente.',
      actions: [{ label: 'Abrir Kanban', path: '/rastreabilidade' }],
    };
  }

  if (/\bpromob\b/.test(normalized)) {
    return {
      content: 'A Integração Promob transforma pedidos importados em ordens, lotes e itens rastreáveis. Nessa área você acompanha configuração, importação e diferenças encontradas.',
      actions: [{ label: 'Abrir PCP / Importações', path: '/pcp' }],
    };
  }

  if (/onde (estou|fica essa tela)|qual (tela|pagina) estou/.test(normalized)) {
    const current = NAVIGATION_TOPICS.find((topic) => topic.path === currentPath && canAccessTopic(topic, user));
    if (current) return { content: `Você está em “${current.label}”, área usada para ${current.description}.` };
  }

  const topic = findNavigationTopic(question, user);
  if (topic && !workspace?.id) return navigationResponse(topic);

  // Nenhum atalho entendeu a pergunta (ex.: continuação como "qual deles acaba
  // primeiro?"): o agente responde com o histórico e as pesquisas do setor aberto,
  // em vez do texto fixo de ajuda.
  if (workspace?.id && !routeToAgent(question, history || [])) {
    try {
      const answer = await askAgent(question, { user, history: history || [], includeData: true, sectorId: workspace.id, signal, queryClient });
      return { content: answer.content, actions: topic ? navigationResponse(topic).actions : answer.actions || [], charts: answer.charts, mode: 'conversation' };
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) throw error;
    }
  }
  if (topic) return navigationResponse(topic);

  if (/o que (voce|vc) (faz|pode fazer)|como (voce|vc) ajuda|suas funcoes/.test(normalized)) {
    return {
      content: 'Posso consultar a situação completa de lotes e pedidos, mostrar etapas percorridas e pendentes, verificar embalagem e expedição, gerar insights produtivos e orientar a navegação pelo sistema.',
      suggestions: ['Localizar um lote', 'Analisar não conformidades', 'Prever riscos produtivos'],
    };
  }

  return {
    content: 'Consigo responder sobre etapas de lotes, produção, metas, OEE, qualidade, não conformidades, paradas, previsões, relatórios, e-mails agendados e todas as páginas liberadas para seu perfil. Informe o assunto, período, célula ou código do lote para uma resposta baseada nos registros do sistema.',
    suggestions: ['Etapas do lote 940004', 'Sugestões de qualidade hoje', 'Riscos para os próximos dias'],
  };
}

