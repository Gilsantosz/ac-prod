import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askConversation, getConversationStatus } from './aiConversationService';
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), audit: vi.fn(), consultation: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getSession: mocks.getSession } } }));
vi.mock('@/lib/runtimeEnvironment', () => ({ runtimeEnvironment: { isTest: false, supabaseAnonKey: 'sb_publishable_test' } }));
vi.mock('./aiAuditService', () => ({ recordAiRequest: mocks.audit }));
vi.mock('./aiConsultationSearchService', () => ({ answerConsultationQuestion: mocks.consultation }));
beforeEach(() => { mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'test-session' } } }); mocks.audit.mockResolvedValue({ persisted: true }); mocks.consultation.mockResolvedValue(null); vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ content: 'Resposta', webSearch: true }))); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe('Conexão do Copilot', () => {
  it('não deixa a verificação infinita quando getSession trava', async () => {
    vi.useFakeTimers(); mocks.getSession.mockImplementation(() => new Promise(() => {}));
    const result = getConversationStatus().catch((error) => error);
    await vi.advanceTimersByTimeAsync(12001);
    expect((await result).message).toContain('12 segundos'); expect(fetch).not.toHaveBeenCalled();
  });
  it('traduz Failed to fetch sem mandar desativar segurança', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(getConversationStatus()).rejects.toThrow('Não foi possível conectar à IA');
  });
  it('identifica bloqueio CSP especificamente', async () => {
    fetch.mockImplementation(async () => {
      const event = new Event('securitypolicyviolation');
      Object.defineProperties(event, { effectiveDirective: { value: 'connect-src' }, blockedURI: { value: 'https://ac-prod2.gilsantos-pereira.workers.dev/api/copilot/status' } });
      document.dispatchEvent(event); throw new TypeError('Failed to fetch');
    });
    await expect(getConversationStatus()).rejects.toThrow('não desative a segurança');
  });
  it('pesquisa não envia histórico nem identificação de setor/célula', async () => {
    await askConversation('Pareto', { user: { id: 'user-a' }, webSearch: true, history: [{ role: 'user', content: 'PRIVATE_HISTORY' }], sectorId: 'PRIVATE_SECTOR', cell: 'PRIVATE_CELL' });
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.history).toEqual([]); expect(payload.sectorId).toBe(''); expect(payload.cell).toBe('');
    expect(fetch.mock.calls[0][0]).toBe('https://ac-prod2.gilsantos-pereira.workers.dev/api/copilot/chat');
    expect(mocks.consultation).not.toHaveBeenCalled();
  });
  it('uma auditoria lenta não esconde a resposta recebida', async () => {
    vi.useFakeTimers(); mocks.audit.mockImplementation(() => new Promise(() => {}));
    const pending = askConversation('Pareto', { user: { id: 'user-a' } });
    await vi.advanceTimersByTimeAsync(3100);
    const answer = await pending;
    expect(answer.content).toBe('Resposta'); expect(answer.auditWarning).toContain('não foi confirmado');
  });
  it('cancelamento externo também interrompe espera do SDK', async () => {
    mocks.getSession.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = getConversationStatus(controller.signal).catch((error) => error);
    controller.abort(); expect((await pending).name).toBe('AbortError');
  });
  it('uma busca de navegação reconhecida não consulta o modelo, sessão ou auditoria de IA', async () => {
    mocks.consultation.mockResolvedValue({ mode: 'consultation_navigation', actions: [{ path: '/consulta-pedidos?searchMode=order&searchText=000123' }] });
    const answer=await askConversation('Buscar pedido 000123',{user:{id:'user-a',role:'admin',active:true},includeData:false});
    expect(answer.mode).toBe('consultation_navigation');expect(answer.actions[0].path).toBe('/consulta-pedidos?searchMode=order&searchText=000123');
    expect(fetch).not.toHaveBeenCalled();expect(mocks.getSession).not.toHaveBeenCalled();expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('reutiliza histórico, cache e sinal na consulta sem duplicar a pergunta atual', async () => {
    const question = 'E as peças pendentes?';
    const history = Object.freeze([
      Object.freeze({ role: 'user', content: 'Buscar lote 15955' }),
      Object.freeze({ role: 'assistant', content: 'Lote localizado.' }),
    ]);
    const user = { id: 'user-a' };
    const queryClient = { fetchQuery: vi.fn() };
    const signal = new AbortController().signal;
    const response = { content: 'Peças pendentes.', actions: [], mode: 'consultation_navigation' };
    mocks.consultation.mockResolvedValue(response);

    const answer = await askConversation(question, { user, history, queryClient, signal, includeData: true });

    expect(mocks.consultation).toHaveBeenCalledExactlyOnceWith(question, expect.objectContaining({ user, history, queryClient, signal, includeData: true }));
    const forwarded = mocks.consultation.mock.calls[0][1];
    expect(forwarded.history).toBe(history);
    expect(forwarded.queryClient).toBe(queryClient);
    expect(forwarded.signal).toBe(signal);
    expect(history).toHaveLength(2);
    expect(history.some((message) => message.content === question)).toBe(false);
    expect(answer).toEqual({ ...response, generatedAt: expect.any(String), webUsed: false, sources: [] });
    expect(Number.isFinite(Date.parse(answer.generatedAt))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('mantém compatibilidade sem opções e usa histórico vazio na consulta', async () => {
    await expect(askConversation('Conversa aberta')).resolves.toEqual(expect.objectContaining({ content: 'Resposta' }));
    expect(mocks.consultation).toHaveBeenCalledExactlyOnceWith('Conversa aberta', expect.objectContaining({ user: undefined, history: [], includeData: false }));
    expect(JSON.parse(fetch.mock.calls[0][1].body).history).toEqual([]);
  });
});

