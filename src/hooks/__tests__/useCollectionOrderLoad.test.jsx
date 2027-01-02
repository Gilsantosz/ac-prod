import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SectorWorkspaceContext } from '@/components/sectors/sectorWorkspaceContext';
import { getPcpOrderLoadCode } from '@/lib/pcpOrderLoadService';
import { useCollectionOrderLoad } from '../useCollectionOrderLoad';

vi.mock('@/lib/pcpOrderLoadService', () => ({ getPcpOrderLoadCode: vi.fn() }));

const sector = { id: 'setor-1', accountId: 'conta-1', generation: 1 };
function load(props, workspace = { context: sector }) {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  const wrapper = ({ children }) => <QueryClientProvider client={client}>
    <SectorWorkspaceContext.Provider value={workspace}>{children}</SectorWorkspaceContext.Provider>
  </QueryClientProvider>;
  return renderHook(value => useCollectionOrderLoad(value), { wrapper, initialProps: props });
}

describe('carga do pedido em coleta', () => {
  beforeEach(() => { getPcpOrderLoadCode.mockReset(); });

  it('traz a carga e nunca mostra a do pedido anterior enquanto consulta a do próximo', async () => {
    let release;
    getPcpOrderLoadCode.mockImplementation((_batch, order) => order === '1' ? Promise.resolve('158204') : new Promise(resolve => { release = resolve; }));
    const { result, rerender } = load({ batchId: 'lote', orderNumber: '1' });
    await waitFor(() => expect(result.current).toEqual({ code: '158204', text: null }));
    rerender({ batchId: 'lote', orderNumber: '2' });
    expect(result.current).toEqual({ code: null, text: 'Consultando…' });
    await waitFor(() => expect(release).toBeTypeOf('function'));
    release('158999');
    await waitFor(() => expect(result.current.code).toBe('158999'));
    // Voltar ao pedido anterior usa o que já foi lido.
    rerender({ batchId: 'lote', orderNumber: '1' });
    expect(result.current.code).toBe('158204');
    expect(getPcpOrderLoadCode).toHaveBeenCalledTimes(2);
  });

  it('distingue pedido sem carga, falha da consulta, espera da leitura e falta de acesso', async () => {
    getPcpOrderLoadCode.mockResolvedValue(null);
    const none = load({ batchId: 'lote', orderNumber: '1' });
    await waitFor(() => expect(none.result.current.text).toBe('Não informada'));
    getPcpOrderLoadCode.mockRejectedValue(new Error('rede'));
    const failed = load({ batchId: 'lote', orderNumber: '1' });
    await waitFor(() => expect(failed.result.current.text).toBe('Indisponível'));
    getPcpOrderLoadCode.mockClear();
    expect(load({ batchId: null, orderNumber: null }).result.current.text).toBe('Aguardando leitura');
    expect(load({ batchId: 'lote', orderNumber: '1', allowed: false }).result.current.text).toBe('Indisponível');
    expect(load({ batchId: 'lote', orderNumber: '1' }, null).result.current.text).toBe('Indisponível');
    expect(getPcpOrderLoadCode).not.toHaveBeenCalled();
  });
});
