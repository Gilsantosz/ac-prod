export type ReportCellScope = { unrestricted: boolean; cells: string[] };
const canonicalKey = (value: unknown) => String(value || '').trim().toLocaleLowerCase('pt-BR');
const uniqueText = (values: unknown[]): string[] => [...new Map<string,string>(values.map((value): [string,string]=>[canonicalKey(value),String(value || '').trim()]).filter(([key])=>key)).values()];
export function resolveReportCellScope(profile: any, requested: unknown[] = []): ReportCellScope {
  const requestedCells = uniqueText(Array.isArray(requested) ? requested : []);
  const inWorkspace = Array.isArray(profile?.workspace_cells);
  if (profile?.role === 'admin' && !inWorkspace) return { unrestricted: requestedCells.length === 0, cells: requestedCells };
  const allowedCells = uniqueText(inWorkspace ? profile.workspace_cells
    : profile?.role === 'manager' && Array.isArray(profile?.managed_cells) && profile.managed_cells.length ? profile.managed_cells : [profile?.cell]);
  if (!allowedCells.length && !inWorkspace) throw new Error('ACCESS_DENIED');
  if (!requestedCells.length) return { unrestricted: false, cells: allowedCells };
  const allowedByKey = new Map(allowedCells.map(cell=>[canonicalKey(cell),cell]));
  const resolved = requestedCells.map(cell=>allowedByKey.get(canonicalKey(cell)));
  if (resolved.some(cell=>!cell)) throw new Error('ACCESS_DENIED');
  return { unrestricted: false, cells: uniqueText(resolved) };
}
