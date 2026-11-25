// Relógio do turno da Central. Mesma convenção de horários usada no restante do
// sistema (ocorrências e metas): 1º 06–14, 2º 14–22, 3º 22–06, horário de Brasília.
export const SHIFT_TIMEZONE = 'America/Sao_Paulo';
export const SHIFT_WINDOWS = Object.freeze({
  '1º Turno': { start: 6, end: 14 },
  '2º Turno': { start: 14, end: 22 },
  '3º Turno': { start: 22, end: 30 },
});
// Abaixo disso o ritmo ainda não representa o turno: a projeção fica suspensa.
export const MIN_PROJECTION_HOURS = 0.5;

const hourLabel = hours => `${String(Math.floor(hours) % 24).padStart(2, '0')}:${String(Math.round((hours % 1) * 60)).padStart(2, '0')}`;

export function localClock(now = new Date(), timeZone = SHIFT_TIMEZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(now)).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  return { hour: parts.hour, minute: parts.minute, hours: parts.hour + parts.minute / 60 };
}

/** Turno do relógio agora. Entre 00h e 06h o 3º turno é o que começou no dia anterior. */
export function currentShiftName(now = new Date()) {
  const { hour } = localClock(now);
  if (hour >= 6 && hour < 14) return '1º Turno';
  if (hour >= 14 && hour < 22) return '2º Turno';
  return '3º Turno';
}

/**
 * Andamento dos turnos de HOJE (data da Central). `shiftNames` vazio ou
 * "all" usa os turnos informados em `availableShifts` (os que têm meta).
 * Devolve horas decorridas/totais e a fração usada nas projeções.
 */
export function shiftClock(selected, { now = new Date(), availableShifts = [] } = {}) {
  const names = (selected && selected !== 'all' ? [selected] : availableShifts).filter(name => SHIFT_WINDOWS[name]);
  if (!names.length) return null;
  const windows = names.map(name => ({ name, ...SHIFT_WINDOWS[name] })).sort((a, b) => a.start - b.start);
  const { hours } = localClock(now);
  let elapsed = 0, total = 0;
  for (const window of windows) {
    const duration = window.end - window.start;
    total += duration;
    elapsed += Math.min(duration, Math.max(0, hours - window.start));
  }
  const start = windows[0].start, end = windows.at(-1).end;
  return {
    names: windows.map(window => window.name),
    label: windows.length === 1 ? windows[0].name : `${windows.length} turnos com meta`,
    startLabel: hourLabel(start), endLabel: hourLabel(end),
    elapsedHours: elapsed, totalHours: total, remainingHours: Math.max(0, total - elapsed),
    fraction: total ? elapsed / total : 0,
    started: elapsed > 0, ended: elapsed >= total,
    projectable: elapsed >= MIN_PROJECTION_HOURS && elapsed < total,
  };
}

/** Turno a abrir por padrão: o do relógio, se ele tem meta hoje e já começou. */
export function defaultShiftFor(availableShifts = [], now = new Date()) {
  const name = currentShiftName(now);
  if (!availableShifts.includes(name)) return 'all';
  const clock = shiftClock(name, { now });
  return clock?.started ? name : 'all';
}

export function formatHours(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return '0 min';
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
