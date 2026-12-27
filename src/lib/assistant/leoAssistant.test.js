import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askLeoAssistant } from './leoAssistant';

const mocks = vi.hoisted(() => ({
  consultation: vi.fn(), operational: vi.fn(), isOperational: vi.fn(),
  production: vi.fn(), isProduction: vi.fn(), classify: vi.fn(),
  fetchLot: vi.fn(), fetchProduction: vi.fn(), piece: vi.fn(),
  conversation: vi.fn(), workspace: vi.fn(),
}));
vi.mock('@/lib/ai/aiConversationService', () => ({ askConversation: mocks.conversation }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: mocks.workspace }));
vi.mock('@/lib/ai/aiConsultationSearchService', () => ({ answerConsultationQuestion: mocks.consultation }));
vi.mock('@/lib/ai/aiPromptService', () => ({ askOperationalCopilot: mocks.operational, isOperationalAiQuestion: mocks.isOperational }));
vi.mock('@/lib/ai/aiProductionSearchService', () => ({ answerProductionQuestion: mocks.production, isProductionSearchQuestion: mocks.isProduction }));
vi.mock('@/lib/ai/aiPieceSearchService', async () => ({ answerPieceQuestion: mocks.piece,
  isPieceDetailQuestion: (await import('../../../shared/pieceAnswers.mjs')).isPieceDetailQuestion }));
vi.mock('./assistantData', () => ({ fetchLotSnapshot: mocks.fetchLot, fetchProductionSnapshot: mocks.fetchProduction }));
vi.mock('./assistantEngine', () => ({
  buildInsightsAnswer: vi.fn(), buildLotAnswer: vi.fn(), classifyAssistantIntent: mocks.classify,
  extractLotSearch: vi.fn(), findNavigationTopic: vi.fn(), NAVIGATION_TOPICS: [],
  canAccessTopic: vi.fn(), normalizeText: (value) => value.toLowerCase(),
}));

beforeEach(() => {
  mocks.consultation.mockResolvedValue(null);
  mocks.isOperational.mockReturnValue(false);
  mocks.isProduction.mockReturnValue(false);
  mocks.classify.mockReturnValue('greeting');
  mocks.piece.mockResolvedValue(null);
  mocks.workspace.mockReturnValue(null);
  mocks.conversation.mockReset();
});

