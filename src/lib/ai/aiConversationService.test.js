import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askConversation, getConversationStatus } from './aiConversationService';
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), audit: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getSession: mocks.getSession } } }));
vi.mock('@/lib/runtimeEnvironment', () => ({ runtimeEnvironment: { isTest: false, supabaseAnonKey: 'sb_publishable_test' } }));
vi.mock('./aiAuditService', () => ({ recordAiRequest: mocks.audit }));
beforeEach(() => { mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'test-session' } } }); mocks.audit.mockResolvedValue({ persisted: true }); vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ content: 'Resposta', webSearch: true }))); });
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
    const answer=await askConversation('Buscar pedido 000123',{user:{id:'user-a',role:'admin',active:true},includeData:false});
    expect(answer.mode).toBe('consultation_navigation');expect(answer.actions[0].path).toBe('/consulta-pedidos?searchMode=order&searchText=000123');
    expect(fetch).not.toHaveBeenCalled();expect(mocks.getSession).not.toHaveBeenCalled();expect(mocks.audit).not.toHaveBeenCalled();
  });
});

