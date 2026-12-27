import { canUseAiOperations } from './aiContextService';

export function authorizedPreviewCells(user, sector) {
  const sectorCells = [...new Set((sector?.cells || []).filter(row => row.active !== false).map(row => row.name).filter(Boolean))];
  const assigned = user?.role === 'admin' ? null : user?.role === 'manager' && user.managed_cells?.length ? user.managed_cells : user?.cell ? [user.cell] : null;
  return sectorCells.filter(name => !assigned || assigned.includes(name));
}

export function validatePreviewCriteria({ user, sector, sectorId, startDate, endDate, cells }) {
  if (!user?.id || !canUseAiOperations(user) || !sectorId || !sector?.active || sector.id !== sectorId || sector.accountId !== user.id) {
    throw new Error('O setor ou o acesso mudou. Abra a prévia no setor atual para continuar.');
  }
  const validDate = text => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().slice(0,10) === text;
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate || Date.parse(endDate) - Date.parse(startDate) > 89 * 86400000) {
    throw new Error('Escolha um período válido de até 90 dias para esta prévia.');
  }
  const allowed = authorizedPreviewCells(user, sector);
  if (!Array.isArray(cells) || cells.length === 0 || cells.some(name => !allowed.includes(name))) {
    throw new Error('Uma ou mais células não estão autorizadas no setor atual. Consulte a prévia novamente.');
  }
  return { startDate, endDate, cells:[...new Set(cells)] };
}

// fetchAiContext has already limited these activity sources to the authorized
// period and cells. The global lot directory is not itself evidence of activity.
export function restrictLotsToActivity(context) {
  const activity = [...(context.entries || []), ...(context.occurrences || []), ...(context.qualityNonconformities || [])];
  const ids = new Set(activity.map(row => row.lot_id).filter(Boolean));
  const codesWithoutIds = new Set(activity.filter(row => !row.lot_id).map(row => row.lot_code).filter(Boolean));
  const counts = new Map();
  for (const lot of context.lots || []) counts.set(lot.lot_code, (counts.get(lot.lot_code) || 0) + 1);
  return { ...context, lots: (context.lots || []).filter(lot => ids.has(lot.id) || (counts.get(lot.lot_code) === 1 && codesWithoutIds.has(lot.lot_code))) };
}
