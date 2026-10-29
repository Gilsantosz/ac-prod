import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import { askLeoAssistant } from '@/lib/assistant/leoAssistant';
import LeoAssistantChat from './LeoAssistantChat';

const mocks = vi.hoisted(() => ({ search: vi.fn(), load: vi.fn(), action: vi.fn(), scope: null }));
vi.mock('@/config/appRoutes', () => ({ canUserViewRoute: () => true, activeAppRoutes: [], routeGroups: {}, getRouteAccess: () => ({}) }));
vi.mock('@/lib/orderConsultationService', () => ({ searchOrderConsultation: mocks.search, loadOrderConsultation: mocks.load }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
vi.mock('@/lib/ai/aiPromptService', () => ({ isOperationalAiQuestion: () => false, askOperationalCopilot: vi.fn() }));
vi.mock('@/lib/ai/aiProductionSearchService', () => ({ isProductionSearchQuestion: () => false, answerProductionQuestion: vi.fn() }));
vi.mock('@/lib/assistant/assistantData', () => ({ fetchLotSnapshot: vi.fn(), fetchProductionSnapshot: vi.fn() }));
vi.mock('@/lib/ai/aiActionExecutor', () => ({ executeAiAction: mocks.action }));
vi.mock('@/components/ui/LeoLogo', () => ({ default: () => <span>Leo</span> }));
vi.mock('@/lib/assistant/leoAssistant', async (original) => {
  const module = await original();
  return { ...module, askLeoAssistant: vi.fn(module.askLeoAssistant) };
});

const user = { id: 'user-a', role: 'admin', active: true };
const targetId = '11111111-1111-4111-8111-111111111111';
const clients = [];
const rawPiece = (n, piece_name) => ({ id: `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`, is_active: true, quantity: 1, piece_name, length: 120, width: 2600, height: 120, thickness: 18, material: 'MDF FREIJO', traceability_code: `0000000${n}`, route_steps: ['cut', 'edge'], completed_steps: ['cut'] });
const snapshot = () => ({ found: true, sector_id: 'sector-a', as_of: '2026-10-29T15:30:00Z', target: { kind: 'order', id: targetId, code: '000123' }, rows: decorateConsultationPieces([rawPiece(1, 'PAINEL 2600X120X18X120MM'), rawPiece(2, 'PAINEL 2600X1200X18MM')]) });
function mount(actor = user) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }); clients.push(client);
  const view = render(<LeoAssistantChat user={actor} />, { wrapper: ({ children }) => <QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider> });
  fireEvent.click(screen.getByLabelText('Abrir Copilot Industrial'));
  return { ...view, client };
}
async function send(question) {
  fireEvent.change(screen.getByLabelText('Mensagem para o Assistente Leo'), { target: { value: question } });
  fireEvent.click(screen.getByLabelText('Enviar mensagem'));
  await waitFor(() => expect(screen.queryByLabelText('Consultando dados')).not.toBeInTheDocument());
}
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.clearAllMocks(); mocks.scope = { id: 'sector-a', generation: 1, accountId: user.id };
  mocks.search.mockResolvedValue({ sector_id: 'sector-a', options: [{ kind: 'order', id: targetId, code: '000123', label: 'Pedido' }], has_more: false });
  mocks.load.mockImplementation(async () => snapshot());
});
afterEach(() => clients.splice(0).forEach(client => client.clear()));

