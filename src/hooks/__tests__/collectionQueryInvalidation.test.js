import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createCollectionQueryInvalidator } from '@/hooks/collectionQueryInvalidation';

describe('collection invalidation backpressure', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('consolida mil eventos em uma invalidação sem adiar uma rajada contínua', async () => {
    const queryClient = { invalidateQueries: vi.fn().mockResolvedValue() };
    const invalidator = createCollectionQueryInvalidator(queryClient);
    for (let tick = 0; tick < 10; tick += 1) {
      for (let index = 0; index < 100; index += 1) {
        invalidator.enqueue({ queryKey: ['collection-kpis'] });
      }
      await vi.advanceTimersByTimeAsync(75);
    }
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith(
      { predicate: expect.any(Function), refetchType: 'active' },
      { cancelRefetch: false },
    );
    invalidator.stop();
  });

  it('reúne escopos sem invalidar outra célula ou outra família de queries', async () => {
    const queryClient = { invalidateQueries: vi.fn().mockResolvedValue() };
    const invalidator = createCollectionQueryInvalidator(queryClient);
    invalidator.enqueue({ queryKey: ['collection-kpis', 'Corte'] });
    invalidator.enqueue({ queryKey: ['stageReadings', 'Bordo'] });
    await vi.advanceTimersByTimeAsync(750);
    const { predicate } = queryClient.invalidateQueries.mock.calls[0][0];
    expect(predicate({ queryKey: ['collection-kpis', 'Corte', 'machine-1'] })).toBe(true);
    expect(predicate({ queryKey: ['stageReadings', 'Bordo', null] })).toBe(true);
    expect(predicate({ queryKey: ['collection-kpis', 'Bordo'] })).toBe(false);
    expect(predicate({ queryKey: ['profile'] })).toBe(false);
    invalidator.stop();
  });

  it('não sobrepõe GETs lentos e preserva uma atualização posterior', async () => {
    let finish;
    const request = new Promise((resolve) => { finish = resolve; });
    const queryClient = { invalidateQueries: vi.fn().mockReturnValueOnce(request).mockResolvedValue() };
    const invalidator = createCollectionQueryInvalidator(queryClient);
    invalidator.enqueue({ queryKey: ['stageReadings'] });
    await vi.advanceTimersByTimeAsync(750);
    for (let index = 0; index < 100; index += 1) {
      invalidator.enqueue({ queryKey: ['stageReadings'] });
    }
    await vi.advanceTimersByTimeAsync(5_000);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(749);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(2);
    invalidator.stop();
  });

  it('refaz a fotografia após um GET iniciado antes do evento, sem cancelá-lo', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let finish;
    const queryKey = ['stageReadings', 'Corte', null];
    const queryFn = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue(['new']);
    const first = queryClient.fetchQuery({ queryKey, queryFn });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const invalidator = createCollectionQueryInvalidator(queryClient);
    invalidator.enqueue({ queryKey });
    await vi.advanceTimersByTimeAsync(750);
    expect(queryFn).toHaveBeenCalledTimes(1);
    finish(['old']);
    await first;
    await vi.advanceTimersByTimeAsync(750);
    // A query sem observador não refaz rede, mas recebe a invalidação final.
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(queryKey).isInvalidated).toBe(true);
    invalidator.stop();
    queryClient.clear();
  });

  it('respeita recuperação manual e intervalo do acompanhamento sem alterar queries da Coleta', async () => {
    const trackedError = { queryKey:['lot-tracking-dashboard','error'], queryHash:'error', meta:{manualRecoveryOnError:true}, state:{error:new Error('timeout'),fetchStatus:'idle'} };
    const trackedFresh = { queryKey:['lot-tracking-dashboard','fresh'], queryHash:'fresh', meta:{minRefreshIntervalMs:60_000}, state:{dataUpdatedAt:Date.now(),fetchStatus:'idle'} };
    const collection = { queryKey:['collection-kpis'], queryHash:'collection', state:{error:new Error('temporary'),fetchStatus:'idle'} };
    const queries = [trackedError,trackedFresh,collection];
    const client = { getQueryCache:()=>({getAll:()=>queries}),invalidateQueries:vi.fn().mockResolvedValue() };
    const invalidator = createCollectionQueryInvalidator(client);
    invalidator.enqueue({queryKey:[]});
    await vi.advanceTimersByTimeAsync(750);
    const first = client.invalidateQueries.mock.calls[0][0].predicate;
    expect(first(collection)).toBe(true);
    expect(first(trackedError)).toBe(false);
    expect(first(trackedFresh)).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    invalidator.enqueue({queryKey:[]});
    await vi.advanceTimersByTimeAsync(750);
    const next = client.invalidateQueries.mock.calls[1][0].predicate;
    expect(next(trackedFresh)).toBe(true);
    expect(next(trackedError)).toBe(false);
    invalidator.stop();
  });

  it('descarta o refresh pendente quando o acompanhamento falha durante uma leitura', async () => {
    const query = { queryKey:['lot-tracking-dashboard'],queryHash:'tracking',meta:{manualRecoveryOnError:true},state:{fetchStatus:'fetching'} };
    const client = { getQueryCache:()=>({getAll:()=>[query]}),invalidateQueries:vi.fn().mockResolvedValue() };
    const invalidator = createCollectionQueryInvalidator(client);
    invalidator.enqueue({queryKey:query.queryKey});
    await vi.advanceTimersByTimeAsync(750);
    query.state = {fetchStatus:'idle',error:new Error('timeout')};
    await vi.advanceTimersByTimeAsync(1500);
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    invalidator.stop();
  });
  it('não transforma recuperação periódica em releitura de dados ainda frescos', async () => {
    const now=Date.now();
    const query={queryKey:['dailyGoals','dashboard'],queryHash:'goals',meta:{recoveryStaleTimeMs:300000},state:{dataUpdatedAt:now,fetchStatus:'idle'}};
    const client={getQueryCache:()=>({getAll:()=>[query]}),invalidateQueries:vi.fn().mockResolvedValue()};
    const invalidator=createCollectionQueryInvalidator(client);
    invalidator.enqueue({queryKey:['dailyGoals'],recoveryOnly:true});
    await vi.advanceTimersByTimeAsync(750);
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    invalidator.enqueue({queryKey:['dailyGoals']});
    await vi.advanceTimersByTimeAsync(750);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
    invalidator.stop();
  });
  it('o watchdog não agenda uma segunda consulta depois de um GET já em andamento', async () => {
    const query={queryKey:['production','dashboard'],queryHash:'prod',state:{fetchStatus:'fetching'}};
    const client={getQueryCache:()=>({getAll:()=>[query]}),invalidateQueries:vi.fn().mockResolvedValue()};
    const invalidator=createCollectionQueryInvalidator(client);
    invalidator.enqueue({queryKey:['production'],recoveryOnly:true});
    await vi.advanceTimersByTimeAsync(750);
    query.state.fetchStatus='idle';
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    invalidator.stop();
  });

});
