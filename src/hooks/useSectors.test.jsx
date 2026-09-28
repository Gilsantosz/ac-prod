import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSectors } from './useSectors';
import { getSectors, getSectorAccessStatus } from '@/lib/sectorService';
const auth = vi.hoisted(() => ({ user: { id: 'u1', role: 'viewer', active: true } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/lib/sectorService', () => ({ getSectors: vi.fn(), getSectorAccessStatus: vi.fn() }));
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  auth.user = { id: 'u1', role: 'viewer', active: true };
  getSectors.mockReset();
  getSectorAccessStatus.mockReset().mockResolvedValue({ enforced: true, can_manage: false });
});
describe('useSectors fail closed', () => {
  it('remove a autorização anterior quando uma atualização falha', async () => {
    getSectors.mockResolvedValueOnce([{ id: 's1' }]).mockRejectedValueOnce(new Error('access unavailable'));
    const { result } = renderHook(() => useSectors(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.sectors).toEqual([{ id: 's1' }]));
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.sectors).toEqual([]));
    expect(result.current.error).toBeTruthy();
    expect(result.current.accessEnforced).toBeUndefined();
  });
  it('não reutiliza setores do usuário anterior ao trocar de conta', async () => {
    getSectors.mockResolvedValueOnce([{ id: 's1' }]).mockImplementationOnce(() => new Promise(() => {}));
    const { result, rerender } = renderHook(() => useSectors(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.sectors).toEqual([{ id: 's1' }]));
    auth.user = { id: 'u2', role: 'viewer', active: true };
    rerender();
    expect(result.current.sectors).toEqual([]);
    expect(result.current.isLoading).toBe(true);
  });
  it('distingue preparação de falha na validação do modo de acesso', async () => {
    getSectorAccessStatus.mockResolvedValueOnce({ enforced: false, can_manage: false });
    getSectors.mockResolvedValue([]);
    const { result } = renderHook(() => useSectors(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.accessEnforced).toBe(false));
    getSectorAccessStatus.mockRejectedValueOnce(new Error('status unavailable'));
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.accessEnforced).toBeUndefined();
    expect(result.current.sectors).toEqual([]);
  });
  it('bloqueia conta inativa sem consultar o backend', () => {
    auth.user = { id: 'u1', role: 'admin', active: false };
    const { result } = renderHook(() => useSectors(), { wrapper: wrapper() });
    expect(result.current.sectors).toEqual([]);
    expect(result.current.isAdmin).toBe(false);
    expect(getSectors).not.toHaveBeenCalled();
  });
});
