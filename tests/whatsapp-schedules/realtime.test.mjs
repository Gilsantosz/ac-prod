import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWhatsAppSchedule, nextWhatsAppRun } from '../../supabase/functions/_shared/whatsappScheduleContract.mjs';
import { formatSystemAlertsMessage, formatItemTrackingMessage, fetchRealtimeMessage } from '../../supabase/functions/_shared/productionReports/realtimeMessages.mjs';
import { processWhatsAppOccurrence } from '../../supabase/functions/_shared/whatsappScheduleRunner.mjs';

const base = { name: 'Alertas', recipient: { kind: 'contact', id: '22222222-2222-4222-8222-222222222222' }, cells: ['Corte'], shifts: ['1º Turno', '2º Turno', '3º Turno'],
  reportType: 'system_alerts', frequency: 'every_15_minutes', timeLocal: '00:00', dateMode: 'current_day', enabled: true,
  alertSeverities: ['high', 'critical', 'high'], alertTypes: ['pending_replacement'] };

test('real-time schedules use 15-minute windows and validated selections', () => {
  const alerts = normalizeWhatsAppSchedule(base);
  assert.deepEqual(alerts.alertSeverities, ['critical', 'high']);
  assert.equal(nextWhatsAppRun(alerts, new Date('2026-11-17T10:07:00Z')), '2026-11-17T10:15:00.000Z');
  assert.equal(nextWhatsAppRun(alerts, new Date('2026-11-17T10:15:00Z')), '2026-11-17T10:30:00.000Z');
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, frequency: 'daily' }), /REPORT_CONFIGURATION_INVALID/);
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, reportType: 'daily_production' }), /REPORT_CONFIGURATION_INVALID/);
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, alertSeverities: ['panic'] }), /REPORT_ALERTS_SELECTION_INVALID/);
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, alertTypes: [] }), /REPORT_ALERTS_SELECTION_INVALID/);
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, reportType: 'production_alerts', frequency: 'daily', timeLocal: '08:00' }), /REPORT_CONFIGURATION_INVALID/);
  const tracking = normalizeWhatsAppSchedule({ ...base, reportType: 'item_tracking', alertSeverities: undefined, alertTypes: undefined,
    tracking: { kind: 'order', batchId: '44444444-4444-4444-8444-444444444444', orderNumber: '780001', label: 'Pedido 780001', extra: 'x' } });
  assert.deepEqual(tracking.tracking, { kind: 'order', batchId: '44444444-4444-4444-8444-444444444444', orderNumber: '780001', label: 'Pedido 780001' });
  assert.throws(() => normalizeWhatsAppSchedule({ ...base, reportType: 'item_tracking', alertSeverities: undefined, alertTypes: undefined, tracking: { kind: 'piece', label: 'x' } }), /REPORT_TRACKING_INVALID/);
});

const alertsSource = { kind: 'system_alerts', sectorName: 'Marcenaria', from: '2026-11-17T13:00:00Z', to: '2026-11-17T13:15:00Z', total: 3, alerts: [
  { severity: 'critical', type: 'late_lot', ruleName: 'Lote com entrega vencida', cell: 'Corte', message: 'Lote 14001 *vencido*', createdAt: '2026-11-17T13:03:00Z', occurrences: 1 },
  { severity: 'high', type: 'pending_replacement', ruleName: null, cell: 'Bordo', message: 'Reposição da peça P3', createdAt: '2026-11-17T13:10:00Z', occurrences: 3 }] };

test('alerts message: severity emoji, Brasília time, sanitized text and overflow note', () => {
  const { text, hasProduction } = formatSystemAlertsMessage(alertsSource);
  assert.equal(hasProduction, true);
  assert.match(text, /^🚨 \*ALERTAS DO SISTEMA\* \| LeoFlow · Marcenaria\n🕒 10:00–10:15 · 17\/11\/2026\n3 alertas novos/);
  assert.match(text, /🔴 \*Crítico · Lote com entrega vencida\*\nCélula: Corte · 10:03\nLote 14001 vencido/);
  assert.match(text, /🟠 \*Alto · Reposição solicitada\*\nCélula: Bordo · 10:10 · 3 ocorrências/);
  assert.match(text, /Mais 1 alerta nesta janela/);
  assert.equal(formatSystemAlertsMessage({ ...alertsSource, total: 0, alerts: [] }).hasProduction, false);
  assert.throws(() => formatSystemAlertsMessage({ ...alertsSource, alerts: [{ ...alertsSource.alerts[0], severity: 'panic' }] }), /REPORT_QUERY_INCOMPLETE/);
});

