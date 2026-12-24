// Relógio do turno da Central, do Painel e dos apontamentos, no horário de Brasília.
// O horário vem de Capacidade > Configurar > Turnos do setor aberto; as janelas abaixo são o padrão.
// Jornada oficial em vigor desde 16/12/2026 (5x2, seg. a sex.): cada turno tem 8 h 45 min
// de janela, com refeição de 45 min e 15 min de DS e DQ (Diálogo de Segurança e de
// Qualidade) fora do tempo produtivo: 7 h 45 min de produção por turno.
// Horas em decimal desde a meia-noite do dia do turno; o 3º passa da meia-noite (30,5 = 06:30).
// Os turnos se sobrepõem na troca (14:15–14:45, 21:45–23:00 e 06:00–06:30).
export const SHIFT_TIMEZONE = 'America/Sao_Paulo';
export const SHIFT_WINDOWS = Object.freeze({
  '1º Turno': Object.freeze({ start: 6, end: 14.75, breaks: Object.freeze([{ start: 11.5, end: 12.25, label: 'Almoço' }, { start: 14.5, end: 14.75, label: 'DS e DQ' }]) }),
  '2º Turno': Object.freeze({ start: 14.25, end: 23, breaks: Object.freeze([{ start: 14.25, end: 14.5, label: 'DS e DQ' }, { start: 19.5, end: 20.25, label: 'Jantar' }]) }),
  '3º Turno': Object.freeze({ start: 21.75, end: 30.5, breaks: Object.freeze([{ start: 21.75, end: 22, label: 'DS e DQ' }, { start: 24, end: 24.75, label: 'Ceia' }]) }),
});

