import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createCollectionQueryInvalidator, REMOTE_QUERY_REFRESH_FLOOR_MS } from '@/hooks/collectionQueryInvalidation';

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

  it('preserva a última mudança real durante o orçamento sem precisar de outro evento', async () => {
    vi.setSystemTime(100_000);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { queryKey: ['order-consultation', 'actor', 'sector', 'lot'], queryFn: vi.fn().mockResolvedValue(['canonical']), staleTime: Infinity, meta: { minRefreshIntervalMs: 10_000 } };
    await client.fetchQuery(options);
    const observer = new QueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => {});
    const invalidator = createCollectionQueryInvalidator(client);
    invalidator.enqueue({ queryKey: ['order-consultation'] });
    await vi.advanceTimersByTimeAsync(9_750);
    expect(options.queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(750);
    expect(options.queryFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(options.queryFn).toHaveBeenCalledTimes(2);
    invalidator.stop(); unsubscribe(); client.clear();
  });

  it('limita leituras pesadas sob mil eventos sem cancelar consultas em andamento', async () => {
    vi.setSystemTime(100_000);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { queryKey: ['order-consultation', 'sector'], queryFn: vi.fn().mockResolvedValue(['canonical']), staleTime: Infinity, meta: { minRefreshIntervalMs: 10_000 } };
    await client.fetchQuery(options);
    const observer = new QueryObserver(client, options), unsubscribe = observer.subscribe(() => {});
    const invalidator = createCollectionQueryInvalidator(client);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    for (let tick = 0; tick < 100; tick += 1) {
      for (let n = 0; n < 10; n += 1) invalidator.enqueue({ queryKey: ['order-consultation'] });
      await vi.advanceTimersByTimeAsync(600);
    }
    await vi.advanceTimersByTimeAsync(11_000);
    expect(options.queryFn.mock.calls.length).toBeLessThanOrEqual(8);
    expect(options.queryFn.mock.calls.length).toBeGreaterThanOrEqual(6);
    expect(invalidate.mock.calls.every(([, controls]) => controls.cancelRefetch === false)).toBe(true);
    invalidator.stop(); unsubscribe(); client.clear();
  });

  it('remote batch storms leave revision-managed composition alone while local mutations still refresh it', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const paged = { queryKey: ['order-consultation', 'paged'], queryFn: vi.fn().mockResolvedValue(['paged']), staleTime: Infinity,
      meta: { consultationRevisionManaged: true } };
    const legacy = { queryKey: ['order-consultation', 'legacy'], queryFn: vi.fn().mockResolvedValue(['legacy']), staleTime: Infinity };
    await client.fetchQuery(paged); await client.fetchQuery(legacy);
    const pagedObserver = new QueryObserver(client, paged), legacyObserver = new QueryObserver(client, legacy);
    const stopPaged = pagedObserver.subscribe(() => {}), stopLegacy = legacyObserver.subscribe(() => {});
    const invalidator = createCollectionQueryInvalidator(client);
    for (let index = 0; index < 100; index++) invalidator.enqueue({ queryKey: ['order-consultation'], skipRevisionManagedConsultation: true });
    await vi.advanceTimersByTimeAsync(750);
    expect(paged.queryFn).toHaveBeenCalledTimes(1);
    expect(legacy.queryFn).toHaveBeenCalledTimes(2);
    invalidator.enqueue({ queryKey: ['order-consultation'] });
    await vi.advanceTimersByTimeAsync(750);
    expect(paged.queryFn).toHaveBeenCalledTimes(2);
    expect(legacy.queryFn).toHaveBeenCalledTimes(3);
    invalidator.stop(); stopPaged(); stopLegacy(); client.clear();
  });

  it('aviso remoto sob coleta contínua relê cada tela no máximo uma vez por piso, sem perder a última mudança', async () => {
    vi.setSystemTime(100_000);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { queryKey: ['pcp-batches', 'sector'], queryFn: vi.fn().mockResolvedValue(['rows']), staleTime: Infinity };
    await client.fetchQuery(options);
    const observer = new QueryObserver(client, options), unsubscribe = observer.subscribe(() => {});
    const invalidator = createCollectionQueryInvalidator(client);
    // 60 s de coleta: um evento remoto a cada 300 ms.
    for (let tick = 0; tick < 200; tick += 1) {
      invalidator.enqueue({ queryKey: ['pcp-batches'], remote: true });
      await vi.advanceTimersByTimeAsync(300);
    }
    const duringStorm = options.queryFn.mock.calls.length - 1;
    expect(duringStorm).toBeLessThanOrEqual(Math.ceil(60_000 / REMOTE_QUERY_REFRESH_FLOOR_MS));
    expect(duringStorm).toBeGreaterThanOrEqual(8);
    // A última leitura da rajada ainda é refletida sem novo evento.
    await vi.advanceTimersByTimeAsync(REMOTE_QUERY_REFRESH_FLOOR_MS + 750);
    const settled = options.queryFn.mock.calls.length;
    expect(settled).toBeGreaterThan(duringStorm);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(options.queryFn).toHaveBeenCalledTimes(settled);
    invalidator.stop(); unsubscribe(); client.clear();
  });

  it('confirmação local não espera o piso remoto, mesmo com avisos remotos pendentes', async () => {
    vi.setSystemTime(100_000);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { queryKey: ['collection-kpis', 'Corte'], queryFn: vi.fn().mockResolvedValue(['kpi']), staleTime: Infinity };
    await client.fetchQuery(options);
    const observer = new QueryObserver(client, options), unsubscribe = observer.subscribe(() => {});
    const invalidator = createCollectionQueryInvalidator(client);
    invalidator.enqueue({ queryKey: ['collection-kpis'], remote: true });
    await vi.advanceTimersByTimeAsync(750);
    expect(options.queryFn).toHaveBeenCalledTimes(1);
    invalidator.enqueue({ queryKey: ['collection-kpis', 'Corte'] }, 'local');
    await vi.advanceTimersByTimeAsync(750);
    expect(options.queryFn).toHaveBeenCalledTimes(2);
    invalidator.stop(); unsubscribe(); client.clear();
  });

  it('primeiro aviso remoto depois de um período parado atualiza a tela na janela normal', async () => {
    vi.setSystemTime(100_000);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { queryKey: ['production-lots'], queryFn: vi.fn().mockResolvedValue(['lots']), staleTime: Infinity };
    await client.fetchQuery(options);
    const observer = new QueryObserver(client, options), unsubscribe = observer.subscribe(() => {});
    const invalidator = createCollectionQueryInvalidator(client);
    await vi.advanceTimersByTimeAsync(60_000);
    invalidator.enqueue({ queryKey: ['production-lots'], remote: true });
    await vi.advanceTimersByTimeAsync(750);
    expect(options.queryFn).toHaveBeenCalledTimes(2);
    invalidator.stop(); unsubscribe(); client.clear();
  });

  it('marca cache inativo como desatualizado sem gastar rede ou aguardar o orçamento', async () => {
    vi.setSystemTime(100_000);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queryKey = ['order-consultation', 'inactive'];
    const queryFn = vi.fn().mockResolvedValue(['old']);
    await client.fetchQuery({ queryKey, queryFn, meta: { minRefreshIntervalMs: 60_000 } });
    const invalidator = createCollectionQueryInvalidator(client);
    invalidator.enqueue({ queryKey });
    await vi.advanceTimersByTimeAsync(750);
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(queryKey).isInvalidated).toBe(true);
    invalidator.stop(); client.clear();
  });

});

