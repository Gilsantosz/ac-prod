import { env, exports } from 'cloudflare:workers';
import { evictDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authorizeScheduledReport } from '../src/scheduled-reports';
import type { ReportDraft } from '../src/report-outbox';

vi.mock('../src/connection', () => ({ openConnection: async () => { throw new Error('No real WhatsApp network'); } }));
const actor = '11111111-1111-4111-8111-111111111111';
const sector = '22222222-2222-4222-8222-222222222222';
const contactId = '33333333-3333-4333-8333-333333333333';
const secret = 'local-scheduler-only-32-characters-long-secret';
let calls: any[], backendGoals: boolean | undefined;
beforeEach(() => {
  calls = []; backendGoals = undefined;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith('/auth/v1/user')) return Response.json({ id: actor });
    if (!request.url.endsWith('/functions/v1/telegram-reports')) throw new Error('Unexpected network');
    const body = JSON.parse(String(init?.body)); calls.push(body);
    if (body.action === 'state') return Response.json({ success: true, sector: { id: sector }, contacts: [{ id: contactId, name: 'Synthetic', report_phone: '+5511999988888', report_delivery_enabled: true }], recipients: [] });
    return Response.json({ success: true, reportType: body.reportType || 'daily_production', includeGoals: backendGoals ?? body.includeGoals,
      text: 'Synthetic identical content to prove the option itself is frozen', hasProduction: true });
  });
});
afterEach(async () => { const stub = env.WHATSAPP.getByName('leoflow-self-test-v1'); await stub.pause(); await evictDurableObject(stub); vi.restoreAllMocks(); });
const manual = (action: string, body: any) => exports.default.fetch(`https://worker/reports/${action}`, { method: 'POST', headers: { Origin: 'https://leoflow.net', Authorization: 'Bearer user-jwt', apikey: 'public-key', 'x-client-info': `acprod-workspace/1/${sector}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const selection = () => ({ requestId: crypto.randomUUID(), reportType: 'daily_production', contactId, cells: ['Corte'], shifts: ['1º Turno'], date: '2026-11-16' });
const internal = (body: any) => exports.default.fetch('https://worker/internal/scheduled-report', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-whatsapp-secret': secret }, body: JSON.stringify(body) });

it('defaults daily goals to false and freezes true/false even when rendered text is unchanged', async () => {
  const selected = selection();
  expect((await manual('prepare', selected)).status).toBe(200);
  expect((await manual('prepare', { ...selected, includeGoals: false })).status).toBe(200);
  const changed = await manual('prepare', { ...selected, includeGoals: true });
  expect(changed.status).toBe(409); expect(await changed.json()).toMatchObject({ error: 'IDEMPOTENCY_CONFLICT' });
  const withGoals = { ...selection(), includeGoals: true };
  expect((await manual('prepare', withGoals)).status).toBe(200);
  const record = await env.WHATSAPP.getByName('leoflow-self-test-v1').readReport(withGoals.requestId, actor, sector);
  expect(record?.draft.selection.includeGoals).toBe(true);
  expect(calls.filter(call => call.action === 'preview_message').map(call => call.includeGoals)).toEqual([false, false, true, true]);
});

it('rejects nonboolean flags and does not attach the daily option to other types', async () => {
  for (const includeGoals of ['false', 0, null, {}, []]) expect((await manual('prepare', { ...selection(), includeGoals })).status).toBe(422);
  const selected = { ...selection(), reportType: 'production_alerts', includeGoals: true };
  expect((await manual('prepare', selected)).status).toBe(200);
  expect(calls.find(call => call.action === 'preview_message')).not.toHaveProperty('includeGoals');
});

it('requires backend confirmation and revalidates the frozen option before send', async () => {
  const selected = { ...selection(), includeGoals: true };
  backendGoals = false;
  expect(await (await manual('prepare', selected)).json()).toMatchObject({ error: 'REPORT_TYPE_UNAVAILABLE' });
  backendGoals = true;
  expect((await manual('prepare', selected)).status).toBe(200);
  backendGoals = false;
  expect(await (await manual('send', { id: selected.requestId, confirmed: true, includeGoals: false })).json()).toMatchObject({ error: 'REPORT_TYPE_UNAVAILABLE' });
  expect(calls.filter(call => call.action === 'preview_message').at(-1).includeGoals).toBe(true);
  expect((await env.WHATSAPP.getByName('leoflow-self-test-v1').readReport(selected.requestId, actor, sector))?.state).toBe('preview');
});

it('preserves the scheduled option and rejects a different choice for the same run', async () => {
  const selected = selection(), runId = crypto.randomUUID();
  const payload = { action: 'enqueue', runId, actor, sector, name: 'Synthetic', phone: '+5511999988888', text: 'Synthetic report', scheduleId: crypto.randomUUID(), scheduledFor: '2026-11-16T12:00:00Z', snapshotHash: 'b'.repeat(64), selection: { ...selected, includeGoals: true } };
  expect((await internal(payload)).status).toBe(202);
  expect((await internal(payload)).status).toBe(202);
  expect((await internal({ ...payload, selection: { ...selected, includeGoals: false } })).status).toBe(409);
  expect((await internal({ ...payload, runId: crypto.randomUUID(), selection: { ...selected, includeGoals: 'true' } })).status).toBe(400);
  const record = await env.WHATSAPP.getByName('leoflow-self-test-v1').readReport(runId, actor, sector);
  expect(record?.draft.selection.includeGoals).toBe(true);
});

it('allows the legacy false default in authorization but blocks changing it to true', async () => {
  const id = crypto.randomUUID();
  const value: ReportDraft = { id, actor, sector, name: 'Synthetic', phone: '+5511999988888', text: 'Synthetic report', selection: { date: '2026-11-16', contactId, cells: ['Corte'], shifts: ['1º Turno'], reportType: 'daily_production', includeGoals: false }, scheduled: { runId: id, scheduleId: crypto.randomUUID(), scheduledFor: '2026-11-16T12:00:00Z', snapshotHash: 'c'.repeat(64) } };
  const { scheduled, ...frozen } = value;
  const { includeGoals: _legacyDefault, ...legacySelection } = frozen.selection;
  const authorization = { success: true, authorized: true, runId: id, snapshotHash: scheduled!.snapshotHash };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...authorization, draft: { ...frozen, selection: legacySelection } }));
  expect(await authorizeScheduledReport(value, secret)).toEqual({ authorized: true });
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...authorization, draft: { ...frozen, selection: { ...legacySelection, includeGoals: true } } }));
  expect(await authorizeScheduledReport(value, secret)).toEqual({ authorized: false, error: 'REPORT_SNAPSHOT_CHANGED', retryable: false });
});