const hourOf = text => { const [h, m] = String(text || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h + m / 60 : null; };
const breakHours = (breaks, dsdq) => (breaks || []).filter(row => (row?.kind === 'ds_dq') === dsdq).reduce((sum, row) => sum + Math.max(0, Number(row?.minutes) || 0), 0) / 60;
const same = (a, b) => Math.abs(a - b) < 1 / 120;

/**
 * Janelas a partir dos turnos da Capacidade (get_capacity_shift_clock_v1). O cadastro guarda só a duração das
 * pausas: a refeição mantém a distância oficial até a entrada, e o DS/DQ fica no fim do 1º turno e na
 * entrada dos demais. Turno sem cadastro ou desligado vem com `active: false`. Sem nenhum turno ativo, null.
 */
export function windowsFromTemplates(templates) {
  if (!templates?.some(row => row?.active !== false)) return null;
  return Object.fromEntries(Object.entries(SHIFT_WINDOWS).map(([name, official]) => {
    const row = templates.find(item => item?.code === `T${name[0]}`);
    const start = hourOf(row?.starts);
    let end = hourOf(row?.ends);
    if (start === null || end === null) return [name, { ...official, active: false }];
    if (end <= start) end += 24;
    const active = row.active !== false, first = name === '1º Turno';
    const meal = breakHours(row.breaks, false), dsdq = breakHours(row.breaks, true);
    const officialMeal = official.breaks.find(item => item.label !== 'DS e DQ'), officialDsdq = official.breaks.find(item => item.label === 'DS e DQ');
    if (same(start, official.start) && same(end, official.end) && same(meal, officialMeal.end - officialMeal.start) && same(dsdq, officialDsdq.end - officialDsdq.start)) return [name, { ...official, active }];
    const earliest = first ? start : start + dsdq, latest = (first ? end - dsdq : end) - meal;
    const mealStart = Math.max(earliest, Math.min(latest, start + officialMeal.start - official.start));
    const dsdqStart = first ? end - dsdq : start;
    return [name, { start, end, active, breaks: [
      ...(meal > 0 ? [{ start: mealStart, end: mealStart + meal, label: officialMeal.label }] : []),
      ...(dsdq > 0 ? [{ start: dsdqStart, end: dsdqStart + dsdq, label: 'DS e DQ' }] : []),
    ].sort((a, b) => a.start - b.start) }];
  }));
}

// Turnos do setor aberto, vindos da Capacidade (useShiftClockSync). Sem eles, vale a jornada oficial acima.
let configuredWindows = null, configuredKey = 'null';
const listeners = new Set();
export const shiftWindows = () => configuredWindows ?? SHIFT_WINDOWS;
export const isShiftActive = name => shiftWindows()[name]?.active !== false;
export function subscribeShiftWindows(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function setShiftTemplates(templates) {
  const next = windowsFromTemplates(templates), key = JSON.stringify(next);
  if (key === configuredKey) return;
  configuredWindows = next; configuredKey = key;
  listeners.forEach(listener => listener());
}

// Abaixo disso o ritmo ainda não representa o turno: a projeção fica suspensa.
export const MIN_PROJECTION_HOURS = 0.5;

const hourLabel = hours => { const minutes = Math.round(hours * 60); return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`; };

export function localClock(now = new Date(), timeZone = SHIFT_TIMEZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(now)).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  return { hour: parts.hour, minute: parts.minute, hours: parts.hour + parts.minute / 60 };
}

/**
 * Turno do relógio agora. Na troca, quando dois turnos se sobrepõem, vale o que começou por
 * último (quem acabou de entrar). Entre 00h e 06h o 3º turno é o que começou no dia anterior.
 * Turno desligado na Capacidade nunca é o atual: fora do horário vale o que acabou ou começa mais perto.
 */
export function currentShiftName(now = new Date()) {
  const { hours } = localClock(now);
  let current = null, nearest = null;
  for (const [name, window] of Object.entries(shiftWindows())) {
    if (window.active === false) continue;
    for (const offset of [0, -24, 24]) {
      const start = window.start + offset, end = window.end + offset;
      if (hours >= start && hours < end) { if (!current || start > current.start) current = { name, start }; continue; }
      const distance = hours < start ? start - hours : hours - end;
      if (!nearest || distance < nearest.distance) nearest = { name, distance };
    }
  }
  return (current ?? nearest)?.name ?? '1º Turno';
}

/** Trechos produtivos de um turno: a janela sem as pausas (refeição e DS/DQ). */
export function productiveSpans(window) {
  const spans = [];
  let cursor = window.start;
  for (const pause of [...(window.breaks || [])].sort((a, b) => a.start - b.start)) {
    if (pause.start > cursor) spans.push([cursor, Math.min(pause.start, window.end)]);
    cursor = Math.max(cursor, pause.end);
  }
  if (cursor < window.end) spans.push([cursor, window.end]);
  return spans;
}

/**
 * Andamento dos turnos de HOJE (data da Central). `shiftNames` vazio ou
 * "all" usa os turnos informados em `availableShifts` (os que têm meta).
 * Horas decorridas, totais e restantes contam só o tempo produtivo (sem refeição
 * nem DS/DQ), que é a base do ritmo e da projeção. `pause` diz se agora é pausa.
 */
export function shiftClock(selected, { now = new Date(), availableShifts = [] } = {}) {
  const official = shiftWindows();
  const names = selected && selected !== 'all' ? [selected].filter(name => official[name]) : availableShifts.filter(name => official[name] && isShiftActive(name));
  if (!names.length) return null;
  const windows = names.map(name => ({ name, ...official[name] })).sort((a, b) => a.start - b.start);
  const { hours } = localClock(now);
  let elapsed = 0, total = 0, pause = null;
  for (const window of windows) {
    for (const [from, to] of productiveSpans(window)) {
      total += to - from;
      elapsed += Math.min(to - from, Math.max(0, hours - from));
    }
    const current = (window.breaks || []).find(item => hours >= item.start && hours < item.end);
    if (current && !pause) pause = { label: current.label, endLabel: hourLabel(current.end) };
  }
  const start = windows[0].start, end = Math.max(...windows.map(window => window.end));
  return {
    names: windows.map(window => window.name),
    label: windows.length === 1 ? windows[0].name : `${windows.length} turnos com meta`,
    startLabel: hourLabel(start), endLabel: hourLabel(end),
    elapsedHours: elapsed, totalHours: total, remainingHours: Math.max(0, total - elapsed),
    fraction: total ? elapsed / total : 0,
    // Começou quando a janela abre (mesmo no DS/DQ de entrada); termina quando acaba o tempo produtivo.
    started: hours >= start, ended: elapsed >= total, pause,
    projectable: elapsed >= MIN_PROJECTION_HOURS && elapsed < total,
  };
}

/** Entrada e saída oficiais do turno em "HH:MM" (cadastro de operadores, coleta e Capacidade). */
export function officialShiftTimes(name) {
  const window = shiftWindows()[name];
  return window ? { start: hourLabel(window.start), end: hourLabel(window.end) } : null;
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
