import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCollectionTraceabilityCoalescer } from '../collectionTraceabilityCoalescer';

describe('automatic traceability workload', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => vi.useRealTimers());
  it('keeps a leading read and fixed trailing deadlines during uninterrupted one-second scans', async () => {
    const calls = [], load = vi.fn(async target => { calls.push({ target, at: Date.now() }); });
    const scheduler = createCollectionTraceabilityCoalescer({ load });
    scheduler.requestAutomatic('piece-0');
    for (let second = 1; second <= 11; second++) {
      await vi.advanceTimersByTimeAsync(1000);
      scheduler.requestAutomatic(`piece-${second}`);
    }
    expect(calls).toEqual([{ target: 'piece-0', at: 0 }, { target: 'piece-4', at: 5000 }, { target: 'piece-9', at: 10000 }]);
    scheduler.stop();
  });
  it('aborts an obsolete selection and refuses its late response even if the transport ignores abort', async () => {
    const resolve = [], signals = [], onResult = vi.fn();
    const scheduler = createCollectionTraceabilityCoalescer({ load: (target, { signal }) => {
      signals.push(signal); return new Promise(done => resolve.push(done));
    }, onResult });
    scheduler.requestAutomatic('old-piece'); scheduler.requestAutomatic('latest-piece');
    expect(signals[0].aborted).toBe(true);
    resolve[0]('OLD'); await Promise.resolve(); expect(onResult).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000); resolve[1]('LATEST'); await Promise.resolve();
    expect(onResult).toHaveBeenCalledTimes(1); expect(onResult).toHaveBeenCalledWith('LATEST', 'latest-piece'); scheduler.stop();
  });
  it('honors explicit selection and refresh immediately without releasing an older trailing selection', async () => {
    const load = vi.fn(async () => ({})); const scheduler = createCollectionTraceabilityCoalescer({ load });
    scheduler.requestAutomatic('scan'); scheduler.requestAutomatic('queued-scan');
    await vi.advanceTimersByTimeAsync(1000); scheduler.requestImmediate('manual'); scheduler.requestImmediate('manual-refresh');
    expect(load.mock.calls.map(call => call[0])).toEqual(['scan', 'manual', 'manual-refresh']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(3); scheduler.stop();
  });
  it('does not publish errors or issue pending queries after disposal', async () => {
    let reject; const onError = vi.fn(), onResult = vi.fn();
    const load = vi.fn(() => new Promise((_, fail) => { reject = fail; }));
    const scheduler = createCollectionTraceabilityCoalescer({ load, onError, onResult });
    scheduler.requestAutomatic('first'); scheduler.requestAutomatic('next'); scheduler.stop();
    reject(new Error('obsolete')); await vi.advanceTimersByTimeAsync(10_000);
    expect(load).toHaveBeenCalledTimes(1); expect(onError).not.toHaveBeenCalled(); expect(onResult).not.toHaveBeenCalled();
  });
});
