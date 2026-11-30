import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as testingRender, screen } from '@testing-library/react';
import AiConversationPanel from './AiConversationPanel';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
function render(ui) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return testingRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}
const mocks = vi.hoisted(() => ({ ask: vi.fn(), status: vi.fn() }));
vi.mock('@/lib/ai/aiConversationService', () => ({ askConversation: mocks.ask, getConversationStatus: mocks.status }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [{ id: 'lsm', name: 'LSM' }], error: null }) }) }) }) } }));
vi.mock('./AiAssistantPanel', () => ({ default: () => <div>Legado</div> }));
beforeEach(() => { vi.clearAllMocks(); mocks.status.mockResolvedValue({ conversational: true, webSearch: true, webSearchProvider: 'parallel-free' }); });
afterEach(cleanup);
it('mesmo com o servidor anunciando pesquisa web, a tela não a oferece', async () => {
  render(<AiConversationPanel user={{ id: 'user-a' }} />);
  await screen.findByText(/Motor conversacional configurado/);
  expect(screen.queryByLabelText(/Pesquisar web/)).toBeNull();
  expect(screen.queryByText(/Pesquisa web/)).toBeNull();
});
it('erro na conexão tem mensagem e pode ser recuperado pelo botão', async () => {
  mocks.status.mockRejectedValueOnce(new Error('Não foi possível conectar à IA.'));
  render(<AiConversationPanel user={{ id: 'user-a' }} />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/Verificando conexão/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Verificar conexão'));
  await screen.findByText(/Motor conversacional configurado/);
});
