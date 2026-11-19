// This audit projection is more expensive than live collection counters.
// Ordinary scans must not restart it; explicit mutations/manual refresh bypass
// this budget, while shared recovery bounds the age of cross-client changes.
export const DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT = 'dashboard-external-completion';
export const DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS = 60_000;

const TRANSIENT_AUDIT_CODES = new Set(['40001', '57014', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', 'PGRST504']);

export function isTransientDashboardCompletionError(error) {
  return Boolean(error) && (TRANSIENT_AUDIT_CODES.has(error.code)
    || [429, 502, 503, 504].includes(error.status)
    || (!error.code && /failed to fetch|networkerror|load failed|fetch failed/i.test(error.message || '')));
}

// Day cards must not wait for the monthly audit ledger. Historical data ends
// before the selected day, so merging the two responses cannot double count it.
// The card sparklines and the weekly trend only read the six previous days; the
// whole month (~24 CSV lots, seconds each on a cold server cache) is read only
// while a monthly panel is on screen, otherwise the sparklines took minutes.
export const DASHBOARD_TREND_HISTORY_DAYS = 6;
export function dashboardExternalCompletionRanges(period, historyRange, { monthly = true } = {}) {
  const active = { from: period.from, to: period.to };
  if (!period.valid || period.mode !== 'day' || historyRange.startDate >= period.from) return { active, history: null };
  const shift = days => {
    const date = new Date(`${period.from}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const weekStart = shift(-DASHBOARD_TREND_HISTORY_DAYS);
  const from = monthly || weekStart < historyRange.startDate ? historyRange.startDate : weekStart;
  return { active, history: { from, to: shift(-1) } };
}

export function dashboardExternalCompletionRefreshOptions({ annualMode = false, historical = false } = {}) {
  const errorCooldown = annualMode ? 15 * 60_000 : historical ? 5 * 60_000 : DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS;
  return {
    staleTime: DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS,
    retry: false,
    retryOnMount: false,
    refetchOnMount: query => !query.state.error,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchInterval: false,
    meta: {
      revisionTracked: true,
      manualRecoveryOnError: true,
      errorRecoveryIntervalMs: error => isTransientDashboardCompletionError(error) ? errorCooldown : 0,
      minRefreshIntervalMs: DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS,
      recoveryStaleTimeMs: annualMode ? 15 * 60_000 : DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS,
    },
  };
}

