import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStaggeredQueryPoller, subscribeStaggeredQueryPolling } from '../useStaggeredQueryPolling';

describe('station downtime polling dispersion and scope', () => {
  const stopped = [];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { stopped.splice(0).forEach(stop => stop()); vi.clearAllTimers(); vi.useRealTimers(); });
  const client = () => ({ getQueryState: vi.fn(() => ({ fetchStatus: 'idle' })), invalidateQueries: vi.fn().mockResolvedValue() });

  it('spreads 300 station polls through the first ten seconds and keeps one poll per station every ten seconds', async () => {
    const calls = [], queryClient = client();
    queryClient.invalidateQueries.mockImplementation(({ queryKey }) => { calls.push({ key: queryKey, at: Date.now() }); return Promise.resolve(); });
    const began = Date.now();
    for (let index = 0; index < 300; index++) {
      const poller = createStaggeredQueryPoller(queryClient, ['active-downtime', 'Corte', 'machine-' + index], { random: () => index / 300 });
      stopped.push(poller.stop);
    }
    expect(calls).toHaveLength(0, 'Recurring scheduling does not replace the initial query read');
    await vi.advanceTimersByTimeAsync(9999);
    expect(calls).toHaveLength(300);
    const bins = Array.from({ length: 10 }, (_, second) => calls.filter(call => Math.floor((call.at - began) / 1000) === second).length);
    expect(bins).toEqual(Array(10).fill(30));
    await vi.advanceTimersByTimeAsync(10000);
    expect(calls).toHaveLength(600);
    for (let index = 0; index < 300; index++) {
      const actor = calls.filter(call => call.key[2] === 'machine-' + index);
      expect(actor[1].at - actor[0].at).toBe(10000);
    }
  });

  it('shares the timer for identical scope and does not stop another observer or poll a replaced scope', async () => {
    const queryClient = client(), key = ['active-downtime', 'Corte', 'one'];
    const first = subscribeStaggeredQueryPolling(queryClient, key, { random: () => 0.5 });
    const second = subscribeStaggeredQueryPolling(queryClient, [...key], { random: () => 0.1 });
    stopped.push(first, second);
    await vi.advanceTimersByTimeAsync(5000);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    expect(queryClient.invalidateQueries).toHaveBeenLastCalledWith(
      { queryKey: key, exact: true, refetchType: 'active' }, { cancelRefetch: false });
    first(); await vi.advanceTimersByTimeAsync(10000);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(2);
    second();
    const other = subscribeStaggeredQueryPolling(queryClient, ['active-downtime', 'Borda', 'two'], { random: () => 0.2 });
    stopped.push(other); await vi.advanceTimersByTimeAsync(10000);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(3);
    expect(queryClient.invalidateQueries.mock.calls.at(-1)[0].queryKey).toEqual(['active-downtime', 'Borda', 'two']);
  });

  it('deduplicates in-flight reads, skips hidden/offline polling and recovers immediately on focus', async () => {
    const queryClient = client(); let visibleOnline = true;
    queryClient.getQueryState.mockReturnValue({ fetchStatus: 'fetching' });
    const poller = createStaggeredQueryPoller(queryClient, ['active-downtime', 'Corte', 'one'], { random: () => 0.5, canPoll: () => visibleOnline });
    stopped.push(poller.stop);
    await vi.advanceTimersByTimeAsync(5000); expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    queryClient.getQueryState.mockReturnValue({ fetchStatus: 'idle' }); visibleOnline = false;
    await vi.advanceTimersByTimeAsync(10000); expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    visibleOnline = true; window.dispatchEvent(new Event('focus'));
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    poller.stop(); window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(20000);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
  });
});
