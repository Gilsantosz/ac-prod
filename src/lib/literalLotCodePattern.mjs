// PostgREST aliases * to % for ilike. imatch keeps an escaped, anchored
// PostgreSQL expression literal, including *, %, _, slashes and backslashes.
export function literalLotCodePattern(code) {
  return `^${code.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
}
