import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createCollectionQueryInvalidator } from '@/hooks/collectionQueryInvalidation';
import { DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT as ROOT, dashboardExternalCompletionRefreshOptions } from './dashboardExternalCompletionQuery';
import { PRODUCTION_TABLE_QUERY_KEYS, PRODUCTION_RECOVERY_QUERY_KEYS } from './productionRealtimePolicy';
import { invalidateExternalPackagingQueries } from './externalPackagingInvalidation.mjs';
import { refreshAfterPcpBatchDeletion } from './pcpBatchDeletionService';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
const clients = [], subscriptions = [], invalidators = [];
const key = (sector = 'LSM') => [ROOT, 'user', sector, ['Corte'], '2026-10-18'];
function setup(queryFn, options = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  const observer = new QueryObserver(client, { ...dashboardExternalCompletionRefreshOptions(), queryKey: key(), queryFn, ...options });
  subscriptions.push(observer.subscribe(() => {}));
  const invalidator = createCollectionQueryInvalidator(client); invalidators.push(invalidator);
  const recovery = (untrackedOnly = false) => PRODUCTION_RECOVERY_QUERY_KEYS.forEach(queryKey => invalidator.enqueue({ queryKey, recoveryOnly: true, untrackedOnly }));
  return { client, observer, invalidator, recovery };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-18T12:00:00Z')); });
afterEach(() => {
  invalidators.splice(0).forEach(invalidator => invalidator.stop());
  subscriptions.splice(0).forEach(unsubscribe => unsubscribe());
  clients.splice(0).forEach(client => client.clear());
  vi.clearAllTimers(); vi.useRealTimers();
});

describe('orçamento de atualização das conclusões por CSV', () => {
  it('mantém a RPC lenta isolada de centenas de eventos contínuos de coleta', async () => {
    const external = vi.fn(() => new Promise(resolve => setTimeout(() => resolve({ completed: 2096 }), 5000)));
    const { client, invalidator } = setup(external, { refetchInterval: false });
    const physical = vi.fn(async () => ({ scans: physical.mock.calls.length }));
    const observer = new QueryObserver(client, { queryKey: ['production', 'dashboard'], queryFn: physical });
    subscriptions.push(observer.subscribe(() => {}));
    for (let tick = 0; tick < 30; tick++) {
      for (let event = 0; event < 100; event++) {
        PRODUCTION_TABLE_QUERY_KEYS.production_entries.forEach(queryKey => invalidator.enqueue({ queryKey, recoveryOnly:true }));
      }
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(physical.mock.calls.length).toBeGreaterThan(10);
    expect(external).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key())).toEqual({ completed: 2096 });
    expect(client.getQueryState(key()).fetchStatus).toBe('idle');
    expect(PRODUCTION_TABLE_QUERY_KEYS.production_entries).not.toContainEqual([ROOT]);
  });

  it('recovery respeita 60 segundos e depois refaz uma vez sem sobrepor RPCs', async () => {
    const external = vi.fn(async () => ({ version: external.mock.calls.length }));
    const { client, recovery } = setup(external, { refetchInterval: false });
    await vi.advanceTimersByTimeAsync(0);
    for (let tick = 0; tick < 5; tick++) {
      recovery(); await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(external).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    recovery(); await vi.advanceTimersByTimeAsync(750);
    expect(external).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key())).toEqual({ version: 2 });
    recovery(); await vi.advanceTimersByTimeAsync(750);
    expect(external).toHaveBeenCalledTimes(2);
  });

  it('usa o watchdog compartilhado e não cria outro polling concorrente', async () => {
    const external = vi.fn(async () => ({ complete: true }));
    const {recovery}=setup(external);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(external).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(external).toHaveBeenCalledTimes(1);
    recovery();await vi.advanceTimersByTimeAsync(750);
    expect(external).toHaveBeenCalledTimes(2);
  });

  it('eventos de recovery durante uma RPC de 5 s não deixam um trailing infinito', async () => {
    const external = vi.fn().mockResolvedValueOnce({ version: 1 })
      .mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ version: 2 }), 5000)));
    const { client, recovery } = setup(external, { refetchInterval: false });
    await vi.advanceTimersByTimeAsync(60_000);
    recovery(); await vi.advanceTimersByTimeAsync(750);
    expect(client.getQueryState(key()).fetchStatus).toBe('fetching');
    for (let tick = 0; tick < 12; tick++) { recovery(); await vi.advanceTimersByTimeAsync(750); }
    expect(external).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key())).toEqual({ version: 2 });
    expect(client.getQueryState(key()).fetchStatus).toBe('idle');
  });

  it('falha não causa retry, recovery ou polling contínuo e pode ser recuperada manualmente', async () => {
    const external = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ completed: 2096 });
    const { client, observer, recovery } = setup(external);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.getQueryState(key()).error.message).toBe('timeout');
    for (let tick = 0; tick < 6; tick++) { recovery(); await vi.advanceTimersByTimeAsync(30_000); }
    expect(external).toHaveBeenCalledTimes(1);
    expect(observer.options.refetchOnWindowFocus).toBe(false);
    expect(observer.options.refetchOnReconnect).toBe(false);
    await observer.refetch();
    expect(external).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key())).toEqual({ completed: 2096 });
  });

  it('recupera um timeout temporário sem revisão nova e conserva a última base até validar a nova', async () => {
    const external = vi.fn().mockResolvedValueOnce({ completed: 2096 })
      .mockRejectedValueOnce({ code: '57014', message: 'statement timeout' })
      .mockResolvedValueOnce({ completed: 2300 });
    const { client, observer, recovery } = setup(external);
    await vi.advanceTimersByTimeAsync(0);
    await observer.refetch();
    expect(client.getQueryState(key()).status).toBe('error');
    expect(client.getQueryData(key())).toEqual({ completed: 2096 });

    recovery(true);
    await vi.advanceTimersByTimeAsync(30_000);
    recovery(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(external).toHaveBeenCalledTimes(2);

    recovery(true);
    await vi.advanceTimersByTimeAsync(750);
    expect(external).toHaveBeenCalledTimes(3);
    expect(client.getQueryState(key()).status).toBe('success');
    expect(client.getQueryData(key())).toEqual({ completed: 2300 });

    await vi.advanceTimersByTimeAsync(60_000);
    recovery(true);
    await vi.advanceTimersByTimeAsync(750);
    expect(external).toHaveBeenCalledTimes(3);
  });

  it('apply, delete e atualização manual furam frescor, sem consultar outro setor inativo', async () => {
    const external = vi.fn(async () => ({ completed: external.mock.calls.length }));
    const { client, observer } = setup(external);
    await vi.advanceTimersByTimeAsync(0);
    const inactive = vi.fn();
    client.setQueryDefaults(key('CS'), { queryFn: inactive });
    client.setQueryData(key('CS'), { completed: 100 });
    expect(await invalidateExternalPackagingQueries(client)).toBe(true);
    expect(external).toHaveBeenCalledTimes(2);
    expect(await refreshAfterPcpBatchDeletion(client)).toBe(true);
    expect(external).toHaveBeenCalledTimes(3);
    await observer.refetch();
    expect(external).toHaveBeenCalledTimes(4);
    expect(client.getQueryData(key())).toEqual({ completed: 4 });
    expect(inactive).not.toHaveBeenCalled();
    expect(client.getQueryState(key('CS')).isInvalidated).toBe(true);
  });

  it('não mantém pedido do setor antigo nem código de contexto após a troca', async () => {
    const requests = [];
    const external = vi.fn(({ signal, queryKey }) => new Promise(resolve => { requests.push({ signal, queryKey, resolve }); }));
    const { client, observer } = setup(external);
    observer.setOptions({ ...dashboardExternalCompletionRefreshOptions(), queryKey: key('CS'), queryFn: external });
    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);
    requests[0].resolve({ sector: 'LSM' });
    requests[1].resolve({ sector: 'CS' });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.getQueryData(key('CS'))).toEqual({ sector: 'CS' });
    expect(client.getQueryData(key())).toBeUndefined();
  });
});
