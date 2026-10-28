import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { invalidateExternalPackagingQueries } from './externalPackagingInvalidation.mjs';

const clients = [];
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); });

it('refreshes active operational snapshots after completion and marks inactive pages stale without querying another sector', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } }); clients.push(client);
  const activeKey = ['pcp-batches', 'dashboard-operational', 'user:LSM'];
  client.setQueryData(activeKey, { completed: 0, pending: 2103 });
  const fresh = vi.fn(async () => ({ completed: 2096, pending: 7 }));
  const observer = new QueryObserver(client, { queryKey: activeKey, queryFn: fresh, staleTime: Infinity });
  const unsubscribe = observer.subscribe(() => {});
  const inactiveKey = ['general-lot-tracking', 'batch', 'old-CS-sector'];
  const inactiveLoad = vi.fn();
  client.setQueryDefaults(inactiveKey, { queryFn: inactiveLoad });
  client.setQueryData(inactiveKey, { completed: 0 });
  client.setQueryData(['dailyGoals', 'dashboard'], { target: 200 });
  const csvKey = ['dashboard-external-completion', 'user:LSM'];
  client.setQueryData(csvKey, { entries: [] });
  for (const prefix of ['order-consultation', 'lotIntegrityData', 'production-lots', 'replacement-orders', 'packing-progress']) client.setQueryData([prefix, 'same-scope'], {});
  expect(await invalidateExternalPackagingQueries(client)).toBe(true);
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(activeKey)).toEqual({ completed: 2096, pending: 7 });
  expect(inactiveLoad).not.toHaveBeenCalled();
  expect(client.getQueryState(inactiveKey).isInvalidated).toBe(true);
  for (const prefix of ['order-consultation', 'lotIntegrityData', 'production-lots', 'replacement-orders', 'packing-progress']) expect(client.getQueryState([prefix, 'same-scope']).isInvalidated).toBe(true);
  expect(client.getQueryState(['dailyGoals', 'dashboard']).isInvalidated).toBe(false);
  expect(client.getQueryState(csvKey).isInvalidated).toBe(true);
  unsubscribe();
});

it('does not turn a refresh transport failure into a failed business completion', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const client = { invalidateQueries: vi.fn().mockRejectedValue(new Error('Offline')) };
  await expect(invalidateExternalPackagingQueries(client)).resolves.toBe(false);
  expect(warn).toHaveBeenCalledTimes(2);
});

it('reconciles an active MES diagnostic once without restarting an in-flight diagnostic or waiting for it', async () => {
  const client = { invalidateQueries: vi.fn(options => options.queryKey ? new Promise(() => {}) : Promise.resolve()) };
  await expect(invalidateExternalPackagingQueries(client)).resolves.toBe(true);
  const diagnosticCalls = client.invalidateQueries.mock.calls.filter(([options]) => options.queryKey?.[0] === 'mes-alert-diagnostic');
  expect(diagnosticCalls).toEqual([[{ queryKey: ['mes-alert-diagnostic'], refetchType: 'active' }, { cancelRefetch: false }]]);
  expect(client.invalidateQueries).toHaveBeenCalledTimes(2);
});

it('does not turn a background diagnostic failure into a failed completion or prevent the operational refresh', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const client = { invalidateQueries: vi.fn(options => options.queryKey ? Promise.reject(new Error('Diagnostic unavailable')) : Promise.resolve()) };
  await expect(invalidateExternalPackagingQueries(client)).resolves.toBe(true);
  await Promise.resolve();
  expect(client.invalidateQueries).toHaveBeenCalledWith(expect.objectContaining({ predicate: expect.any(Function), refetchType: 'active' }));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('[Alertas MES]'), expect.any(Error));
});

it('accepts a synchronous void return from the invalidator', async () => {
  const client = { invalidateQueries: vi.fn() };
  await expect(invalidateExternalPackagingQueries(client)).resolves.toBe(true);
  expect(client.invalidateQueries).toHaveBeenCalledTimes(2);
});

it('contains a synchronous background diagnostic exception', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const client = { invalidateQueries: vi.fn(options => { if (options.queryKey) throw new Error('Diagnostic setup failed'); }) };
  await expect(invalidateExternalPackagingQueries(client)).resolves.toBe(true);
  await Promise.resolve();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('[Alertas MES]'), expect.any(Error));
});

