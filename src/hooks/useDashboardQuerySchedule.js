import { useCallback, useEffect, useRef } from 'react';
import { CancelledError } from '@tanstack/react-query';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';

const priorities = ['production', 'goals', 'external', 'history', 'quality', 'lots', 'years'];
const cancelled = () => new CancelledError({ revert: true, silent: true });
export const dashboardActorKey = actor => JSON.stringify([actor?.id, actor?.active !== false, actor?.role, actor?.permission_version, actor?.permissions]);

// Prioritize the initial burst, then keep FIFO fairness: continuous collection
// invalidations cannot move ahead of an audit already waiting in a lane. Two
// lanes keep the slow sources bounded while production and goals load together
// (one lane made the Painel wait ~4 s for sources that do not depend on each
// other). A source never runs twice at once: a stale read keeps its source busy
// until it settles, so a new period or scope cannot overlap the old one.
export const DASHBOARD_SOURCE_LANES = 2;
export function createDashboardRequestScheduler({ lanes = DASHBOARD_SOURCE_LANES } = {}) {
  let queue = [], active = 0, scheduled = false, disposed = false, order = 0;
  const running = new Set();
  const drain = () => {
    while (!disposed && active < lanes) {
      const index = queue.findIndex(job => !running.has(job.source));
      if (index < 0) return;
      const [job] = queue.splice(index, 1);
      active++; running.add(job.source);
      void (async () => {
        try {
          job.assertCurrent();
          const result = await job.read(job.assertCurrent);
          job.assertCurrent();
          job.resolve(result);
        } catch (error) { job.reject(error); }
        finally { active--; running.delete(job.source); drain(); }
      })();
    }
  };
  return {
    run(source, read, assertCurrent = () => {}) {
      if (disposed) return Promise.reject(cancelled());
      return new Promise((resolve, reject) => {
        queue.push({ read, assertCurrent: () => { if (disposed) throw cancelled(); assertCurrent(); }, resolve, reject, source, order: order++ });
        if (!scheduled) {
          scheduled = true;
          // Only a burst that arrives on an idle queue is reordered by priority;
          // anything queued while reads are running keeps arrival order.
          const burst = active === 0;
          queueMicrotask(() => {
            scheduled = false;
            if (burst) queue.sort((a, b) => priorities.indexOf(a.source) - priorities.indexOf(b.source) || a.order - b.order);
            drain();
          });
        }
      });
    },
    stop() { disposed = true; queue.splice(0).forEach(job => job.reject(cancelled())); },
  };
}

export function captureDashboardReadGuard({ fingerprint, getFingerprint, actorKey, getActor, sectorId, signal, runtime = sectorRuntime }) {
  const captured = runtime.snapshot();
  return () => {
    const current = runtime.snapshot();
    if (signal?.aborted || fingerprint !== getFingerprint() || actorKey !== dashboardActorKey(getActor())
      || captured.enabled !== current.enabled || current.frozen
      || (captured.enabled && (!captured.context || current.context !== captured.context
        || captured.context.accountId !== getActor()?.id || captured.context.id !== sectorId))) throw cancelled();
  };
}

export function useDashboardQuerySchedule({ fingerprint, actorKey, getActor, sectorId, targets = {} }) {
  const latest = useRef(fingerprint);
  latest.current = fingerprint;
  const identity = JSON.stringify([actorKey, sectorId]);
  const targetKey = JSON.stringify({ years: identity, lots: identity, ...targets });
  const capturedTargets = JSON.parse(targetKey);
  const latestTargets = useRef(capturedTargets);
  latestTargets.current = capturedTargets;
  const queue = useRef(null);
  if (!queue.current) queue.current = createDashboardRequestScheduler();
  useEffect(() => {
    // Effects are replayed in StrictMode; a stopped lane must not be reused.
    if (!queue.current) queue.current = createDashboardRequestScheduler();
    return () => { queue.current?.stop(); queue.current = null; };
  }, []);
  const guard = useCallback(signal => {
    const assertCurrent = captureDashboardReadGuard({ fingerprint, getFingerprint: () => latest.current, actorKey, getActor, sectorId, signal });
    return () => {
      if (!queue.current) throw cancelled();
      assertCurrent();
    };
  }, [fingerprint, actorKey, getActor, sectorId]);
  const run = useCallback((source, signal, read) => {
    // A queued read follows its own query identity. Shared lot/year keys and
    // equal CSV ranges stay valid when only the visible period mode changes.
    const target = capturedTargets[source] ?? fingerprint;
    const assertCurrent = captureDashboardReadGuard({ fingerprint: target,
      getFingerprint: () => latestTargets.current[source] ?? latest.current,
      actorKey, getActor, sectorId, signal });
    assertCurrent();
    if (!queue.current) return Promise.reject(cancelled());
    return queue.current.run(source, read, assertCurrent);
  }, [targetKey, fingerprint, actorKey, getActor, sectorId]);
  return { run, guard };
}

export async function refreshDashboardSources(steps, assertCurrent) {
  for (const step of steps) {
    assertCurrent();
    await step({ cancelRefetch: false });
    assertCurrent();
  }
}
