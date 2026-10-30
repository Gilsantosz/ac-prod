export function isExternalPackagingTransientFailure(error) {
  // A permission/validation/conflict code takes precedence over a message
  // containing "timeout". Retrying such a rejection cannot repair the job.
  if (error?.code && !['57014', '55P03', 'PGRST003'].includes(error.code)) return false;
  if (/user request|client request|aborted|cancelada pelo usu[aá]rio/i.test(error?.message || '')) return false;
  return ['57014', '55P03', 'PGRST003'].includes(error?.code)
    || [408, 429, 502, 503, 504].includes(Number(error?.status))
    || /statement timeout|lock timeout|tempo (?:limite|excedido)|failed to fetch|networkerror|gateway timeout/i.test(error?.message || '');
}

export function externalPackagingRetryDelay(attempt, error, { random = Math.random, now = Date.now } = {}) {
  const exponential = Math.min(8000, 500 * 2 ** Math.min(10, Math.max(0, attempt - 1)));
  const jitter = exponential * (0.5 + Math.max(0, Math.min(1, Number(random()) || 0)));
  const header = error?.retryAfter ?? error?.headers?.get?.('Retry-After') ?? error?.headers?.['retry-after'];
  const seconds = header == null || String(header).trim() === '' ? NaN : Number(header);
  const serverDelay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000
    : typeof header === 'string' ? Math.max(0, Date.parse(header) - now()) : 0;
  // The caller applies its total wait budget. Do not shorten Retry-After here.
  return Math.ceil(Math.max(jitter, Number.isFinite(serverDelay) ? serverDelay : 0));
}
