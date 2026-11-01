import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({
  user: { id: 'manager-1', role: 'admin', active: true, permission_version: 1 },
  context: { id: 'sector-a', generation: 1 },
  count: vi.fn(), diagnose: vi.fn(), rpc: vi.fn(), navigate: vi.fn(),
}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: state.context }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => state.navigate }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: state.rpc } }));
vi.mock('@/lib/mesAlertsDashboard', () => ({ fetchActiveAlertCount: state.count }));
vi.mock('@/lib/operationalAlertService', () => ({
  ACTIVE_ALERTS_QUERY_KEY: ['unresolved-alerts-list'], runOperationalAlertDiagnostics: state.diagnose,
}));
import NotificationCenter from './NotificationCenter';

let client;
const shell = (props = {}) => <QueryClientProvider client={client}><NotificationCenter {...props} /></QueryClientProvider>;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  state.user = { id: 'manager-1', role: 'admin', active: true, permission_version: 1 };
  state.context = { id: 'sector-a', generation: 1 };
  state.count.mockResolvedValue(7);
  state.rpc.mockResolvedValue({ data: true });
  state.diagnose.mockResolvedValue({ success: true });
});
afterEach(() => { cleanup(); client.clear(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('lightweight notification shell', () => {
  it('shows the real sidebar count and closes navigation without running a diagnostic', async () => {
    state.count.mockResolvedValue(145);
    const onNavigate = vi.fn();
    render(shell({ variant: 'sidebar', expanded: true, onNavigate }));
    const button = await screen.findByRole('button', { name: 'Notificações. Abrir Alertas MES: 145 pendentes' });
    expect(screen.getByText('99+')).toBeInTheDocument();
    expect(state.count).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(state.navigate).toHaveBeenCalledWith('/alertas-mes');
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(state.diagnose).not.toHaveBeenCalled();
  });

  it('does not read alert counts or navigate from the sidebar without MES access', () => {
    state.user = { id: 'restricted', role: 'operator', active: true, permissions: { view_mes_alerts: false } };
    const onNavigate = vi.fn();
    render(shell({ variant: 'sidebar', expanded: true, onNavigate }));
    const button = screen.getByRole('button', { name: 'Notificações: acesso indisponível' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(state.count).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(state.diagnose).not.toHaveBeenCalled();
  });

  it('keeps the recorded count current without launching a complete production diagnostic', async () => {
    render(shell());
    await screen.findByRole('button', { name: 'Abrir Alertas MES: 7 pendentes' });
    expect(state.count).toHaveBeenCalledTimes(1);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.diagnose).not.toHaveBeenCalled();
    state.count.mockResolvedValue(4);
    await act(async () => { await client.invalidateQueries({ queryKey: ['unresolved-alerts-list'] }); });
    await screen.findByRole('button', { name: 'Abrir Alertas MES: 4 pendentes' });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Alertas MES: 4 pendentes' }));
    expect(state.navigate).toHaveBeenCalledWith('/alertas-mes');
    expect(state.diagnose).not.toHaveBeenCalled();
  });

  it('does not restart the expensive diagnostic on polling, reconnect or remount outside MES', async () => {
    const first = render(shell());
    await screen.findByRole('button', { name: 'Abrir Alertas MES: 7 pendentes' });
    vi.useFakeTimers();
    await act(async () => { await vi.advanceTimersByTimeAsync(300_100); });
    fireEvent(window, new Event('online'));
    fireEvent(window, new Event('focus'));
    first.unmount();
    render(shell());
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(state.count.mock.calls.length).toBeGreaterThan(1);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.diagnose).not.toHaveBeenCalled();
  });

  it('retains the diagnostic error from MES in the same authorized scope without rerunning it', async () => {
    const key = ['mes-alert-diagnostic', 'manager-1', 1, 'sector-a', 1];
    client.setQueryData(key, { success: true });
    client.getQueryCache().find({ queryKey: key }).setState({ status: 'error', error: new Error('Timeout do diagnóstico') });
    const view = render(shell());
    await screen.findByRole('button', { name: 'Abrir Alertas MES: 7 pendentes · diagnóstico desatualizado' });
    state.context = { id: 'sector-b', generation: 2 };
    view.rerender(shell());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Abrir Alertas MES: 7 pendentes' })).toBeInTheDocument());
    expect(state.diagnose).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
