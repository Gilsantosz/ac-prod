import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/connection', () => ({ openConnection: async () => { throw new Error('No real WhatsApp network'); } }));
const actor = '11111111-1111-4111-8111-111111111111';
const sector = '22222222-2222-4222-8222-222222222222';
const contactId = '33333333-3333-4333-8333-333333333333';
let backendType: string | null;
let backendText: string;
let requests: any[];
beforeEach(() => {
  backendType = null; backendText = 'Synthetic current authorized content'; requests = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith('/auth/v1/user')) return Response.json({ id: actor });
    if (!request.url.endsWith('/functions/v1/telegram-reports')) throw new Error('Unexpected network');
    const body = JSON.parse(String(init?.body)); requests.push(body);
    if (body.action === 'state') return Response.json({ success: true, sector: { id: sector }, contacts: [{ id: contactId, name: 'Synthetic', report_phone: '+5511999988888', report_delivery_enabled: true }], recipients: [] });
    return Response.json({ success: true, reportType: backendType ?? body.reportType, text: backendText, hasProduction: true });
  });
});
afterEach(() => vi.restoreAllMocks());
async function prepare(reportType: string, requestId = crypto.randomUUID()) {
  const response = await exports.default.fetch('https://worker/reports/prepare', { method: 'POST', headers: { Origin: 'https://leoflow.net', Authorization: 'Bearer user-jwt', apikey: 'public-key', 'x-client-info': `acprod-workspace/1/${sector}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, reportType, contactId, cells: ['Corte'], shifts: ['1º Turno'], date: '2026-11-16' }) });
  return { response, body: await response.json() as any, requestId };
}
describe.each(['production_alerts', 'lot_progress'])('%s authoritative report type', reportType => {
  it('accepts a plain preview without a goals summary and preserves its exact type', async () => {
    const { response, body, requestId } = await prepare(reportType);
    expect(response.status).toBe(200); expect(body.reportType).toBe(reportType); expect(body).not.toHaveProperty('previewSummary');
    expect(requests.find(request => request.action === 'preview_message').reportType).toBe(reportType);
    const record = await env.WHATSAPP.getByName('leoflow-self-test-v1').readReport(requestId, actor, sector);
    expect(record?.draft.selection.reportType).toBe(reportType);
  });
  it('refuses a backend that silently substitutes a different report type', async () => {
    backendType = 'daily_production';
    const { response, body } = await prepare(reportType);
    expect(response.status).toBe(409); expect(body.error).toBe('REPORT_TYPE_UNAVAILABLE');
  });
  it('preserves the complete bounded text and rejects content beyond the type limit', async () => {
    const limit = reportType === 'lot_progress' ? 30_000 : 12_000;
    backendText = 'x'.repeat(limit);
    const accepted = await prepare(reportType);
    expect(accepted.response.status).toBe(200);
    expect(accepted.body.text).toBe(backendText);
    backendText += 'x';
    const rejected = await prepare(reportType);
    expect(rejected.body.error).toBe('REPORT_TEXT_TOO_LARGE');
  });
  it('accepts the same plain type through the internal scheduled endpoint', async () => {
    const id = crypto.randomUUID();
    const response = await exports.default.fetch('https://worker/internal/scheduled-report', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-whatsapp-secret': 'local-scheduler-only-32-characters-long-secret' }, body: JSON.stringify({ action: 'enqueue', runId: id, actor, sector, name: 'Synthetic', phone: '+5511999988888', text: 'Authorized current content', scheduleId: crypto.randomUUID(), scheduledFor: '2026-11-16T12:00:00Z', snapshotHash: 'b'.repeat(64), selection: { date: '2026-11-16', cells: ['Corte'], shifts: ['1º Turno'], contactId, reportType } }) });
    expect(response.status).toBe(202); expect(await response.json()).toEqual({ success: true, id, state: 'queued' });
  });
  it('enforces the same complete-text bound for scheduled messages', async () => {
    const limit = reportType === 'lot_progress' ? 30_000 : 12_000;
    for (const length of [limit, limit + 1]) {
      const id = crypto.randomUUID();
      const response = await exports.default.fetch('https://worker/internal/scheduled-report', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-whatsapp-secret': 'local-scheduler-only-32-characters-long-secret' }, body: JSON.stringify({ action: 'enqueue', runId: id, actor, sector, name: 'Synthetic', phone: '+5511999988888', text: 'x'.repeat(length), scheduleId: crypto.randomUUID(), scheduledFor: '2026-11-16T12:00:00Z', snapshotHash: 'b'.repeat(64), selection: { date: '2026-11-16', cells: ['Corte'], shifts: ['1º Turno'], contactId, reportType } }) });
      expect(response.status).toBe(length === limit ? 202 : 400);
      if (length === limit) {
        const record = await env.WHATSAPP.getByName('leoflow-self-test-v1').readReport(id, actor, sector);
        expect(record?.draft.text).toHaveLength(limit);
      } else expect((await response.json() as any).error).toBe('REPORT_CONFIGURATION_INVALID');
    }
  });
});
