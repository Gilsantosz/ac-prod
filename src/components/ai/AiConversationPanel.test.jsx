import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as testingRender, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import AiConversationPanel from './AiConversationPanel';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
function render(ui) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return testingRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}
const mocks = vi.hoisted(() => ({ ask: vi.fn(), status: vi.fn(), scope: null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope }));
vi.mock('@/lib/ai/aiConversationService', () => ({ askConversation: mocks.ask, getConversationStatus: mocks.status }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [{ id: 'lsm', name: 'LSM' }, { id: 'cs', name: 'CS' }], error: null }) }) }) }) } }));
vi.mock('@/components/industrial', () => ({ IndustrialSectionCard: ({ children }) => <section>{children}</section> }));
vi.mock('./AiAssistantPanel', () => ({ default: () => <div>Modo legado preservado</div> }));
const user = { id: 'user-a', role: 'manager' };
async function ready() { await screen.findByText(/Motor conversacional configurado/); }
function send(text) { fireEvent.change(screen.getByLabelText('Pergunta para a IA'), { target: { value: text } }); fireEvent.click(screen.getByLabelText('Enviar pergunta')); }
beforeEach(() => { vi.clearAllMocks(); mocks.scope = { id: 'lsm', generation: 1, accountId: user.id }; mocks.status.mockResolvedValue({ conversational: true, webSearch: false }); mocks.ask.mockResolvedValue({ content: 'Resposta contextual validada' }); });
afterEach(cleanup);
describe('Conversa consultiva preserva o modo operacional', () => {
  it('consulta sempre os dados do sistema e não oferece pesquisa na internet', async () => { render(<AiConversationPanel user={user} />); await ready(); expect(screen.queryByLabelText(/Pesquisar web/)).toBeNull(); expect(screen.queryByLabelText(/Consultar dados/)).toBeNull(); expect(screen.getByText('Somente dados do sistema')).toBeTruthy(); await waitFor(() => expect(screen.getByLabelText('Setor da análise').value).toBe('lsm')); send('Vamos debater liderança'); await screen.findByText('Resposta contextual validada'); expect(mocks.ask).toHaveBeenCalledWith('Vamos debater liderança', expect.objectContaining({ includeData: true, sectorId: 'lsm' })); expect(mocks.ask.mock.calls[0][1]).not.toHaveProperty('webSearch'); expect(screen.getByLabelText('Copiar resposta')).toBeTruthy(); });
  it('exige seleção de setor antes de perguntar', async () => { mocks.scope = null; render(<AiConversationPanel user={user} />); await ready(); await screen.findByRole('option', { name: 'CS' }); send('Analise os dados'); await screen.findByText('Selecione o setor para consultar os dados da operação.'); expect(mocks.ask).not.toHaveBeenCalled(); });
  it('comandos continuam em componente separado sem inferência automática', async () => { render(<AiConversationPanel user={user} />); await ready(); fireEvent.click(screen.getByRole('button', { name: /Comandos e relatórios/ })); expect(screen.getByText('Modo legado preservado')).toBeTruthy(); expect(mocks.ask).not.toHaveBeenCalled(); });
  it('cancelar impede resposta atrasada de reaparecer', async () => { let resolve; mocks.ask.mockImplementation(() => new Promise((done) => { resolve = done; })); render(<AiConversationPanel user={user} />); await ready(); send('Pergunta demorada'); fireEvent.click(await screen.findByLabelText('Cancelar espera')); await act(async () => { resolve({ content: 'Resposta tardia' }); }); expect(screen.queryByText('Resposta tardia')).toBeNull(); expect(screen.getByLabelText('Enviar pergunta')).toBeTruthy(); });
  it('mudança de usuário limpa conversa', async () => { const view = render(<AiConversationPanel user={user} />); await ready(); send('Conversa anterior'); await screen.findByText('Resposta contextual validada'); view.rerender(<AiConversationPanel user={{ ...user, id: 'user-b' }} />); await waitFor(() => expect(screen.queryByText('Resposta contextual validada')).toBeNull()); });
  it('troca de setor limpa histórico em vez de misturar operações', async () => { render(<AiConversationPanel user={user} />); await ready(); mocks.scope = null; fireEvent.change(await screen.findByLabelText('Setor da análise'), { target: { value: 'lsm' } }); await screen.findByRole('option', { name: 'CS' }); fireEvent.change(screen.getByLabelText('Setor da análise'), { target: { value: 'lsm' } }); send('Analise LSM'); await screen.findByText('Resposta contextual validada'); fireEvent.change(screen.getByLabelText('Setor da análise'), { target: { value: 'cs' } }); expect(screen.queryByText('Resposta contextual validada')).toBeNull(); send('Analise CS'); await waitFor(() => expect(mocks.ask).toHaveBeenLastCalledWith('Analise CS', expect.objectContaining({ sectorId: 'cs', history: [] }))); });
  it('HTML e imagens remotas do modelo não são executados', async () => { mocks.ask.mockResolvedValue({ content: '<script>alert(1)</script>\n![track](https://example.org/pixel)\nTexto seguro' }); const { container } = render(<AiConversationPanel user={user} />); await ready(); send('Teste'); await screen.findByText('Texto seguro'); expect(container.querySelector('script')).toBeNull(); expect(container.querySelector('img')).toBeNull(); });
  it('abre a consulta filtrada dentro do app e ignora ações de navegação não autorizadas', async () => {
    const path='/consulta-pedidos?searchMode=barcode&searchText=00000002';
    mocks.ask.mockResolvedValue({content:'Consulta preparada',actions:[{label:'Abrir consulta filtrada',path},{label:'Não permitido',path:'/usuarios?delete=true'},{label:'Script',path:'javascript:alert(1)'}]});
    function Location(){const location=useLocation();return <output data-testid="chat-route">{location.pathname}{location.search}</output>;}
    render(<MemoryRouter initialEntries={['/ia-operacional']}><AiConversationPanel user={user}/><Location/></MemoryRouter>);
    await ready();send('Buscar rastreabilidade 00000002');
    const link=await screen.findByRole('link',{name:'Abrir consulta filtrada'});expect(link).toHaveAttribute('href',path);
    expect(screen.queryByRole('link',{name:'Não permitido'})).not.toBeInTheDocument();expect(screen.queryByRole('link',{name:'Script'})).not.toBeInTheDocument();
    fireEvent.click(link);expect(screen.getByTestId('chat-route')).toHaveTextContent(path);
  });
});



