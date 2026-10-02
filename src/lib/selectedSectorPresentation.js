// Presentation projections never replace the original assignments used by editors.
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
const key = (value) => String(value || '').trim().toLowerCase();
export function profileCellNames(profile) {
  let values = profile?.managed_cells?.length ? profile.managed_cells
    : profile?.access_scope?.cells?.length ? profile.access_scope.cells : profile?.cell || [];
  if (typeof values === 'string') {
    try { values = JSON.parse(values); } catch { values = [values]; }
  }
  if (!Array.isArray(values)) values = [values];
  return [...new Set(values.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()))];
}
export function visibleProfileCells(profile, context) {
  const names = profileCellNames(profile);
  if (!context) return names;
  const allowed = new Map(context.cells.map(c => [key(c.name), c.name]));
  return [...new Set(names.filter(n => allowed.has(key(n))).map(n => allowed.get(key(n))))];
}
export function visibleOperator(operator, context, machines = []) {
  if (!context) return operator;
  const ids = new Set(context.cells.map(c => c.id));
  const names = new Map(context.cells.map(c => [key(c.name), c.name]));
  const machineIds = new Set(machines.filter(m => ids.has(m.cell_id)).map(m => m.id));
  const primaryCellVisible = ids.has(operator.primary_cell_id || operator.primary_cell?.id);
  return { ...operator,
    cells: (Array.isArray(operator.cells) ? operator.cells : []).filter(n => names.has(key(n))).map(n => names.get(key(n))),
    primary_cell: primaryCellVisible ? operator.primary_cell : null,
    primary_machine: machineIds.has(operator.primary_machine_id || operator.primary_machine?.id) ? operator.primary_machine : null,
    cell_assignments: (operator.cell_assignments || []).filter(a => ids.has(a.cell_id)),
    machine_assignments: (operator.machine_assignments || []).filter(a => machineIds.has(a.machine_id)),
  };
}
export function groupOperatorsByCells(operators, cells) {
  const names = new Map(cells.map(c => [key(c.name), c.name]));
  const aliases = new Map();
  for (const cell of cells) {
    const alias = getCanonicalCellKey(cell.name);
    // Ambiguous aliases never invent a link; exact catalog names still match.
    aliases.set(alias, aliases.has(alias) ? null : cell.name);
  }
  const groups = Object.fromEntries([...cells.map(c => [c.name, []]), ['Outros', []]]);
  for (const operator of operators) {
    const assigned = Array.isArray(operator.cells) && operator.cells.length ? operator.cells
      : operator.primary_cell ? [typeof operator.primary_cell === 'string' ? operator.primary_cell : operator.primary_cell.name] : [];
    const matches = [...new Set(assigned.map(n => names.get(key(n)) || aliases.get(getCanonicalCellKey(n))).filter(Boolean))];
    for (const name of matches) groups[name].push(operator);
    if (!matches.length) groups.Outros.push(operator);
  }
  return groups;
}
