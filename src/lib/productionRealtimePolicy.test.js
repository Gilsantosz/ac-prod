import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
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
  it('reserves the CSV analytics projection for bounded recovery, not each production event', () => {
    assert.ok(recoveryKeys.includes('dashboard-external-completion'));
    assert.ok(Object.values(PRODUCTION_TABLE_QUERY_KEYS).flat().every(key => key[0] !== 'dashboard-external-completion'));
  });
  it('keeps a 30s watchdog even when the channel is SUBSCRIBED', () => {
    const env = fakeEnvironment(); let calls = 0;
    const recovery = startProductionRealtimeRecovery(() => calls++, env);
    recovery.onStatus('SUBSCRIBED');
    assert.equal(calls, 1);
    const originalTimer = [...env.timers.keys()][0];
    env.tick(); assert.equal(calls, 2);
    recovery.onStatus('SUBSCRIBED');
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
    assert.equal(calls, 3);
    recovery.onStatus('SUBSCRIBED');
    assert.equal([...env.timers.values()][0].milliseconds, 30000);
    recovery.stop();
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
