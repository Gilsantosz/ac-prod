import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TelegramReportControls from './TelegramReportControls';
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'supervisor' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector' }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [] }) }));
vi.mock('@/hooks/useReportContacts', () => ({ useReportGroupMembers: () => ({ data: [], isSuccess: true }) }));
vi.mock('@/lib/reportAudience', () => ({ reportAudienceReadiness: () => ({ ready: true, known: true, pending: [] }) }));
vi.mock('@/lib/telegramReports', () => ({ telegramReportAction: async () => ({ configured: true, capacityConfirmed: true, sector: { name: 'LSM' }, destinations: [], schedules: [], runs: [], restrictedSchedules: [{ id: 'broad', enabled: true, next_run_at: '2026-10-26T21:46:00Z', last_sent_at: '2026-10-25T21:50:00Z' }] }), telegramStatusLabels: {}, telegramErrorLabels: {} }));
describe('sector-wide Telegram status for a supervisor', () => {
  it('shows active automation without controls that would widen the supervisor scope', async () => {
    render(<QueryClientProvider client={new QueryClient()}><TelegramReportControls /></QueryClientProvider>);
    expect(await screen.findByText('Envio automático ativo')).toBeVisible();
    expect(screen.getByText(/Próximo envio:/)).toBeVisible();
    expect(screen.getByText(/Último envio aceito:/)).toBeVisible();
    expect(screen.queryByText(/Nenhum agendamento Telegram/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preparar teste' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar envio' })).toBeNull();
  });
});
