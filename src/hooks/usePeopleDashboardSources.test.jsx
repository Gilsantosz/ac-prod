import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ user: null, scope: null, production: vi.fn(), pcp: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope,
  workspaceError: () => Object.assign(new Error('context changed'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
vi.mock('@/lib/peopleDashboardSources', async importOriginal => ({
  ...(await importOriginal()), fetchPeopleDashboardProduction: mocks.production, fetchPeopleDashboardPcp: mocks.pcp,
}));
import { usePeopleDashboardSources } from './usePeopleDashboardSources';

const date = '2026-10-05';
const source = (patch = {}) => ({ state: 'ready', sector_id: mocks.scope.id,
  from: date, to: date, complete: true, rows: [{ id: 'known' }], ...patch });
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
function setup(options = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(props => usePeopleDashboardSources(props),
    { wrapper, initialProps: { from: date, to: date, ...options } }) };
}
beforeEach(() => {
  mocks.user = { id: 'user1', role: 'manager', active: true, permission_version: 'v1', permissions: { view_pcp: true } };
  mocks.scope = { id: 'lsm', accountId: 'user1', generation: 1, active: true, cells: [] };
  mocks.production.mockReset().mockImplementation(async () => source());
  mocks.pcp.mockReset().mockImplementation(async () => source({ rows: [{ id: 'published' }] }));
});

describe('fontes adicionais somente quando dashboard estiver ativo', () => {
  it('enabled false não dispara leituras nem refetch manual; estado deixa base indisponível explícita', async () => {
    const { result, unmount } = setup({ enabled: false });
    expect(result.current.production.state).toBe('unavailable');
    await act(() => result.current.refetch());
    expect(mocks.production).not.toHaveBeenCalled(); expect(mocks.pcp).not.toHaveBeenCalled();
    unmount();
  });
  it('PCP lento não retém produção pronta e mantém loading individual', async () => {
    const pcp = deferred(); mocks.pcp.mockReturnValue(pcp.promise);
    const { result, unmount } = setup();
    await waitFor(() => expect(result.current.production.state).toBe('ready'));
    expect(result.current.pcp.state).toBe('loading');
    expect(result.current.production.rows[0].id).toBe('known');
    pcp.resolve(source());
    await waitFor(() => expect(result.current.pcp.state).toBe('ready'));
    unmount();
  });
  it('negação PCP deixa acesso indisponível sem chamada; produção ainda carrega', async () => {
    mocks.user = { ...mocks.user, role: 'admin', permissions: { view_pcp: false } };
    const { result, unmount } = setup();
    await waitFor(() => expect(result.current.production.state).toBe('ready'));
    expect(result.current.pcp.state).toBe('forbidden'); expect(mocks.pcp).not.toHaveBeenCalled();
    unmount();
  });
  it('chaves incluem conta/setor/geração/autorização/janela e polling de fontes extras é 60s', async () => {
    const { client, result, unmount } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    for (const query of client.getQueryCache().getAll()) {
      expect(query.queryKey).toEqual([
        'people-dashboard-sources', expect.stringMatching(/production|pcp/),
        'user1', 'lsm', 1, 'user1', expect.stringContaining('view_pcp'), date, date,
      ]);
      expect(query.options.staleTime).toBe(30000);
      expect(query.options.refetchInterval).toBe(false);
      expect(query.options.refetchIntervalInBackground).toBe(false);
    }
    unmount();
  });
  it('nova janela refaz consulta sem reaproveitar vazio fresco; desativar oculta cache', async () => {
    const { result, rerender, unmount } = setup();
    await waitFor(() => expect(result.current.production.state).toBe('ready'));
    rerender({ from: '2026-10-01', to: date, enabled: true });
    await waitFor(() => expect(mocks.production).toHaveBeenCalledTimes(2));
    expect(mocks.production.mock.calls[1][0].from).toBe('2026-10-01');
    rerender({ from: '2026-10-01', to: date, enabled: false });
    expect(result.current.production).toMatchObject({ state: 'unavailable', rows: [] });
    unmount();
  });
  it('revogação PCP no mesmo setor remove dados publicados do retorno imediatamente', async () => {
    const { result, rerender, unmount } = setup();
    await waitFor(() => expect(result.current.pcp.state).toBe('ready'));
    mocks.user = { ...mocks.user, permissions: { view_pcp: false } };
    rerender({ from: date, to: date, enabled: true });
    expect(result.current.pcp).toMatchObject({ state: 'forbidden', rows: [] });
    await waitFor(() => expect(mocks.production).toHaveBeenCalledTimes(2));
    unmount();
  });
  it('refresh que falha não deixa dados antigos aparentando confirmação', async () => {
    const { result, unmount } = setup();
    await waitFor(() => expect(result.current.production.state).toBe('ready'));
    mocks.production.mockRejectedValueOnce(new Error('network'));
    await act(() => result.current.refetch());
    await waitFor(() => expect(result.current.production).toMatchObject({ state: 'unavailable', rows: [] }));
    expect(result.current.pcp.state).toBe('ready');
    unmount();
  });
  it('troca de setor ou conta seleciona outra chave sem manter retorno anterior', async () => {
    const next = deferred();
    const { result, rerender, unmount } = setup();
    await waitFor(() => expect(result.current.production.state).toBe('ready'));
    mocks.production.mockReturnValue(next.promise);
    mocks.user = { ...mocks.user, id: 'user2' };
    mocks.scope = { ...mocks.scope, accountId: 'user2', id: 'cs', generation: 2 };
    rerender({ from: date, to: date, enabled: true });
    expect(result.current.production).toMatchObject({ state: 'loading', sector_id: 'cs', rows: [] });
    next.resolve(source());
    await waitFor(() => expect(result.current.production.state).toBe('ready'));
    unmount();
  });
});
