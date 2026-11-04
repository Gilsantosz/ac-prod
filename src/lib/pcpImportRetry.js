/** Postgres rejected and rolled back the request, or PostgREST never dispatched it. */
export function pcpRequestRolledBack(error) {
  return ['55P03', '40P01', 'PGRST003'].includes(error?.code)
    || error?.code === '57014' && /statement timeout/i.test(error.message || '');
}

export function pcpReplaySafeFailure(error) {
  const status = Number(error?.status);
  return pcpRequestRolledBack(error) || [0, 408, 429, 502, 503, 504].includes(status)
    || !error?.code && /failed to fetch|networkerror|network request failed/i.test(error?.message || '');
}

/** Repeat only replayable requests or explicitly rolled back writes. */
export async function retryPcpRequest(run, { canRetry, check, onRetry, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  for (const delay of [400, 1100, null]) {
    check();
    try {
      return await run();
    } catch (error) {
      if (delay === null || !canRetry(error)) throw error;
      onRetry?.();
      await wait(delay);
    }
  }
}
