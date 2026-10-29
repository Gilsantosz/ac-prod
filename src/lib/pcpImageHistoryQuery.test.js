import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: load }));
import { notifyPcpImagesSaved, pcpImageHistoryQueryOptions, PCP_IMAGE_HISTORY_REQUEST_MS } from './pcpImageHistoryQuery';

const user = { id: 'account-a', active: true, permission_version: 3 };
const context = { id: 'sector-a', generation: 4, accountId: user.id };
const batch = { id: 'batch-a', status: 'processed', total_parts: 100 };
const args = (changes = {}) => ({ active: true, user, context, batches: [batch], ...changes });
const scope = { accountId: user.id, sectorId: context.id, generation: context.generation, batchId: batch.id };
const clients = [], subscriptions = [];
function observe(input = args(), existingClient) {
  const client = existingClient || new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  if (!existingClient) clients.push(client);
  const observer = new QueryObserver(client, pcpImageHistoryQueryOptions(input));
  const unsubscribe = observer.subscribe(() => {}); subscriptions.push(unsubscribe);
  return { client, observer, unsubscribe, key: observer.options.queryKey };
}
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); load.mockResolvedValue([{ batch_id: batch.id, missing_images: 8, covered_pieces: 92 }]); });
afterEach(() => { subscriptions.splice(0).forEach(stop => stop()); clients.splice(0).forEach(client => client.clear()); vi.clearAllTimers(); vi.useRealTimers(); });

describe('histórico de imagens sem polling de arquivos ausentes', () => {
  it('mantém a cobertura confirmada e não repete rede a cada 15 s quando arquivos continuam faltantes', async () => {
    const { client, key } = observe();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key)).toEqual([{ batch_id: batch.id, missing_images: 8, covered_pieces: 92 }]);
  });

  it('upload confirmado atualiza imediatamente apenas o batch, ator, setor e geração correspondentes', async () => {
    const { client, key } = observe();
    const others = [
      args({ context: { ...context, id: 'sector-b' } }),
      args({ user: { ...user, id: 'account-b' }, context: { ...context, accountId: 'account-b' } }),
      args({ context: { ...context, generation: 5 } }),
      args({ batches: [{ ...batch, id: 'batch-b' }] }),
    ].map(input => observe(input, client));
    await vi.advanceTimersByTimeAsync(0);
    const before = load.mock.calls.length;
    load.mockResolvedValue([{ batch_id: batch.id, missing_images: 0, covered_pieces: 100 }]);
    await notifyPcpImagesSaved(scope, client);
    expect(load).toHaveBeenCalledTimes(before + 1);
    expect(client.getQueryData(key)[0]).toMatchObject({ missing_images: 0, covered_pieces: 100 });
    others.forEach(({ key: otherKey }) => expect(client.getQueryData(otherKey)[0].missing_images).toBe(8));
  });

  it('marca cache desmontado como desatualizado para buscar cobertura ao voltar do upload', async () => {
    const { client, key, unsubscribe } = observe();
    await vi.advanceTimersByTimeAsync(0); unsubscribe();
    await notifyPcpImagesSaved(scope, client);
    expect(load).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(key).isInvalidated).toBe(true);
    load.mockResolvedValue([{ batch_id: batch.id, missing_images: 2, covered_pieces: 98 }]);
    observe(args(), client); await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key)[0].missing_images).toBe(2);
  });

  it('upload invalida também desenhos da consulta, uma vez por lote e identidade', async () => {
    const invalidateQueries = vi.fn(async () => {});
    await notifyPcpImagesSaved(scope, { invalidateQueries });
    expect(invalidateQueries).toHaveBeenCalledOnce();
    const { predicate, refetchType } = invalidateQueries.mock.calls[0][0];
    const key = ['consultation-piece-drawing', user.id, context.id, context.generation, 'piece', batch.id, '0001', 'revision'];
    expect(predicate({ queryKey: key })).toBe(true); expect(refetchType).toBe('active');
    for (const [index, value] of [[1, 'other-account'], [2, 'other-sector'], [3, 999], [5, 'other-batch']]) {
      const other = [...key]; other[index] = value; expect(predicate({ queryKey: other })).toBe(false);
    }
  });

  it('atualização manual consulta novamente mesmo dentro do orçamento de frescor', async () => {
    const { observer } = observe(); await vi.advanceTimersByTimeAsync(0);
    load.mockResolvedValue([{ batch_id: batch.id, missing_images: 5 }]);
    await observer.refetch({ cancelRefetch: false });
    expect(load).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data[0].missing_images).toBe(5);
  });

  it('falha não vira cobertura zero, retry ou refetch automático; permite recuperação manual', async () => {
    load.mockRejectedValue(new Error('timeout'));
    const { observer } = observe(); await vi.advanceTimersByTimeAsync(120_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().error.message).toBe('timeout');
    expect(observer.getCurrentResult().data).toBeUndefined();
    load.mockResolvedValue([{ batch_id: batch.id, missing_images: 8 }]);
    await observer.refetch(); expect(load).toHaveBeenCalledTimes(2);
    expect(observer.options.refetchOnReconnect).toBe(false);
    expect(observer.options.refetchOnWindowFocus).toBe(false);
  });

  it('aborta transporte travado em 8 s e não repete a consulta', async () => {
    let transportSignal;
    load.mockImplementation((_ids, signal) => new Promise((_resolve, reject) => {
      transportSignal = signal; signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const { observer } = observe(); await vi.advanceTimersByTimeAsync(PCP_IMAGE_HISTORY_REQUEST_MS);
    expect(transportSignal.aborted).toBe(true);
    expect(observer.getCurrentResult().error.name).toBe('TimeoutError');
    await vi.advanceTimersByTimeAsync(60_000); expect(load).toHaveBeenCalledTimes(1);
  });

  it('troca de identidade cancela transporte antigo e não reaproveita a cobertura de outro setor', async () => {
    const signals = [];
    load.mockImplementation((_ids, signal) => new Promise((_resolve, reject) => {
      signals.push(signal); signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const { observer } = observe();
    observer.setOptions(pcpImageHistoryQueryOptions(args({ context: { ...context, id: 'sector-b', generation: 5 } })));
    expect(signals).toHaveLength(2); expect(signals[0].aborted).toBe(true);
    expect(observer.getCurrentResult().data).toBeUndefined();
  });

  it.each([
    args({ active: false }), args({ user: null }), args({ user: { ...user, active: false } }),
    args({ context: { ...context, accountId: 'other-account' } }), args({ batches: [] }),
  ])('não consulta fora do histórico e da identidade autorizada %#', async input => {
    observe(input); await vi.advanceTimersByTimeAsync(30_000); expect(load).not.toHaveBeenCalled();
  });
});

