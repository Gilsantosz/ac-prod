import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TelegramDraftPreview from './TelegramDraftPreview';
import { newTelegramDraft } from '@/lib/telegramSchedules';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gestor' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'setor', generation: 1 }) }));
vi.mock('@/lib/telegramReports', () => ({ telegramReportAction: invoke, telegramErrorLabels: { REPORT_NO_ALERTS: 'Nada a apontar neste período. A mensagem não é enviada.' } }));
const show = draft => render(<QueryClientProvider client={new QueryClient()}><TelegramDraftPreview draft={draft} sectorName="LSM" botUsername="bot_de_teste" /></QueryClientProvider>);
beforeEach(() => { invoke.mockReset(); });

describe('prévia ao vivo do Telegram', () => {
  it('mostra o texto com negrito, avisa quando é exemplo e só consulta, sem salvar nem enviar', async () => {
    invoke.mockResolvedValue({ success: true, productiveDate: '2026-12-22', requestedDate: '2026-12-23', example: true, charts: [], parts: [{ index: 0, kind: 'text', text: '📊 *RELATÓRIO*\nTotal: 12 peças' }, { index: 1, kind: 'text', text: 'Continua' }] });
    show(newTelegramDraft());
    const chat = await screen.findByRole('region', { name: 'Mensagem no Telegram' });
    expect(within(chat).getByText('RELATÓRIO').tagName).toBe('STRONG');
    expect(chat).not.toHaveTextContent('*');
    expect(chat).toHaveTextContent('Mensagem 1 de 2 · 23:15');
    expect(screen.getByText('Ainda sem produção em 23/12. Exemplo com dados reais de 22/12.')).toBeInTheDocument();
    expect(screen.getByText('Fechamento de produção · 2º turno do mesmo dia, de segunda a sábado às 23:15.')).toBeInTheDocument();
    expect(invoke.mock.calls.map(([body]) => body.action)).toEqual(['preview_draft']);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('recipient');
  });

  it('mostra o botão dos lotes e o aviso de que não haveria envio', async () => {
    invoke.mockResolvedValue({ success: true, productiveDate: '2026-12-23', charts: [], parts: [{ index: 0, kind: 'text', text: '☄️ *Andamento dos lotes*', button: 'lots' }] });
    const { unmount } = show({ ...newTelegramDraft(), report_type: 'lot_progress' });
    expect(await screen.findByRole('link', { name: 'Abrir lotes no LeoFlow' })).toHaveAttribute('href', 'https://leoflow.net/consulta-pedidos');
    expect(screen.getByText('Dados reais do LSM, neste momento.')).toBeInTheDocument();
    unmount();
    invoke.mockResolvedValue({ success: true, productiveDate: '2026-12-23', charts: [], skipReason: 'REPORT_NO_ALERTS', parts: [{ index: 0, kind: 'text', text: 'Nenhum alerta' }] });
    show({ ...newTelegramDraft(), report_type: 'production_alerts' });
    expect(await screen.findByText('Nada a apontar neste período. A mensagem não é enviada.')).toBeInTheDocument();
  });

  it('sem turno não consulta; com falha oferece nova tentativa', async () => {
    show({ ...newTelegramDraft(), shift_filter: [] });
    expect(screen.getByText('Selecione pelo menos um turno para ver a mensagem.')).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockImplementation(async () => { throw Object.assign(new Error('REPORT_ACTION_INVALID'), { code: 'REPORT_ACTION_INVALID' }); });
    show(newTelegramDraft());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument());
    expect(screen.getByText(/ainda está sendo publicada/)).toBeInTheDocument();
  });
});