const trackingSource = { kind: 'item_tracking', sectorName: 'Marcenaria', planned: 6, completed: 2,
  item: { kind: 'order', orderNumber: '780001', lotCode: '14001' },
  stages: [{ code: 'cut', name: 'Corte', required: 6, completed: 6 }, { code: 'edge', name: 'Bordo', required: 6, completed: 4 }, { code: 'drill', name: 'Furação', required: 6, completed: 0 }] };

test('tracking message uses the validated COMETA bar per stage and is stable for the same state', () => {
  const first = formatItemTrackingMessage(trackingSource), again = formatItemTrackingMessage(structuredClone(trackingSource));
  assert.equal(first.text, again.text);
  assert.match(first.text, /📦 Pedido 780001 · Lote 14001\nAtendimento geral 🟥🟥⬜⬜⬜⬜ 33%\n2 de 6 peças concluídas/);
  assert.match(first.text, /✅ Corte 🟥🟥🟨🟨🟩🟩 100% · 6\/6\n▶️ Bordo 🟥🟥🟨🟨⬜⬜ 67% · 4\/6\n⏳ Furação ⬜⬜⬜⬜⬜⬜ 0% · 0\/6/);
  assert.doesNotMatch(first.text, /\d{2}:\d{2}/);
  const piece = formatItemTrackingMessage({ ...trackingSource, planned: 1, completed: 0,
    item: { kind: 'piece', pieceCode: 'P3', pieceName: 'Lateral', orderNumber: '780001', lotCode: '14001', currentStage: 'Bordo' },
    stages: [{ code: 'cut', name: 'Corte', required: 1, completed: 1 }, { code: 'edge', name: 'Bordo', required: 1, completed: 0 }] });
  assert.match(piece.text, /🧩 Peça P3 · Lateral\nPedido 780001 · Lote 14001\n📌 Etapa atual: Bordo/);
  assert.throws(() => formatItemTrackingMessage({ ...trackingSource, stages: [{ code: 'cut', required: 1, completed: 2 }] }), /REPORT_QUERY_INCOMPLETE/);
  assert.equal(formatItemTrackingMessage({ ...trackingSource, planned: 0, completed: 0, stages: [] }).hasProduction, false);
});

test('source errors keep only safe codes', async () => {
  await assert.rejects(fetchRealtimeMessage({ rpc: async () => ({ error: { message: 'REPORT_LOT_FULL_SCOPE_REQUIRED' } }) }, 'run'), /REPORT_LOT_FULL_SCOPE_REQUIRED/);
  await assert.rejects(fetchRealtimeMessage({ rpc: async () => ({ error: { message: 'relation x does not exist' } }) }, 'run'), /REPORT_QUERY_INCOMPLETE/);
  assert.match((await fetchRealtimeMessage({ rpc: async (name, args) => ({ data: name === 'whatsapp_realtime_source_v1' && args.p_run === 'run' ? alertsSource : null }) }, 'run')).text, /ALERTAS DO SISTEMA/);
});

test('runner skips transport when the database reports an unchanged tracking state', async () => {
  const child = { id: 'child', parent_id: 'parent', actor_id: 'actor', sector_id: 'sector', schedule_id: 'schedule', scheduled_for: '2026-11-17T13:15:00Z', expires_at: '2999-01-01T00:00:00Z',
    config: { reportType: 'item_tracking', shifts: ['1º Turno'], dateMode: 'current_day' }, target: { kind: 'contact', id: 'contact', name: 'Equipe', phone: '+5511999999999', cells: ['Corte'] }, status: 'preparing' };
  const calls = [];
  const rpc = async (action, id, payload) => {
    calls.push(action);
    if (action === 'children') return { context: { id: 'sector' }, children: [structuredClone(child)] };
    if (action === 'freeze') return { ...child, draft: payload.draft, status: 'skipped', error: 'REPORT_NO_CHANGES' };
    return {};
  };
  let transport = 0;
  await processWhatsAppOccurrence({ id: 'parent' }, { rpc, render: async () => formatItemTrackingMessage(trackingSource), gateway: async () => { transport++; return {}; } });
  assert.equal(transport, 0);
  assert.deepEqual(calls, ['children', 'freeze', 'release']);
  const empty = [];
  await processWhatsAppOccurrence({ id: 'parent' }, { rpc: async (action, id, payload) => { empty.push([action, payload?.error]); return action === 'children' ? { context: { id: 'sector' }, children: [{ ...child, config: { ...child.config, reportType: 'system_alerts' } }] } : {}; },
    render: async () => formatSystemAlertsMessage({ ...alertsSource, total: 0, alerts: [] }), gateway: async () => { transport++; return {}; } });
  assert.deepEqual(empty[1], ['result', 'REPORT_NO_ALERTS']);
  assert.equal(transport, 0);
});
