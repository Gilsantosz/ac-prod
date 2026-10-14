import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchLots, listOrders } = vi.hoisted(() => ({ fetchLots: vi.fn(), listOrders: vi.fn() }));
vi.mock('@/lib/productionHistoryService', () => ({ fetchTraceabilityBoardLots: fetchLots }));
vi.mock('@/lib/localDb', () => ({ base44: { entities: { ProductionOrder: { list: listOrders } } } }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn(), AUDIT_ACTIONS: {} }));
import { KANBAN_STAGES, STAGE_NEXT, translateStage, useTraceability } from './useTraceability';
beforeEach(() => listOrders.mockResolvedValue([]));

describe('coluna Furação no Kanban', () => {
  it('exibe o lote com furação pendente em sua própria coluna e mantém as demais colunas', async () => {
    const lot = { id: 'lot-drill', lot_code: 'L-DRILL', current_stage: 'drill', missing_count: 2500 };
    fetchLots.mockResolvedValue([lot]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { result, unmount } = renderHook(() => useTraceability(), { wrapper });
    await waitFor(() => expect(result.current.lots.data).toEqual([lot]));

    expect(result.current.lotsByStage.drill).toEqual([lot]);
    expect(result.current.lotsByStage.imported).toEqual([]);
    expect(KANBAN_STAGES.map(stage => stage.code)).toEqual([
      'imported', 'released', 'cut', 'edge', 'drill', 'cnc', 'joinery',
      'separation', 'packaging', 'waiting_shipping', 'shipping', 'completed',
    ]);
    // The fallback for older lots without drill retains their existing route.
    expect(STAGE_NEXT).toMatchObject({ cut: 'edge', edge: 'cnc', drill: 'cnc', cnc: 'joinery' });
    expect(translateStage('drill')).toBe('Furação');
    unmount();
    queryClient.clear();
  });
});
