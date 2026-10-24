export const PRODUCTION_RETENTION_YEARS = 1;

/** Twelve calendar months, preserving UTC time and clamping leap day. */
export function productionRetentionUntil(value = new Date()) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) throw new Error('Data de retenção inválida.');
  const year = date.getUTCFullYear() + PRODUCTION_RETENTION_YEARS;
  const month = date.getUTCMonth();
  const day = Math.min(date.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return new Date(Date.UTC(year, month, day, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds())).toISOString();
}
