import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as testingRender, screen, waitFor } from '@testing-library/react';
import AiConversationPanel from './AiConversationPanel';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
function render(ui) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return testingRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}
const mocks = vi.hoisted(() => ({ ask: vi.fn(), status: vi.fn() }));
vi.mock('@/lib/ai/aiConversationService', () => ({ askConversation: mocks.ask, getConversationStatus: mocks.status }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [{ id: 'lsm', name: 'LSM' }], error: null }) }) }) }) } }));
vi.mock('@/components/industrial', () => ({ IndustrialSectionCard: ({ children }) => <section>{children}</section> }));
vi.mock('./AiAssistantPanel', () => ({ default: () => <div>Legado</div> }));
beforeEach(() => { vi.clearAllMocks(); mocks.status.mockResolvedValue({ conversational: true, webSearch: true, webSearchProvider: 'parallel-free' }); mocks.ask.mockResolvedValue({ content: 'Resultado [1]', webUsed: true, model: null, generatedAt: '2026-09-28T15:00:00Z', sources: [{ url: 'https://asq.org/quality-resources/pareto', title: 'ASQ Pareto', number: 1 }] }); });
afterEach(cleanup);
it('habilita pesquisa gratuita e separa dados internos antes de enviar', async () => {
  render(<AiConversationPanel user={{ id: 'user-a' }} />);
  await screen.findByText(/Pesquisa web disponível/);
  const checkbox = screen.getByLabelText(/Pesquisar web/);
  expect(checkbox.disabled).toBe(false);
  fireEvent.click(screen.getByLabelText(/Consultar dados/));
  fireEvent.click(checkbox);
  expect(screen.getByLabelText(/Consultar dados/).checked).toBe(false);
  fireEvent.change(screen.getByLabelText('Pergunta para a IA'), { target: { value: 'Pesquise sobre Pareto' } });
  fireEvent.click(screen.getByLabelText('Enviar pergunta'));
  await waitFor(() => expect(mocks.ask).toHaveBeenCalledWith('Pesquise sobre Pareto', expect.objectContaining({ webSearch: true, includeData: false, history: [] })));
  const source = await screen.findByRole('link', { name: '[1] ASQ Pareto' });
  expect(source.getAttribute('href')).toBe('https://asq.org/quality-resources/pareto');
  expect(screen.getByText(/Internet consultada/)).toBeTruthy();
});
it('erro na conexão tem mensagem e pode ser recuperado pelo botão', async () => {
  mocks.status.mockRejectedValueOnce(new Error('Não foi possível conectar à IA.'));
  render(<AiConversationPanel user={{ id: 'user-a' }} />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/Verificando conexão/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Verificar conexão'));
  await screen.findByText(/Pesquisa web disponível/);
  expect(screen.getByLabelText(/Pesquisar web/).disabled).toBe(false);
});

