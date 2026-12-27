import { gatewayRunState, safeWhatsAppError, scheduledReportDate } from './whatsappScheduleContract.mjs';

const terminal = new Set(['sent', 'unknown', 'expired', 'blocked', 'skipped', 'cancelled']);
const transient = new Set(['REPORT_GATEWAY_UNAVAILABLE', 'REPORT_QUERY_INCOMPLETE', 'REPORT_MANUAL_SOURCE_UNAVAILABLE', 'REPORT_MANUAL_SOURCE_CHANGED', 'REPORT_SCHEDULE_UNAVAILABLE']);

// Dependencies are injected so uncertain HTTP acceptance, stale leases and
// recipient revocation can be tested without a real database or WhatsApp send.
export async function processWhatsAppOccurrence(parent, { rpc, render, gateway, now = Date.now, deadline = Infinity }) {
  let error;
  try {
    const bundle = await rpc('children', parent.id);
    for (const original of bundle.children) {
      if (now() >= deadline) break;
      if (terminal.has(original.status)) continue;
      let run = original;
      try {
        const expired = Date.parse(run.expires_at) <= now();
        // A snapshot is rendered only once. A retry checks transport state before
        // enqueueing the same ID/payload; accepted deliveries are never rebuilt.
        if (!run.draft) {
          if (expired) { await rpc('result', run.id, { status: 'expired', error: 'REPORT_SCHEDULE_EXPIRED' }); continue; }
          const date = scheduledReportDate(run.config, run.scheduled_for);
          const message = await render(run, bundle.context, date);
          if (!message.hasProduction) {
            const empty = ['production_alerts', 'system_alerts'].includes(run.config.reportType) ? 'REPORT_NO_ALERTS' : run.config.reportType === 'lot_progress' ? 'REPORT_NO_LOT_PROGRESS'
              : run.config.reportType === 'item_tracking' ? 'REPORT_TRACKING_EMPTY' : 'REPORT_NO_PRODUCTION';
            await rpc('result', run.id, { status: 'skipped', error: empty });
            continue;
          }
          if (run.config.reportType === 'daily_production' && message.includeGoals !== (run.config.includeGoals === true)) throw new Error('REPORT_SNAPSHOT_INVALID');
          const draft = { id: run.id, actor: run.actor_id, sector: run.sector_id, name: run.target.name, phone: run.target.phone,
            text: message.text, selection: { date, cells: run.target.cells, shifts: run.config.shifts,
              [run.target.kind === 'contact' ? 'contactId' : 'profileId']: run.target.id, reportType: run.config.reportType,
              ...(run.config.reportType === 'daily_production' ? { includeGoals: run.config.includeGoals === true } : {}) },
            ...(message.previewSummary ? { previewSummary: message.previewSummary } : {}) };
          run = await rpc('freeze', run.id, { draft });
          // Tracking without a stage change is skipped by the database at freeze.
          if (run.status === 'skipped') continue;
        }
        let status = await gateway({ action: 'status', runId: run.id, actor: run.actor_id, sector: run.sector_id });
        if (status?.error === 'REPORT_NOT_FOUND') {
          if (expired) { await rpc('result', run.id, { status: 'expired', error: 'REPORT_SCHEDULE_EXPIRED' }); continue; }
          // Revalidate immediately before acceptance as well as the gateway's
          // own callback immediately before transport. No user JWT is retained.
          await rpc('authorize', run.id);
          status = await gateway({ action: 'enqueue', runId: run.id, ...run.draft,
            scheduleId: run.schedule_id, scheduledFor: run.scheduled_for, snapshotHash: run.snapshot_hash });
        }
        await rpc('result', run.id, gatewayRunState(status));
      } catch (failure) {
        error = safeWhatsAppError(failure);
        // After HTTP uncertainty the durable gateway decides whether it sent.
        // Leave the frozen run pending for a status lookup, not a new delivery.
        if (run.draft && Date.parse(run.expires_at) <= now() && transient.has(error)) await rpc('result', run.id, { status: 'unknown', error: 'REPORT_GATEWAY_STATUS_UNKNOWN' });
        else if (!transient.has(error)) await rpc('result', run.id, { status: 'blocked', error });
      }
    }
  } catch (failure) { error = safeWhatsAppError(failure); }
  await rpc('release', parent.id, error ? { error } : {});
  return { id: parent.id, ...(error ? { error } : {}) };
}
