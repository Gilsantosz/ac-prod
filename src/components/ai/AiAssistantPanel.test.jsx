import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import AiAssistantPanel from './AiAssistantPanel';
const mocks = vi.hoisted(() => ({ leo: vi.fn(), operational: vi.fn(), scope: null, isOperational: false }));
vi.mock('@/lib/assistant/leoAssistant', () => ({ askLeoAssistant: mocks.leo }));
vi.mock('@/lib/ai/aiPromptService', () => ({ askOperationalCopilot: mocks.operational, isOperationalAiQuestion: () => mocks.isOperational }));
vi.mock('@/lib/ai/aiActionExecutor', () => ({ executeAiAction: vi.fn() }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope }));
vi.mock('@/components/industrial', () => ({ IndustrialSectionCard: ({ children }) => <section>{children}</section> }));
const user = { id: 'user-a', active: true, role: 'admin' };
function mount() {
  const client = new QueryClient();
  const view = render(<AiAssistantPanel user={user} />, { wrapper: ({ children }) => <QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider> });
  return { ...view, client };
}
function send(question) { fireEvent.change(screen.getByRole('textbox'), { target: { value: question } }); fireEvent.click(screen.getByTitle('Enviar pergunta')); }
beforeEach(() => { vi.clearAllMocks(); mocks.scope = { id: 'sector-a', generation: 1, accountId: user.id }; mocks.isOperational = false; mocks.leo.mockResolvedValue({ content: 'Resposta Leo' }); mocks.operational.mockResolvedValue({ content: 'Resposta operacional' }); });

it.each([false, true])('envia o histórico anterior e cache ao dispatcher operacional=%s', async operational => {
  mocks.isOperational = operational; const { client } = mount(); const ask = operational ? mocks.operational : mocks.leo;
  send('pedido 000123'); await screen.findByText(operational ? 'Resposta operacional' : 'Resposta Leo'); send('medida2600x120');
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  expect(ask.mock.calls[1][1]).toMatchObject({ history: [{ role: 'user', content: 'pedido 000123' }, { role: 'assistant', content: operational ? 'Resposta operacional' : 'Resposta Leo' }] });
  expect(ask.mock.calls[1][1].queryClient).toBe(client); expect(ask.mock.calls[1][1].signal).toBeInstanceOf(AbortSignal);
});

it.each(['account', 'sector', 'generation', 'permissions', 'cell', 'managed_cells'])('descarta consulta atrasada e contexto ao trocar %s', async boundary => {
  let resolve; mocks.leo.mockImplementationOnce(() => new Promise(done => { resolve = done; })); const view = mount(); send('pedido 000123');
  await waitFor(() => expect(mocks.leo).toHaveBeenCalledOnce()); const signal = mocks.leo.mock.calls[0][1].signal;
  if (['permissions', 'cell', 'managed_cells'].includes(boundary)) view.rerender(<AiAssistantPanel user={{ ...user, [boundary]: boundary === 'permissions' ? { view_order_consultation: false } : boundary === 'cell' ? 'new-cell' : ['new-cell'] }} />);
  else if (boundary === 'account') view.rerender(<AiAssistantPanel user={{ ...user, id: 'user-b' }} />);
  else act(() => { mocks.scope = { ...mocks.scope, ...(boundary === 'sector' ? { id: 'sector-b' } : {}), generation: 2 }; window.dispatchEvent(new Event('sector-workspace-changed')); });
  expect(signal.aborted).toBe(true); await act(async () => { resolve({ content: 'Resposta anterior', contextPatch: { lastConsultationSearch: 'STALE' } }); });
  expect(screen.queryByText('Resposta anterior')).not.toBeInTheDocument(); send('medida2600x120');
  await waitFor(() => expect(mocks.leo).toHaveBeenCalledTimes(2)); expect(mocks.leo.mock.calls[1][1].history).toEqual([]);
  expect(mocks.leo.mock.calls[1][1].conversationContext.lastConsultationSearch).toBeUndefined();
});