describe('Copilot flutuante com consulta real e backend isolado', () => {
  it.each([
    ['medida antes do pedido', 'medida2600x120', 'pedido 000123'],
    ['medida depois do pedido', 'pedido 000123', 'medida2600x120'],
  ])('aplica e mostra o filtro de %s, sem incluir 1200 nem refazer a composição recente', async (_label, first, second) => {
    const { client } = mount();
    await send(first); await send(second);
    const answer = screen.getAllByText(/Fonte: composição autorizada/).at(-1);
    expect(answer).toHaveTextContent(/Encontrei 1 peça\(s\)/);
    expect(answer).toHaveTextContent('PAINEL 2600X120X18X120MM');
    expect(answer).not.toHaveTextContent('PAINEL 2600X1200');
    expect(mocks.load).toHaveBeenCalledTimes(1);
    const options = askLeoAssistant.mock.calls.at(-1)[1];
    expect(options.queryClient).toBe(client);
    expect(options.history).toHaveLength(2);
    expect(options.history[0]).toEqual({ role: 'user', content: first });
    expect(options.history[1].role).toBe('assistant');
    expect(options.history.some(message => message.role === 'user' && message.content === second)).toBe(false);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('explica filtro recebido sem inventar zero quando o pedido 149567 não existe', async () => {
    mocks.search.mockResolvedValue({ sector_id: 'sector-a', options: [], has_more: false });
    mount(); await send('pedido 149567'); await send('medida2600x120');
    const answer = screen.getAllByText(/não encontrado entre os registros autorizados/).at(-1);
    expect(answer).toHaveTextContent('149567'); expect(answer).toHaveTextContent('2600x120'); expect(answer).toHaveTextContent('não foi aplicado');
    expect(answer).not.toHaveTextContent('0 peça'); expect(mocks.load).not.toHaveBeenCalled();
  });

  it('restaura texto da mesma conversa e usa apenas usuários como alvos de busca', async () => {
    const first = mount(); await send('pedido 000123'); first.unmount();
    const key = localStorage.key(0);
    const saved = JSON.parse(localStorage.getItem(key));
    saved.at(-1).content = 'O assistente mencionou pedido 999999 como exemplo.';
    localStorage.setItem(key, JSON.stringify(saved));
    mount(); await send('medida2600x120');
    expect(mocks.search.mock.calls.at(-1)[0]).toEqual({ mode: 'order', text: '000123', authorizationRevision: expect.any(String) });
    expect(screen.getAllByText(/Fonte: composição autorizada/).at(-1)).toHaveTextContent(/Encontrei 1 peça\(s\)/);
    const persisted = Object.values(localStorage).join('');
    expect(persisted).not.toContain('contextPatch'); expect(persisted).not.toContain('lastConsultationSearch'); expect(persisted).not.toContain('pendingAction');
  });

  it('não persiste comandos, payloads operacionais ou contexto antigo para confirmação após restaurar', async () => {
    askLeoAssistant.mockResolvedValueOnce({ content: 'Envio preparado.', contextPatch: { lastReport: 'PRIVATE_REPORT', lastConsultationSearch: { request: { searchText: '999999' } } }, pendingAction: { payload: { recipient: 'PRIVATE_RECIPIENT' } }, actions: [{ label: 'Confirmar envio', action: 'confirm_pending_action' }] });
    const view = mount(); await send('Prepare um relatório');
    expect(screen.getByRole('button', { name: 'Confirmar envio' })).toBeInTheDocument();
    const persisted = Object.values(localStorage).join(''); expect(persisted).not.toMatch(/PRIVATE_REPORT|PRIVATE_RECIPIENT|contextPatch|pendingAction|confirm_pending_action/);
    view.unmount(); mount(); expect(screen.queryByRole('button', { name: 'Confirmar envio' })).not.toBeInTheDocument();
    await send('medida2600x120'); expect(screen.getByText(/Informe o lote/)).toBeInTheDocument();
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it('limpar remove alvo e filtros e não revive a resposta antiga', async () => {
    const slow = deferred(); mocks.load.mockReturnValueOnce(slow.promise);
    mount();
    fireEvent.change(screen.getByLabelText('Mensagem para o Assistente Leo'), { target: { value: 'pedido 000123' } }); fireEvent.click(screen.getByLabelText('Enviar mensagem'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
    const signal = askLeoAssistant.mock.calls[0][1].signal;
    fireEvent.click(screen.getByLabelText('Limpar conversa')); expect(signal.aborted).toBe(true);
    await act(async () => { slow.resolve(snapshot()); });
    expect(screen.queryByText(/Fonte: composição autorizada/)).not.toBeInTheDocument();
    await send('medida2600x120');
    expect(screen.getByText(/Informe o lote/)).toBeInTheDocument();
    expect(askLeoAssistant.mock.calls.at(-1)[1].history).toEqual([]);
  });

  it.each(['account', 'sector', 'generation', 'permissions'])('descarta resposta tardia e histórico após mudança de %s', async change => {
    const slow = deferred(); mocks.load.mockReturnValueOnce(slow.promise); const view = mount();
    fireEvent.change(screen.getByLabelText('Mensagem para o Assistente Leo'), { target: { value: 'pedido 000123' } }); fireEvent.click(screen.getByLabelText('Enviar mensagem'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce()); const signal = askLeoAssistant.mock.calls[0][1].signal;
    if (change === 'permissions') view.rerender(<LeoAssistantChat user={{ ...user, permissions: { view_order_consultation: false } }} />);
    else if (change === 'account') { mocks.scope = { ...mocks.scope, accountId: 'user-b', generation: 2 }; view.rerender(<LeoAssistantChat user={{ ...user, id: 'user-b' }} />); }
    else act(() => { mocks.scope = { ...mocks.scope, ...(change === 'sector' ? { id: 'sector-b' } : {}), generation: 2 }; window.dispatchEvent(new Event('sector-workspace-changed')); });
    expect(signal.aborted).toBe(true);
    fireEvent.click(screen.getByLabelText('Abrir Copilot Industrial'));
    await act(async () => { slow.resolve(snapshot()); });
    expect(screen.queryByText(/Fonte: composição autorizada/)).not.toBeInTheDocument();
    await send('medida2600x120'); expect(askLeoAssistant.mock.calls.at(-1)[1].history).toEqual([]);
    expect(screen.getByText(/Informe o lote/)).toBeInTheDocument();
  });

  it('mantém conversa e requisição quando apenas a ordem de permissões e células muda', async () => {
    const slow = deferred(); mocks.load.mockReturnValueOnce(slow.promise);
    const profile = { ...user, permissions: { view_order_consultation: true, view_reports: true }, managed_cells: ['A', 'B'] };
    const view = mount(profile);
    fireEvent.change(screen.getByLabelText('Mensagem para o Assistente Leo'), { target: { value: 'pedido 000123' } }); fireEvent.click(screen.getByLabelText('Enviar mensagem'));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce()); const signal = askLeoAssistant.mock.calls[0][1].signal;
    view.rerender(<LeoAssistantChat user={{ ...profile, permissions: { view_reports: true, view_order_consultation: true }, managed_cells: ['B', 'A'] }} />);
    expect(signal.aborted).toBe(false);
    await act(async () => { slow.resolve(snapshot()); });
    expect(screen.getByText(/Fonte: composição autorizada/)).toBeInTheDocument();
  });

  it('não ressuscita a consulta após assunto alheio', async () => {
    mount(); await send('pedido 000123'); await send('O que é OEE?'); await send('medida2600x120');
    expect(screen.getByText(/Informe o lote/)).toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(askLeoAssistant.mock.calls.at(-1)[1].conversationContext.lastConsultationSearch).toBeNull();
  });

  it('mostra a causa segura de falha, sem alegar resultado vazio', async () => {
    mocks.search.mockRejectedValue(new Error('Não foi possível atualizar a consulta. Confira a conexão e tente novamente.'));
    mount(); await send('pedido 000123');
    expect(screen.getByText('Não foi possível atualizar a consulta. Confira a conexão e tente novamente.')).toBeInTheDocument();
    expect(screen.queryByText(/não encontrado/)).not.toBeInTheDocument();
  });

  it('não exibe credenciais ou detalhes técnicos presentes no erro', async () => {
    mocks.search.mockRejectedValue(new Error('Bearer PRIVATE_TOKEN https://private.example.test/api'));
    mount(); await send('pedido 000123');
    expect(screen.getByText(/Não consegui consultar os dados agora/)).toBeInTheDocument();
    expect(screen.queryByText(/PRIVATE_TOKEN/)).not.toBeInTheDocument();
  });
});
