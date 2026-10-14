import { scheduleCollectionQueryInvalidation } from './collectionQueryInvalidation.js';

export const COLLECTION_LOT_KPI_RECONCILIATION_DELAYS_MS = Object.freeze([3_000, 8_000, 35_000]);

/** One bounded window for a stale station; each read resolves the latest lot. */
export function scheduleCollectionLotKpiReconciliation({
  queryClient,
  cellName,
  machineId,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  scheduleInvalidation = scheduleCollectionQueryInvalidation,
}) {
  let active = true;
  const timers = COLLECTION_LOT_KPI_RECONCILIATION_DELAYS_MS.map((delay) => setTimer(() => {
    if (!active) return;
    scheduleInvalidation(queryClient, {
      queryKey: ['collection-kpis', cellName, machineId],
      // Cleanup also excludes a refresh already waiting in the shared 750 ms
      // window, without cancelling a GET that has started.
      predicate: () => active,
    });
  }, delay));

  return () => {
    active = false;
    timers.forEach((timer) => clearTimer(timer));
  };
}
