import { describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createCollectionQueryInvalidator } from '@/hooks/collectionQueryInvalidation';
import {
  PRODUCTION_TABLE_QUERY_KEYS, PRODUCTION_REALTIME_TABLES,
  PRODUCTION_RECOVERY_QUERY_KEYS, startProductionRealtimeRecovery,
} from './productionRealtimePolicy.js';

function fakeEnvironment() {
  const window = new EventTarget();
  const document = new EventTarget();
  document.visibilityState = 'visible';
  const navigator = { onLine: true };
  const timers = new Map();
  let sequence = 0;
  return { window, document, navigator, timers,
    setInterval(callback, milliseconds) { const id = ++sequence; timers.set(id, { callback, milliseconds }); return id; },
    clearInterval(id) { timers.delete(id); },
    tick() { [...timers.values()].forEach(timer => timer.callback()); },
  };
}
const keys = table => PRODUCTION_TABLE_QUERY_KEYS[table].map(key => key[0]);
const recoveryKeys = PRODUCTION_RECOVERY_QUERY_KEYS.map(key => key[0]);

describe('production realtime coverage and recovery', () => {
  it('only subscribes to verified published tables, never legacy aliases', () => {
    const published = new Set(['alert_logs', 'cells', 'production_machines', 'production_entries',
      'production_daily_goals', 'production_stage_policies', 'production_realtime_counters',
      'production_collection_events', 'production_stage_readings', 'production_orders', 'production_lots',
      'production_pieces', 'production_lot_items', 'lot_step_events', 'occurrences', 'packing_volumes',
      'packing_volume_items', 'production_cell_lot_states', 'production_cell_active_contexts',
      'shipments', 'shipment_items', 'replacement_orders', 'quality_nonconformities', 'promob_import_batches']);
    assert.ok(PRODUCTION_REALTIME_TABLES.every(table => published.has(table)));
    assert.equal(new Set(PRODUCTION_REALTIME_TABLES).size, PRODUCTION_REALTIME_TABLES.length);
    for (const absent of ['quality_defects', 'quality_occurrences', 'rejected_pieces']) {
      assert.ok(!PRODUCTION_REALTIME_TABLES.includes(absent));
    }
  });
  it('refreshes daily/dashboard production and participant rankings on entry UPDATE as well as INSERT', () => {
    for (const root of ['production', 'gamification-production-teams', 'daily-summary-year-bounds']) {
      assert.ok(keys('production_entries').includes(root), root);
    }
  });
  it('covers dashboard quality, goal contexts, batch graphs and MES alerts', () => {
    assert.ok(keys('quality_nonconformities').includes('dashboard-quality'));
    for (const root of ['dailyGoals', 'productionDailyGoals']) assert.ok(keys('production_daily_goals').includes(root));
    assert.ok(keys('promob_import_batches').includes('lot-tracking-dashboard'));
    assert.ok(keys('alert_logs').includes('all-alerts-list'));
  });
  it('refreshes consultation and integrity from batch progress without fabricating scan or productivity events', () => {
    for (const root of ['order-consultation', 'order-consultation-ongoing-lots', 'lotIntegrityData', 'lotPiecesFull', 'problematicPieces', 'integrityAuditLogs']) assert.ok(keys('promob_import_batches').includes(root), root);
    for (const root of ['operator-shift-kpis', 'oeeStats', 'gamification-production-teams', 'production']) assert.ok(!keys('promob_import_batches').includes(root), root);
  });
  it('recovers every live-query family, including goals and quality, without duplicate roots', () => {
    assert.equal(recoveryKeys.length, new Set(recoveryKeys).size);
    assert.ok(Object.values(PRODUCTION_TABLE_QUERY_KEYS).flat().every(key => recoveryKeys.includes(key[0])));
    for (const key of ['productionDailyGoals', 'dailyGoals', 'dashboard-quality', 'gamification-production-teams']) assert.ok(recoveryKeys.includes(key));
  });
  it('refreshes CSV analytics on import changes and bounded recovery, not ordinary scans', () => {
    assert.ok(recoveryKeys.includes('dashboard-external-completion'));
    assert.ok(Object.entries(PRODUCTION_TABLE_QUERY_KEYS).filter(([table])=>table!=='promob_import_batches').flatMap(([,keys])=>keys).every(key => key[0] !== 'dashboard-external-completion'));
  });
  it('keeps a 30s watchdog even when the channel is SUBSCRIBED', () => {
    const env = fakeEnvironment(); let calls = 0;
    const recovery = startProductionRealtimeRecovery(() => calls++, env);
    recovery.onStatus('SUBSCRIBED');
    assert.equal(calls, 0);
    const originalTimer = [...env.timers.keys()][0];
    env.tick(); assert.equal(calls, 1);
    recovery.onStatus('SUBSCRIBED');
    assert.equal(calls, 1);
    assert.equal(env.timers.size, 1);
    assert.equal([...env.timers.keys()][0], originalTimer);
    assert.equal([...env.timers.values()][0].milliseconds, 30000);
    recovery.stop();
  });
  it('handles CLOSED, CHANNEL_ERROR and TIMED_OUT without duplicate fallback timers', () => {
    const env = fakeEnvironment(); let calls = 0;
    const recovery = startProductionRealtimeRecovery(() => calls++, env);
    for (const status of ['CLOSED', 'CHANNEL_ERROR', 'TIMED_OUT']) {
      recovery.onStatus(status);
      assert.equal(env.timers.size, 1);
      assert.equal([...env.timers.values()][0].milliseconds, 15000);
    }
    assert.equal(calls, 1);
    recovery.onStatus('SUBSCRIBED');
    assert.equal(calls, 2);
    assert.equal([...env.timers.values()][0].milliseconds, 30000);
    recovery.stop();
  });
  it('recovers an initial failed connection even before its first successful join', () => {
    const env = fakeEnvironment(); let calls = 0;
    const recovery = startProductionRealtimeRecovery(() => calls++, env);
    recovery.onStatus('CHANNEL_ERROR'); assert.equal(calls, 1);
    recovery.onStatus('SUBSCRIBED'); assert.equal(calls, 2);
    recovery.onStatus('SUBSCRIBED'); assert.equal(calls, 2);
    recovery.onStatus('CLOSED'); assert.equal(calls, 3);
    recovery.onStatus('SUBSCRIBED'); assert.equal(calls, 4);
    env.tick(); assert.equal(calls, 5);
    recovery.stop();
  });
  it('does not refetch an already loaded page when its first subscription joins', async () => {
    vi.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const queryKey = ['production-lots', 'test-sector'];
    const read = vi.fn(async () => [{ id: 'lot-1' }]);
    const observer = new QueryObserver(client, { queryKey, queryFn: read, staleTime: Infinity });
    const invalidator = createCollectionQueryInvalidator(client);
    const recovery = startProductionRealtimeRecovery(() => invalidator.enqueue({ queryKey }), fakeEnvironment());
    const unsubscribe = observer.subscribe(() => {});
    try {
      await vi.advanceTimersByTimeAsync(0);
      assert.equal(read.mock.calls.length, 1);
      assert.equal(observer.getCurrentResult().isFetching, false);
      recovery.onStatus('SUBSCRIBED');
      await vi.advanceTimersByTimeAsync(751);
      assert.equal(read.mock.calls.length, 1, 'initial realtime join must not start another page read');
      assert.equal(observer.getCurrentResult().isFetching, false);
      recovery.onStatus('SUBSCRIBED');
      await vi.advanceTimersByTimeAsync(751);
      assert.equal(read.mock.calls.length, 1, 'transport upgrade without loss is still the same connection');
    } finally {
      recovery.stop(); invalidator.stop(); unsubscribe(); client.clear(); vi.useRealTimers();
    }
  });
  it('coalesces a disconnection/reconnection burst into one read while preserving watchdog recovery', async () => {
    vi.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const queryKey = ['production-lots', 'test-sector'];
    const read = vi.fn(async () => [{ id: 'lot-1' }]);
    const observer = new QueryObserver(client, { queryKey, queryFn: read, staleTime: Infinity });
    const env = fakeEnvironment();
    const invalidator = createCollectionQueryInvalidator(client);
    const recovery = startProductionRealtimeRecovery(() => invalidator.enqueue({ queryKey }), env);
    const unsubscribe = observer.subscribe(() => {});
    try {
      await vi.advanceTimersByTimeAsync(0);
      recovery.onStatus('SUBSCRIBED');
      recovery.onStatus('CLOSED'); recovery.onStatus('CHANNEL_ERROR'); recovery.onStatus('TIMED_OUT');
      recovery.onStatus('SUBSCRIBED');
      env.window.dispatchEvent(new Event('online'));
      env.document.dispatchEvent(new Event('visibilitychange'));
      env.window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(751);
      assert.equal(read.mock.calls.length, 2, 'connection loss, restore and focus share one authoritative reread');
      assert.equal([...env.timers.values()][0].milliseconds, 30000);
      env.tick(); await vi.advanceTimersByTimeAsync(751);
      assert.equal(read.mock.calls.length, 3, 'silent missing events still recover on the watchdog');
    } finally {
      recovery.stop(); invalidator.stop(); unsubscribe(); client.clear(); vi.useRealTimers();
    }
  });
  it('pauses hidden/offline recovery and refreshes when the user returns', () => {
    const env = fakeEnvironment(); let calls = 0;
    const recovery = startProductionRealtimeRecovery(() => calls++, env);
    env.document.visibilityState = 'hidden'; env.tick();
    env.window.dispatchEvent(new Event('focus')); assert.equal(calls, 0);
    env.document.visibilityState = 'visible'; env.navigator.onLine = false; env.tick();
    assert.equal(calls, 0);
    env.navigator.onLine = true; env.window.dispatchEvent(new Event('online'));
    env.document.dispatchEvent(new Event('visibilitychange'));
    env.window.dispatchEvent(new Event('focus')); assert.equal(calls, 3);
    recovery.stop();
  });
  it('cleans up timers/listeners and ignores late channel callbacks after logout/unmount', () => {
    const env = fakeEnvironment(); let calls = 0;
    const recovery = startProductionRealtimeRecovery(() => calls++, env);
    const oldTick = [...env.timers.values()][0].callback;
    recovery.stop(); recovery.stop();
    oldTick(); recovery.onStatus('SUBSCRIBED'); recovery.onStatus('CLOSED');
    env.window.dispatchEvent(new Event('online')); env.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(calls, 0); assert.equal(env.timers.size, 0);
  });
});