describe('Encaminhamento do assistente Leo', () => {
  it('encaminha o histórico original, cache e cancelamento e retorna uma consulta reconhecida', async () => {
    const question = 'E as peças pendentes?';
    const history = Object.freeze([
      Object.freeze({ role: 'user', content: 'Buscar lote 15955' }),
      Object.freeze({ role: 'assistant', content: 'Lote localizado.' }),
    ]);
    const user = { id: 'user-a' };
    const conversationContext = { lastConsultationSearch: { request: { searchText: '15955' } } };
    const queryClient = { fetchQuery: vi.fn() };
    const signal = new AbortController().signal;
    const answer = { content: 'Consulta autorizada.', mode: 'consultation_navigation' };
    mocks.consultation.mockResolvedValue(answer);

    await expect(askLeoAssistant(question, { user, history, conversationContext, queryClient, signal })).resolves.toBe(answer);

    expect(mocks.consultation).toHaveBeenCalledExactlyOnceWith(question, expect.objectContaining({ user, history, conversationContext, queryClient, signal }));
    const forwarded = mocks.consultation.mock.calls[0][1];
    expect(forwarded.history).toBe(history);
    expect(forwarded.queryClient).toBe(queryClient);
    expect(forwarded.signal).toBe(signal);
    expect(history).toHaveLength(2);
    expect(history.some((message) => message.content === question)).toBe(false);
    expect(mocks.isOperational).not.toHaveBeenCalled();
    expect(mocks.operational).not.toHaveBeenCalled();
    expect(mocks.isProduction).not.toHaveBeenCalled();
    expect(mocks.production).not.toHaveBeenCalled();
    expect(mocks.classify).not.toHaveBeenCalled();
    expect(mocks.fetchLot).not.toHaveBeenCalled();
    expect(mocks.fetchProduction).not.toHaveBeenCalled();
  });

  it('preserva as opções na rota operacional quando a consulta não reconhece a pergunta', async () => {
    const question = 'Análise de produtividade';
    const context = {
      user: { id: 'user-a' },
      conversationContext: { previousFocus: 'production' },
      history: [{ role: 'user', content: 'Resumo de ontem' }],
      queryClient: { fetchQuery: vi.fn() },
      signal: new AbortController().signal,
    };
    const answer = { content: 'Análise operacional.' };
    mocks.isOperational.mockReturnValue(true);
    mocks.operational.mockResolvedValue(answer);

    await expect(askLeoAssistant(question, context)).resolves.toBe(answer);

    expect(mocks.operational).toHaveBeenCalledExactlyOnceWith(question, expect.objectContaining(context));
    expect(mocks.operational.mock.calls[0][1].history).toBe(context.history);
    expect(mocks.isProduction).not.toHaveBeenCalled();
    expect(mocks.classify).not.toHaveBeenCalled();
  });

  it('continua aceitando chamadas sem contexto opcional', async () => {
    await expect(askLeoAssistant('Olá')).resolves.toEqual(expect.objectContaining({ content: expect.stringContaining('Olá!') }));
    expect(mocks.consultation).toHaveBeenCalledOnce();
    expect(mocks.consultation.mock.calls[0][0]).toBe('Olá');
    expect(mocks.consultation.mock.calls[0][1].user).toBeUndefined();
  });

  it('pergunta de medida/material de peça sem código vai para a busca de peças do setor', async () => {
    const answer = { content: 'Filete', mode: 'piece_search' };
    mocks.piece.mockResolvedValue(answer);
    await expect(askLeoAssistant('Qual a espessura do filete miranda?', { user: { id: 'u' } })).resolves.toBe(answer);
    expect(mocks.piece).toHaveBeenCalledTimes(1);
  });

  it('pergunta de produção com a palavra peças não vira busca de peças', async () => {
    mocks.classify.mockReturnValue('greeting');
    await askLeoAssistant('Quantas peças produzimos hoje?', { user: { id: 'u' } });
    expect(mocks.piece).not.toHaveBeenCalled();
  });
});

describe('Perguntas que os atalhos não resolvem', () => {
  const SECTOR = 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d';
  it('continuação "qual deles pode acabar primeiro?" vai ao agente com o histórico do setor aberto', async () => {
    mocks.workspace.mockReturnValue({ id: SECTOR });
    mocks.conversation.mockResolvedValue({ content: 'O lote 16033 termina primeiro: falta 1 peça.' });
    const history = [{ role: 'assistant', content: 'Lotes em andamento: 16033 (99,9%), 16075 (93,3%)' }];
    const answer = await askLeoAssistant('qual deles pode acabar primeiro?', { user: { id: 'u' }, history });
    expect(mocks.consultation).not.toHaveBeenCalled();
    expect(mocks.conversation).toHaveBeenCalledWith('qual deles pode acabar primeiro?', expect.objectContaining({ includeData: true, sectorId: SECTOR, history }));
    expect(answer.content).toMatch(/16033/);
  });
  it('pergunta não reconhecida usa o agente em vez do texto fixo quando há setor', async () => {
    mocks.workspace.mockReturnValue({ id: SECTOR });
    mocks.classify.mockReturnValue('unknown');
    mocks.conversation.mockResolvedValue({ content: 'Resposta do agente.' });
    const answer = await askLeoAssistant('como anda a semana?', { user: { id: 'u' } });
    expect(answer.content).toBe('Resposta do agente.');
  });
  it('sem setor aberto mantém o texto de ajuda e não chama a IA', async () => {
    mocks.classify.mockReturnValue('unknown');
    const answer = await askLeoAssistant('como anda a semana?', { user: { id: 'u' } });
    expect(mocks.conversation).not.toHaveBeenCalled();
    expect(answer.content).toMatch(/Consigo responder/);
  });
});
