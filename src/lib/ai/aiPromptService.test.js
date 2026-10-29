import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askOperationalCopilot } from './aiPromptService';

const mocks = vi.hoisted(() => ({
  consultation: vi.fn(), capabilities: vi.fn(), action: vi.fn(),
  fetchContext: vi.fn(), analyze: vi.fn(), format: vi.fn(), audit: vi.fn(),
}));
vi.mock('./aiConsultationSearchService', () => ({ answerConsultationQuestion: mocks.consultation }));
vi.mock('./aiCapabilityService', () => ({ listAiCapabilities: mocks.capabilities }));
vi.mock('./aiActionRouter', () => ({ routeAction: mocks.action }));
vi.mock('./aiContextService', () => ({ fetchAiContext: mocks.fetchContext }));
vi.mock('./aiInsightService', () => ({ analyzeProductionContext: mocks.analyze, formatInsightAnswer: mocks.format }));
vi.mock('./aiAuditService', () => ({ recordAiRequest: mocks.audit }));
vi.mock('@/lib/assistant/assistantEngine', () => ({ normalizeText: (value) => value.toLowerCase() }));

beforeEach(() => {
  mocks.consultation.mockResolvedValue(null);
  mocks.capabilities.mockResolvedValue(['production']);
  mocks.action.mockResolvedValue(null);
  mocks.fetchContext.mockResolvedValue({ filters: {}, sources: ['production_entries'] });
  mocks.analyze.mockReturnValue({});
  mocks.format.mockReturnValue('Análise operacional.');
  mocks.audit.mockResolvedValue({ persisted: true });
});

describe('Encaminhamento do Copilot operacional', () => {
  it('encaminha o histórico sem anexar a pergunta atual e compartilha cache e sinal com a consulta', async () => {
    const question = 'E somente as pendentes?';
    const history = Object.freeze([
      Object.freeze({ role: 'user', content: 'Buscar lote 15955' }),
      Object.freeze({ role: 'assistant', content: 'Lote localizado.' }),
    ]);
    const options = {
      user: { id: 'user-a' }, history,
      conversationContext: { lastConsultationSearch: { request: { searchText: '15955' } } },
      queryClient: { fetchQuery: vi.fn() }, signal: new AbortController().signal,
    };
    const answer = { content: 'Peças pendentes do lote.', mode: 'consultation_navigation' };
    mocks.consultation.mockResolvedValue(answer);

    await expect(askOperationalCopilot(question, options)).resolves.toBe(answer);

    expect(mocks.consultation).toHaveBeenCalledExactlyOnceWith(question, expect.objectContaining(options));
    const forwarded = mocks.consultation.mock.calls[0][1];
    expect(forwarded.history).toBe(history);
    expect(forwarded.queryClient).toBe(options.queryClient);
    expect(forwarded.signal).toBe(options.signal);
    expect(history).toHaveLength(2);
    expect(history.some((message) => message.content === question)).toBe(false);
    expect(mocks.capabilities).not.toHaveBeenCalled();
    expect(mocks.action).not.toHaveBeenCalled();
    expect(mocks.fetchContext).not.toHaveBeenCalled();
    expect(mocks.analyze).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('mantém o fluxo operacional existente quando a consulta não se aplica', async () => {
    const user = { id: 'user-a' };
    const conversationContext = { previousFocus: 'production' };

    await expect(askOperationalCopilot('Produtividade de hoje', { user, conversationContext })).resolves.toEqual({
      content: 'Análise operacional.',
      actions: [{ label: 'Ver análise completa', path: '/ia-operacional' }],
      context: { capabilities: ['production'] },
    });

    expect(mocks.capabilities).toHaveBeenCalledExactlyOnceWith(user);
    expect(mocks.action).toHaveBeenCalledWith('Produtividade de hoje', { user, conversationContext: { previousFocus: 'production', capabilities: ['production'] } });
    expect(mocks.fetchContext).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ user, prompt: 'Produtividade de hoje', intent: 'production_analysis' }));
  });

  it('aceita chamadas sem opções ou histórico', async () => {
    await expect(askOperationalCopilot('Produtividade de hoje')).resolves.toEqual(expect.objectContaining({ content: 'Análise operacional.' }));
    expect(mocks.consultation).toHaveBeenCalledOnce();
    expect(mocks.consultation.mock.calls[0][1].user).toBeUndefined();
    expect(mocks.capabilities).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});
