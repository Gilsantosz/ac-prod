import { useEffect } from 'react';

const schedulers = new WeakMap();
export const STATION_DOWNTIME_POLL_INTERVAL_MS = 10_000;

export function createStaggeredQueryPoller(queryClient, queryKey, {
  intervalMs = STATION_DOWNTIME_POLL_INTERVAL_MS,
  random = Math.random,
  canPoll = () => navigator.onLine !== false && document.visibilityState !== 'hidden',
} = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('Invalid query polling interval');
  const scope = [...queryKey];
  let stopped = false, timer = null;
  const poll = () => {
    if (stopped || !canPoll()) return;
    if (queryClient.getQueryState(scope)?.fetchStatus === 'fetching') return;
    void Promise.resolve(queryClient.invalidateQueries(
      { queryKey: scope, exact: true, refetchType: 'active' },
      { cancelRefetch: false },
    )).catch(() => { /* The query retains its own error and last authoritative value. */ });
  };
  const schedule = delay => {
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      poll();
      schedule(intervalMs);
    }, delay);
  };
  // The query itself performs the initial authoritative read. Spread only
  // recurring polls across the first interval; subsequent intervals stay 10s.
  const phase = Math.max(0, Math.min(1, Number(random()) || 0));
  schedule(Math.floor(phase * intervalMs));
  const resume = () => poll();
  window.addEventListener('focus', resume);
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', resume);
  return { stop() {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    window.removeEventListener('focus', resume);
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
  } };
}

export function subscribeStaggeredQueryPolling(queryClient, queryKey, options) {
  let byScope = schedulers.get(queryClient);
  if (!byScope) { byScope = new Map(); schedulers.set(queryClient, byScope); }
  const key = JSON.stringify(queryKey);
  let scheduler = byScope.get(key);
  if (!scheduler) {
    scheduler = { users: 0, poller: createStaggeredQueryPoller(queryClient, queryKey, options) };
    byScope.set(key, scheduler);
  }
  scheduler.users += 1;
  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    scheduler.users -= 1;
    if (!scheduler.users) { scheduler.poller.stop(); byScope.delete(key); }
  };
}

export function useStaggeredQueryPolling(queryClient, queryKey, enabled = true) {
  const scope = JSON.stringify(queryKey);
  useEffect(() => {
    if (!enabled) return undefined;
    return subscribeStaggeredQueryPolling(queryClient, JSON.parse(scope));
  }, [queryClient, scope, enabled]);
}
