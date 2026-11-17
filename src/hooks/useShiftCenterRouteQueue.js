import { useCallback, useEffect, useRef } from 'react';
import { CancelledError } from '@tanstack/react-query';

const cancelled = () => new CancelledError({ revert: true, silent: true });

// Every route read enters the same bounded lane, including polling and manual
// invalidations. Cancelling a running transport does not free its slot early.
export function createShiftCenterRouteQueue({ limit = 2, selectedLot = () => '' } = {}) {
  const waiting = [], active = new Set();
  let stopped = false, scheduled = false;
  const schedule = () => {
    if (stopped || scheduled) return;
    scheduled = true;
    queueMicrotask(drain);
  };
  const drain = () => {
    scheduled = false;
    if (stopped) return;
    while (active.size < limit && waiting.length) {
      const preferred = waiting.findIndex(job => job.id === selectedLot());
      const [job] = waiting.splice(preferred < 0 ? 0 : preferred, 1);
      job.started = true;
      active.add(job);
      void (async () => {
        try {
          job.assertCurrent();
          if (job.controller.signal.aborted) throw cancelled();
          const value = await job.read(job.controller.signal);
          job.assertCurrent();
          if (stopped || job.controller.signal.aborted) throw cancelled();
          job.resolve(value);
        } catch (error) { job.reject(error); }
        finally { job.cleanup(); active.delete(job); schedule(); }
      })();
    }
  };
  return {
    run(id, signal, read, assertCurrent = () => {}) {
      if (stopped || signal?.aborted) return Promise.reject(cancelled());
      return new Promise((resolve, reject) => {
        const controller = new AbortController();
        const job = { id, read, assertCurrent, controller, resolve, reject, started: false };
        const abort = () => {
          controller.abort();
          reject(cancelled());
          if (!job.started) {
            const index = waiting.indexOf(job);
            if (index >= 0) waiting.splice(index, 1);
            job.cleanup();
          }
        };
        job.cleanup = () => signal?.removeEventListener('abort', abort);
        job.abort = abort;
        signal?.addEventListener('abort', abort, { once: true });
        waiting.push(job);
        schedule();
      });
    },
    stop() {
      stopped = true;
      [...waiting, ...active].forEach(job => job.abort());
    },
  };
}

export function useShiftCenterRouteQueue({ scopeKey, selectedLot = '' }) {
  const latest = useRef({ scopeKey, selectedLot });
  latest.current = { scopeKey, selectedLot };
  const queue = useRef(null);
  const create = () => createShiftCenterRouteQueue({ selectedLot: () => latest.current.selectedLot });
  if (!queue.current) queue.current = create();
  useEffect(() => {
    // StrictMode replays effects: the second setup needs a fresh, live queue.
    if (!queue.current) queue.current = create();
    return () => { queue.current?.stop(); queue.current = null; };
  }, [scopeKey]);
  return useCallback((id, signal, read) => {
    const assertCurrent = () => {
      if (!queue.current || latest.current.scopeKey !== scopeKey || signal?.aborted) throw cancelled();
    };
    if (!queue.current) return Promise.reject(cancelled());
    return queue.current.run(id, signal, read, assertCurrent);
  }, [scopeKey]);
}
