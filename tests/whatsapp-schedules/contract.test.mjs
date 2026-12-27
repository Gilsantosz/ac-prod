import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWhatsAppSchedule, nextWhatsAppRun, scheduledReportDate, gatewayRunState } from '../../supabase/functions/_shared/whatsappScheduleContract.mjs';

const base = { name: 'Produção', recipient: { kind: 'contact', id: '22222222-2222-4222-8222-222222222222' }, cells: ['Corte'], shifts: ['1º Turno'], reportType: 'daily_production', frequency: 'daily', timeLocal: '08:00', dateMode: 'previous_day', enabled: true };
test('daily goals are an explicit boolean default and stay outside other report types', () => {
 assert.equal(normalizeWhatsAppSchedule(base).includeGoals, false);
 assert.equal(normalizeWhatsAppSchedule({ ...base, includeGoals: true }).includeGoals, true);
 assert.equal(normalizeWhatsAppSchedule({ ...base, includeGoals: false }).includeGoals, false);
 for (const includeGoals of ['true', 'false', 1, 0, null, [], {}]) assert.throws(() => normalizeWhatsAppSchedule({ ...base, includeGoals }), /REPORT_CONFIGURATION_INVALID/);
 for (const reportType of ['production_goals', 'production_alerts', 'lot_progress']) {
  assert.equal(Object.hasOwn(normalizeWhatsAppSchedule({ ...base, reportType, includeGoals: true }), 'includeGoals'), false);
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, reportType, includeGoals: 'false' }), /REPORT_CONFIGURATION_INVALID/);
 }
});
test('daily schedule uses São Paulo wall time and a fixed occurrence date across late retries', () => {
 const schedule = normalizeWhatsAppSchedule(base);
 assert.equal(nextWhatsAppRun(schedule, new Date('2026-11-16T10:59:00Z')), '2026-11-16T11:00:00.000Z');
 assert.equal(nextWhatsAppRun(schedule, new Date('2026-11-16T11:00:00Z')), '2026-11-17T11:00:00.000Z');
 assert.equal(scheduledReportDate(schedule, '2026-11-16T02:00:00Z'), '2026-11-14');
 assert.equal(scheduledReportDate({ ...schedule, dateMode: 'current_day' }, '2026-11-16T02:00:00Z'), '2026-11-15');
});
test('once must be future; recurring weekly requires explicit weekdays including Sunday', () => {
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, frequency: 'once', runDate: '2026-11-16' }, new Date('2026-11-16T12:00Z')), /REPORT_SCHEDULE_PAST/);
 const once = normalizeWhatsAppSchedule({ ...base, frequency: 'once', runDate: '2026-11-16' }, new Date('2026-11-16T10:00Z'));
 assert.equal(nextWhatsAppRun(once, new Date('2026-11-16T12:00Z')), null);
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, frequency: 'weekly' }), /REPORT_CONFIGURATION_INVALID/);
 const weekly = normalizeWhatsAppSchedule({ ...base, frequency: 'weekly', daysOfWeek: [0] });
 assert.equal(nextWhatsAppRun(weekly, new Date('2026-11-16T12:00Z')), '2026-11-22T11:00:00.000Z');
});
test('types, shifts, timezone, invalid dates and invalid clocks are denied', () => {
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, reportType: 'all_private_data' }), /REPORT_TYPE_INVALID/);
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, shifts: ['Qualquer'] }), /REPORT_CONFIGURATION_INVALID/);
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, timezone: 'UTC' }), /REPORT_CONFIGURATION_INVALID/);
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, timeLocal: '24:10' }), /REPORT_TIME_INVALID/);
 assert.throws(() => normalizeWhatsAppSchedule({ ...base, frequency: 'once', runDate: '2026-02-30' }), /REPORT_DATE_INVALID/);
 assert.equal(normalizeWhatsAppSchedule({ ...base, reportType: 'production_goals' }).reportType, 'production_goals');
 for (const reportType of ['production_alerts', 'lot_progress']) assert.equal(normalizeWhatsAppSchedule({ ...base, reportType }).reportType, reportType);
});
test('queued acceptance is not delivery and unknown is preserved', () => {
 assert.deepEqual(gatewayRunState({ success: true, state: 'queued' }), { status: 'queued', error: null });
 assert.deepEqual(gatewayRunState({ success: true, state: 'unknown' }), { status: 'unknown', error: null });
 assert.throws(() => gatewayRunState({ success: true, state: 'accepted' }), /REPORT_GATEWAY_UNAVAILABLE/);
});
