import { addDays, localDate, localInstant, nextReportRun, REPORT_SHIFTS } from './reportTime.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid = (code = 'REPORT_CONFIGURATION_INVALID') => { throw new Error(code); };
const strings = (value, max) => {
  if (!Array.isArray(value) || value.length > max || value.some(item => typeof item !== 'string' || !item.trim() || item.length > 160)) invalid();
  return [...new Set(value)].sort();
};

export const REALTIME_TYPES = ['system_alerts', 'item_tracking'];
export const WHATSAPP_SCHEDULE_TYPES = ['daily_production', 'production_goals', 'production_alerts', 'lot_progress', ...REALTIME_TYPES];
const ALERT_SEVERITY_VALUES = ['critical', 'high', 'warning'];

// Alert choices and the tracked item belong to the frozen configuration; the
// database revalidates them and checks that the item exists in the sector.
function realtimeSelection(input) {
  if (input.reportType === 'system_alerts') {
    const severities = strings(input.alertSeverities, 3), types = strings(input.alertTypes, 20);
    if (!severities.length || severities.some(value => !ALERT_SEVERITY_VALUES.includes(value))
      || !types.length || types.some(value => !/^[a-z][a-z_]{2,40}$/.test(value))) invalid('REPORT_ALERTS_SELECTION_INVALID');
    return { alertSeverities: severities, alertTypes: types };
  }
  if (input.alertSeverities !== undefined || input.alertTypes !== undefined) invalid();
  if (input.reportType === 'item_tracking') {
    const t = input.tracking;
    if (!t || typeof t !== 'object' || !['batch', 'order', 'piece'].includes(t.kind) || typeof t.label !== 'string' || !t.label.trim() || t.label.length > 160) invalid('REPORT_TRACKING_INVALID');
    if (t.kind === 'piece') {
      if (!uuid.test(t.pieceId || '')) invalid('REPORT_TRACKING_INVALID');
      return { tracking: { kind: 'piece', pieceId: t.pieceId.toLowerCase(), label: t.label.trim() } };
    }
    if (!uuid.test(t.batchId || '')) invalid('REPORT_TRACKING_INVALID');
    if (t.kind === 'batch') return { tracking: { kind: 'batch', batchId: t.batchId.toLowerCase(), label: t.label.trim() } };
    if (typeof t.orderNumber !== 'string' || !t.orderNumber.trim() || t.orderNumber.length > 80) invalid('REPORT_TRACKING_INVALID');
    return { tracking: { kind: 'order', batchId: t.batchId.toLowerCase(), orderNumber: t.orderNumber, label: t.label.trim() } };
  }
  if (input.tracking !== undefined) invalid();
  return {};
}

export function normalizeWhatsAppSchedule(input, now = new Date()) {
  if (!input || typeof input !== 'object' || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120) invalid();
  if (!WHATSAPP_SCHEDULE_TYPES.includes(input.reportType)) invalid('REPORT_TYPE_INVALID');
  const realtime = REALTIME_TYPES.includes(input.reportType);
  if (realtime !== (input.frequency === 'every_15_minutes')) invalid();
  if (input.includeGoals !== undefined && typeof input.includeGoals !== 'boolean') invalid();
  if (!['contact', 'profile', 'group'].includes(input.recipient?.kind) || !uuid.test(input.recipient?.id || '')) invalid('REPORT_RECIPIENT_DENIED');
  if (!['once', 'daily', 'weekly', 'every_15_minutes'].includes(input.frequency) || !['current_day', 'previous_day'].includes(input.dateMode)) invalid();
  if (realtime && (input.dateMode !== 'current_day' || input.timeLocal !== '00:00')) invalid();
  if (input.timezone !== undefined && input.timezone !== 'America/Sao_Paulo') invalid();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.timeLocal || '')) invalid('REPORT_TIME_INVALID');
  if (typeof input.enabled !== 'boolean') invalid();
  const cells = strings(input.cells, 100), shifts = strings(input.shifts, 3);
  if (!shifts.length || shifts.some(shift => !REPORT_SHIFTS.includes(shift))) invalid();
  const schedule = { name: input.name.trim(), recipient: { kind: input.recipient.kind, id: input.recipient.id.toLowerCase() }, cells, shifts,
    reportType: input.reportType, ...(input.reportType === 'daily_production' ? { includeGoals: input.includeGoals === true } : {}),
    frequency: input.frequency, timeLocal: input.timeLocal, timezone: 'America/Sao_Paulo', dateMode: input.dateMode, enabled: input.enabled,
    ...realtimeSelection(input) };
  if (input.id !== undefined) {
    if (!uuid.test(input.id) || !Number.isSafeInteger(input.version) || input.version < 1) invalid();
    Object.assign(schedule, { id: input.id, version: input.version });
  }
  if (input.frequency === 'once') {
    addDays(input.runDate, 0);
    Object.assign(schedule, { runDate: input.runDate });
    if (input.enabled && +localInstant(input.runDate, input.timeLocal) <= +now) invalid('REPORT_SCHEDULE_PAST');
  }
  if (input.frequency === 'weekly') {
    if (!Array.isArray(input.daysOfWeek) || !input.daysOfWeek.length || input.daysOfWeek.length > 7 || input.daysOfWeek.some(day => !Number.isInteger(day) || day < 0 || day > 6)) invalid();
    Object.assign(schedule, { daysOfWeek: [...new Set(input.daysOfWeek)].sort() });
  }
  return schedule;
}

export function nextWhatsAppRun(schedule, after = new Date()) {
  if (!schedule.enabled) return null;
  if (schedule.frequency === 'every_15_minutes') {
    const step = 15 * 60_000;
    return new Date(Math.floor(+after / step) * step + step).toISOString();
  }
  if (schedule.frequency === 'once') {
    const next = localInstant(schedule.runDate, schedule.timeLocal);
    return +next > +after ? next.toISOString() : null;
  }
  return nextReportRun(schedule.frequency, schedule.timeLocal, { after, daysOfWeek: schedule.daysOfWeek }).toISOString();
}

export function scheduledReportDate(schedule, scheduledFor) {
  return addDays(localDate(scheduledFor), schedule.dateMode === 'previous_day' ? -1 : 0);
}

export function safeWhatsAppError(error) {
  const code = typeof error === 'string' ? error : error?.message;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,80}$/.test(code) ? code : 'REPORT_SCHEDULE_UNAVAILABLE';
}

export function gatewayRunState(response) {
  const state = response?.state;
  if (response?.success !== true || !['queued', 'sending', 'sent', 'unknown', 'expired', 'blocked', 'cancelled'].includes(state)) invalid('REPORT_GATEWAY_UNAVAILABLE');
  return { status: state, error: response.error ? safeWhatsAppError(response.error) : null };
}
