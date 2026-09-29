import React from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRODUCTION_REALTIME_TABLES } from '@/lib/productionRealtimePolicy';

const mocks = vi.hoisted(() => ({ channel: vi.fn(), removeChannel: vi.fn(), scheduleInvalidation: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { channel: mocks.channel, removeChannel: mocks.removeChannel } }));
vi.mock('@/hooks/collectionQueryInvalidation', () => ({ scheduleCollectionQueryInvalidation: mocks.scheduleInvalidation }));
import { useProductionRealtimeSync } from '@/hooks/useProductionRealtimeSync';

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}
function handler(channel, table) {
  return channel.on.mock.calls.find(call => call[1].table === table)[2];
}
describe('useProductionRealtimeSync por rota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.removeChannel.mockResolvedValue('ok');
    mocks.channel.mockImplementation(() => {
      const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) };
      return channel;
    });
  });
  it('remove o canal ao entrar na coleta e abre outro ao sair', () => {
    const { rerender, unmount } = renderHook(({ enabled }) => useProductionRealtimeSync({ enabled }),
      { initialProps: { enabled: true }, wrapper: createWrapper() });
    const firstChannel = mocks.channel.mock.results[0].value;
    expect(mocks.channel).toHaveBeenCalledTimes(1);
    expect(firstChannel.on).toHaveBeenCalledTimes(PRODUCTION_REALTIME_TABLES.length);
    rerender({ enabled: false });
    expect(mocks.removeChannel).toHaveBeenCalledWith(firstChannel);
    rerender({ enabled: true });
    const secondChannel = mocks.channel.mock.results[1].value;
    expect(mocks.channel).toHaveBeenCalledTimes(2);
    expect(secondChannel).not.toBe(firstChannel);
    expect(secondChannel.on).toHaveBeenCalledTimes(PRODUCTION_REALTIME_TABLES.length);
    unmount();
    expect(mocks.removeChannel).toHaveBeenLastCalledWith(secondChannel);
    expect(mocks.removeChannel).toHaveBeenCalledTimes(2);
  });
  it('atualiza painel, resumo e ranking após INSERT, UPDATE e DELETE sem somar eventos no cache', () => {
    const { unmount } = renderHook(() => useProductionRealtimeSync(), { wrapper: createWrapper() });
    const callback = handler(mocks.channel.mock.results[0].value, 'production_entries');
    for (const eventType of ['INSERT', 'UPDATE', 'DELETE']) {
      mocks.scheduleInvalidation.mockClear();
      callback({ table: 'production_entries', eventType, new: { cell: 'Corte' }, old: { cell: 'Corte' } });
      const roots = mocks.scheduleInvalidation.mock.calls.map(call => call[1].queryKey[0]);
      expect(roots).toContain('production');
      expect(roots).toContain('gamification-production-teams');
    }
    unmount();
  });
  it('respeita o escopo de célula e descarta callbacks após desmontagem', () => {
    const { unmount } = renderHook(() => useProductionRealtimeSync({ cellName: 'Corte' }), { wrapper: createWrapper() });
    const callback = handler(mocks.channel.mock.results[0].value, 'production_entries');
    callback({ table: 'production_entries', new: { cell: 'Embalagem' } });
    expect(mocks.scheduleInvalidation).not.toHaveBeenCalled();
    unmount();
    callback({ table: 'production_entries', new: { cell: 'Corte' } });
    expect(mocks.scheduleInvalidation).not.toHaveBeenCalled();
  });
});
