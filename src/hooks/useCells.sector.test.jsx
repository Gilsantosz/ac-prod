import React from 'react';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
const mock = vi.hoisted(() => ({ getCells: vi.fn(), user: { id: 'synthetic', role: 'operator', managed_cells: ['Corte LSM'] } }));
vi.mock('@/lib/cellsGoalsService', () => ({ getCells: mock.getCells }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mock.user }) }));
import { useCells } from './useCells';
beforeEach(() => { sectorRuntime.activate({ id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'CS', active: true, cells: [{ id: 'cs', name: 'Corte CS' }] }); mock.user = { id: 'synthetic', role: 'operator', managed_cells: ['Corte LSM'] }; });
afterEach(() => { cleanup(); sectorRuntime.reset(); });
function wrapper({ children }) { return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>; }
it('does not reconstruct foreign cells from a legacy profile when the database returns empty', async () => {
  mock.getCells.mockResolvedValue([]);
  const { result } = renderHook(useCells, { wrapper });
  await waitFor(() => expect(mock.getCells).toHaveBeenCalled());
  expect(result.current.activeCells).toEqual([]);
});
it('keeps an administrative cell picker within the selected catalog', async () => {
  mock.user = { id: 'synthetic-admin', role: 'admin' };
  mock.getCells.mockResolvedValue([{ id: 'lsm', name: 'Corte LSM' }, { id: 'cs', name: 'Corte CS' }]);
  const { result } = renderHook(useCells, { wrapper });
  await waitFor(() => expect(result.current.cells).toEqual([{ id: 'cs', name: 'Corte CS' }]));
});
