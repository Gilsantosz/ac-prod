export function isExternalPackagingTransientFailure(error) {
  return ['57014', '55P03', 'PGRST003'].includes(error?.code)
    || /statement timeout|lock timeout|tempo (?:limite|excedido)|failed to fetch|networkerror|gateway timeout/i.test(error?.message || '');
}