it('encaminha o cache da página e somente o histórico anterior de texto', async () => {
  mocks.ask.mockResolvedValueOnce({ content: 'Primeira resposta', contextPatch: { private: 'NOT_HISTORY' } });
  render(<AiConversationPanel user={user} />); await ready();
  send('pedido 000123'); await screen.findByText('Primeira resposta'); send('medida2600x120');
  await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(2));
  expect(mocks.ask.mock.calls[1][1]).toMatchObject({ history: [{ role: 'user', content: 'pedido 000123' }, { role: 'assistant', content: 'Primeira resposta' }] });
  expect(mocks.ask.mock.calls[1][1].queryClient).toBeInstanceOf(QueryClient);
  expect(mocks.ask.mock.calls[1][1].queryClient).toBe(mocks.ask.mock.calls[0][1].queryClient);
});

it.each(['reset', 'generation'])('não revive consulta demorada após %s', async boundary => {
  let resolve; mocks.ask.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  mocks.scope = { id: 'sector-a', generation: 1, accountId: user.id };
  render(<AiConversationPanel user={user} />); await ready(); send('pedido 000123');
  await waitFor(() => expect(mocks.ask).toHaveBeenCalledOnce()); const signal = mocks.ask.mock.calls[0][1].signal;
  if (boundary === 'reset') fireEvent.click(screen.getByRole('button', { name: 'Nova conversa' }));
  else act(() => { mocks.scope = { ...mocks.scope, generation: 2 }; window.dispatchEvent(new Event('sector-workspace-changed')); });
  expect(signal.aborted).toBe(true);
  await act(async () => { resolve({ content: 'Resposta de contexto antigo' }); });
  expect(screen.queryByText('Resposta de contexto antigo')).not.toBeInTheDocument();
  send('medida2600x120'); await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(2));
  expect(mocks.ask.mock.calls[1][1].history).toEqual([]);
});
