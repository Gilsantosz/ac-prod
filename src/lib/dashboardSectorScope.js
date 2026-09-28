// UI scoping complements server authorization; it never grants access.
export function resolveDashboardSectorScope({ sectors = [], selectedId, isAdmin = false, enforced = true }) {
  const available = sectors.filter((sector) => sector.active !== false);
  if (enforced === false && !isAdmin) {
    // Setup mode retains the old server permissions until an administrator
    // explicitly enables the new policy after assigning the teams.
    return { id: 'legacy', name: 'Visão atual', cellNames: undefined, available: [], allowed: true, preparation: true };
  }
  const selected = available.find((sector) => sector.id === selectedId);
  if (isAdmin && (!selectedId || selectedId === 'all')) {
    return { id: 'all', name: 'Visão geral', cellNames: undefined, available, allowed: true };
  }
  const sector = selected || available[0];
  if (!sector) return { id: null, name: '', cellNames: [], available, allowed: false };
  return { id: sector.id, name: sector.name, available, allowed: true,
    cells: (sector.cells || []).filter((cell) => cell.active !== false),
    cellNames: [...new Set((sector.cells || []).map((cell) => cell.name).filter(Boolean))].sort() };
}
