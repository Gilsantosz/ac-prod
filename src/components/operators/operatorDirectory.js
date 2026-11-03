import { resolveOperatorShiftWindow } from '@/lib/shiftWindowService';

// A directory can contain many people on the same three shifts. Resolve each
// timezone/window once per clock tick instead of repeating Intl work per row.
let windowInstant;
const workWindows = new Map();

export function operatorLocked(operator, now = new Date()) {
  return Boolean(operator.locked_until && new Date(operator.locked_until).getTime() > now.getTime());
}

export function operatorInWorkPeriod(operator, now = new Date(), timezone = 'America/Sao_Paulo') {
  if (operator.active === false || operatorLocked(operator, now) || !operator.shift_start_time || !operator.shift_end_time) return false;
  const instant = now.getTime();
  if (windowInstant !== instant) { windowInstant = instant; workWindows.clear(); }
  const key = `${timezone}|${operator.shift_start_time}|${operator.shift_end_time}`;
  if (workWindows.has(key)) return workWindows.get(key);
  try {
    const result = resolveOperatorShiftWindow({ shiftStartTime: operator.shift_start_time, shiftEndTime: operator.shift_end_time, timezone, referenceTime: now }).isInsideShift;
    workWindows.set(key, result);
    return result;
  } catch { workWindows.set(key, false); return false; }
}

export function operatorDirectorySummary(operators, now = new Date(), timezone = 'America/Sao_Paulo') {
  const active = operators.filter(operator => operator.active !== false && !operatorLocked(operator, now)).length;
  return { total: operators.length, active, working: operators.filter(operator => operatorInWorkPeriod(operator, now, timezone)).length, unavailable: operators.length - active };
}

export const operatorSearchText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
