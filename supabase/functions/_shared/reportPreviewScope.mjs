import { REPORT_SHIFTS } from './reportTime.mjs';

function names(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) throw new Error('REPORT_PREVIEW_FILTER_INVALID');
  return [...new Set(value)].sort();
}

function intersectSelection(selection, configured) {
  if (!selection.length) return configured;
  if (!configured.length) return selection;
  // Preserve the exact configured cell name, including registry whitespace.
  const selected = new Set(selection.map(name => name.trim()));
  const common = configured.filter(name => selected.has(name.trim()));
  if (!common.length) throw new Error('REPORT_PREVIEW_SCOPE_EMPTY');
  return common;
}

// A page may show more shifts/cells than a delivery schedule permits. Narrow
// a new preview to their intersection; an empty intersection must never mean all.
// Frozen history/revisions deliberately do not use this helper.
export function constrainReportPreview(schedule, override = {}) {
  const shifts = names(override.shifts).map(name => name.trim());
  if (shifts.some(shift => !REPORT_SHIFTS.includes(shift))) throw new Error('REPORT_SHIFT_INVALID');
  return {
    ...override,
    shifts: intersectSelection(shifts, names(schedule.shift_filter).length ? names(schedule.shift_filter) : REPORT_SHIFTS),
    cells: intersectSelection(names(override.cells), names(schedule.cell_filter)),
  };
}
