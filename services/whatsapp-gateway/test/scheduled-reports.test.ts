import { env, exports } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportOutbox, type ReportDraft } from '../src/report-outbox';
import { authorizeScheduledReport, handleScheduledReports } from '../src/scheduled-reports';

const fake = vi.hoisted(() => ({ sockets: [] as any[], send: vi.fn(), lookup: vi.fn() }));
vi.mock('../src/connection', () => ({ async openConnection() {
  let handler: (value: any) => void = () => {};
  const socket = { user: { id: '5511999990000:1@s.whatsapp.net' }, isConnected: true,
    ev: { on(_name: string, listener: any) { handler = listener; } }, sendMessage: fake.send, onWhatsApp: fake.lookup,
    end: vi.fn(async () => {}), logout: vi.fn(async () => {}), update(value: any) { handler(value); } };
  fake.sockets.push(socket); return socket;
} }));
const secret = 'local-scheduler-only-32-characters-long-secret';
const objects: ReturnType<typeof env.WHATSAPP.getByName>[] = [];
const drafts = new Map<string, ReportDraft>();
let callback: (draft: ReportDraft) => Response | Promise<Response>;
const object = () => { const stub = env.WHATSAPP.getByName(crypto.randomUUID()); objects.push(stub); return stub; };
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const draft = (): ReportDraft => {
  const id = crypto.randomUUID();
  const value: ReportDraft = { id, actor: crypto.randomUUID(), sector: crypto.randomUUID(), name: 'Synthetic recipient', phone: '+5511999988888', text: 'Scheduled synthetic report',
    selection: { date: '2026-11-16', cells: ['Corte'], shifts: ['1º Turno'], contactId: crypto.randomUUID(), reportType: 'daily_production' },
    scheduled: { runId: id, scheduleId: crypto.randomUUID(), scheduledFor: '2026-11-16T12:00:00.000Z', snapshotHash: 'a'.repeat(64) } };
  drafts.set(id, value); return value;
};
const authorized = (value: ReportDraft) => { const { scheduled, ...frozen } = value; return { success: true, authorized: true, runId: value.id, draft: frozen, snapshotHash: scheduled!.snapshotHash }; };
const connect = async (stub: any) => {
  await stub.startPairing();
  await runInDurableObject(stub, async () => { fake.sockets.at(-1).update({ connection: 'open' }); await tick(); });
};
const status = (stub: any, value: ReportDraft) => stub.scheduledReportStatus(value.id, value.actor, value.sector);
const call = (body: any, headers: Record<string, string> = {}) => exports.default.fetch('https://worker/internal/scheduled-report', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-whatsapp-secret': secret, ...headers }, body: JSON.stringify(body) });
const enqueue = (value: ReportDraft) => { const { id, scheduled, ...body } = value; return { action: 'enqueue', runId: id, ...body, ...scheduled }; };

beforeEach(() => {
  fake.sockets = []; fake.send.mockReset().mockResolvedValue({ key: { id: 'synthetic-provider-id' } }); fake.lookup.mockReset().mockResolvedValue(undefined); drafts.clear();
  callback = value => Response.json(authorized(value));
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    // Construct in workerd so unsupported Request options cannot hide in mocks.
    new Request(input, init);
    expect(String(input)).toBe('https://uozuzdfvnufsjsonswag.supabase.co/functions/v1/whatsapp-report-schedules');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-whatsapp-secret')).toBe(secret);
    expect(headers.has('authorization')).toBe(false);
    const body = JSON.parse(String(init?.body));
    expect(body.action).toBe('authorize_run');
    return callback(drafts.get(body.runId)!);
  });
});
afterEach(async () => {
  objects.push(env.WHATSAPP.getByName('leoflow-self-test-v1'));
  for (const stub of objects.splice(0)) { await stub.pause(); await evictDurableObject(stub); }
  vi.restoreAllMocks();
});

describe('internal scheduler contract', () => {
  it('requires the separate secret, denies browsers and limits JSON before queueing', async () => {
    const value = draft();
    const unconfigured = await handleScheduledReports(new Request('https://worker/internal/scheduled-report', { method: 'POST' }), { ...env, WHATSAPP_SCHEDULE_SECRET: undefined });
    expect(unconfigured.status).toBe(503);
    expect(await unconfigured.json()).toEqual({ success: false, error: 'REPORT_SCHEDULE_NOT_CONFIGURED' });
    expect((await call(enqueue(value), { 'x-whatsapp-secret': 'wrong' })).status).toBe(401);
    expect((await call(enqueue(value), { 'x-whatsapp-secret': '', Authorization: 'Bearer local-test-only-32-characters-long-secret' })).status).toBe(401);
    const browser = await call(enqueue(value), { Origin: 'https://leoflow.net' });
    expect(browser.status).toBe(403); expect(browser.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect((await call({ ...enqueue(value), text: 'x'.repeat(131_073) })).status).toBe(413);
    expect((await call({ ...enqueue(value), selection: { ...value.selection, date: '2026-02-30' } })).status).toBe(400);
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('queues idempotently while paused, freezes identity and exposes no payload in status', async () => {
    const value = draft();
    const first = await call(enqueue(value));
    expect(first.status).toBe(202); expect(await first.json()).toEqual({ success: true, id: value.id, state: 'queued' });
    expect(await (await call(enqueue(value))).json()).toEqual({ success: true, id: value.id, state: 'queued' });
    expect((await call({ ...enqueue(value), phone: '+5511999977777' })).status).toBe(409);
    expect((await call({ ...enqueue(value), selection: { ...value.selection, cells: ['Other'] } })).status).toBe(409);
    expect((await call({ action: 'status', runId: value.id, actor: crypto.randomUUID(), sector: value.sector })).status).toBe(404);
    const current = await call({ action: 'status', runId: value.id, actor: value.actor, sector: value.sector });
    expect(await current.json()).toEqual({ success: true, id: value.id, state: 'queued' });
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('compares complete canonical drafts and opaque hashes before authorization', async () => {
    const value = draft();
    callback = current => { const data = authorized(current); return Response.json({ ...data, draft: { ...data.draft, selection: { ...data.draft.selection, cells: ['Other'] } } }); };
    expect(await authorizeScheduledReport(value, secret)).toEqual({ authorized: false, error: 'REPORT_SNAPSHOT_CHANGED', retryable: false });
    callback = current => Response.json({ ...authorized(current), snapshotHash: 'b'.repeat(64) });
    expect((await authorizeScheduledReport(value, secret)).authorized).toBe(false);
    callback = current => { const data = authorized(current); return Response.json({ ...data, draft: Object.fromEntries(Object.entries(data.draft).reverse()) }); };
    expect(await authorizeScheduledReport(value, secret)).toEqual({ authorized: true });
    callback = () => new Response(null, { status: 302, headers: { Location: 'https://other.example' } });
    expect(await authorizeScheduledReport(value, secret)).toEqual({ authorized: false, error: 'REPORT_AUTHORIZATION_REDIRECT', retryable: false });
  });
});

describe('scheduled delivery durability', () => {
  it('delivers authorized real-time alert and stage-tracking occurrences as scheduled text', async () => {
    for (const reportType of ['system_alerts', 'item_tracking'] as const) {
      const stub = object(); const value = draft(); value.selection.reportType = reportType; value.selection.shifts = ['1º Turno', '2º Turno', '3º Turno']; value.text = `${reportType} sintético`;
      drafts.set(value.id, value); await connect(stub);
      await stub.enqueueScheduledReport(value);
      await expect.poll(async () => (await status(stub, value))?.state).toBe('sent');
      expect(fake.send).toHaveBeenLastCalledWith('5511999988888@s.whatsapp.net', { text: `${reportType} sintético` }, { messageId: expect.any(String) });
    }
  });

  it('sends to the JID WhatsApp reports for the number, including the older eight-digit form', async () => {
    fake.lookup.mockResolvedValue([{ exists: true, jid: '551199988888@s.whatsapp.net' }]);
    const stub = object(); const value = draft(); await connect(stub);
    await stub.enqueueScheduledReport(value);
    await expect.poll(async () => (await status(stub, value))?.state).toBe('sent');
    expect(fake.lookup).toHaveBeenCalledWith('5511999988888');
    expect(fake.send).toHaveBeenCalledExactlyOnceWith('551199988888@s.whatsapp.net', { text: value.text }, { messageId: expect.any(String) });
  });

  it('never reports a number without WhatsApp as sent', async () => {
    fake.lookup.mockResolvedValue([{ exists: false, jid: '5511999988888@s.whatsapp.net' }]);
    const stub = object(); const value = draft(); await connect(stub);
    await stub.enqueueScheduledReport(value);
    await expect.poll(async () => (await status(stub, value))?.state).toBe('blocked');
    expect(await status(stub, value)).toMatchObject({ error: 'WHATSAPP_NUMBER_NOT_FOUND' });
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('authorizes once immediately before sending and cannot resend concurrent or recovered requests', async () => {
    const stub = object(); const value = draft(); await connect(stub);
    await Promise.all([stub.enqueueScheduledReport(value), stub.enqueueScheduledReport(value)]);
    await expect.poll(async () => (await status(stub, value))?.state).toBe('sent');
    expect(fake.send).toHaveBeenCalledExactlyOnceWith('5511999988888@s.whatsapp.net', { text: value.text }, { messageId: expect.any(String) });
    expect(fetch).toHaveBeenCalledOnce();
    await stub.pause(); await evictDurableObject(stub);
    expect(await stub.enqueueScheduledReport(value)).toMatchObject({ id: value.id, state: 'sent' });
    expect(fake.send).toHaveBeenCalledOnce();
  });

  it('blocks a revoked recipient before transport and keeps an error without private payload', async () => {
    callback = () => Response.json({ success: false, authorized: false, error: 'REPORT_RECIPIENT_PAUSED' }, { status: 403 });
    const stub = object(); const value = draft(); await connect(stub); await stub.enqueueScheduledReport(value);
    await expect.poll(async () => (await status(stub, value))?.state).toBe('blocked');
    expect(await status(stub, value)).toEqual({ id: value.id, state: 'blocked', error: 'REPORT_RECIPIENT_PAUSED' });
    await runDurableObjectAlarm(stub); expect(fake.send).not.toHaveBeenCalled();
  });

  it('bounds authorization timeouts at three attempts without calling transport or marking unknown', async () => {
    callback = () => { throw new DOMException('Synthetic timeout', 'TimeoutError'); };
    const stub = object(); const value = draft(); await connect(stub); await stub.enqueueScheduledReport(value);
    await expect.poll(async () => (await status(stub, value))?.error).toBe('REPORT_AUTHORIZATION_UNAVAILABLE');
    expect((await status(stub, value)).state).toBe('queued');
    for (let n = 0; n < 2; n++) {
      await runInDurableObject(stub, async (_instance, state) => { state.storage.sql.exec('UPDATE scheduled_report_attempts SET next_at=0 WHERE id=?', value.id); });
      await runDurableObjectAlarm(stub); await tick();
    }
    await expect.poll(async () => (await status(stub, value))?.state).toBe('blocked');
    expect(fetch).toHaveBeenCalledTimes(3); expect(fake.send).not.toHaveBeenCalled();
  });

  it('does not let a callback retry block another ready report in the queue', async () => {
    const stub = object(); const delayed = draft(); const ready = draft();
    callback = value => value.id === delayed.id ? Response.json({ error: 'unavailable' }, { status: 503 }) : Response.json(authorized(value));
    await stub.enqueueScheduledReport(delayed); await stub.enqueueScheduledReport(ready); await connect(stub);
    await expect.poll(async () => (await status(stub, ready))?.state).toBe('sent');
    expect((await status(stub, delayed)).state).toBe('queued'); expect(fake.send).toHaveBeenCalledOnce();
  });

  it('recovers an interrupted authorization, but never repeats an interrupted WhatsApp send', async () => {
    const stub = object(); const value = draft(); await stub.enqueueScheduledReport(value);
    await runInDurableObject(stub, async (_instance, state) => { expect(new ReportOutbox(state.storage).claim()?.id).toBe(value.id); await state.storage.sync(); });
    await evictDurableObject(stub); expect((await status(stub, value)).state).toBe('queued');
    fake.send.mockRejectedValue(new Error('Uncertain external send'));
    await connect(stub); await expect.poll(async () => (await status(stub, value))?.state).toBe('unknown');
    await stub.pause(); await evictDurableObject(stub); await connect(stub);
    expect(await stub.enqueueScheduledReport(value)).toMatchObject({ state: 'unknown' }); expect(fake.send).toHaveBeenCalledOnce();
  });

  it('shares the 500 daily admission limit with manual reports', async () => {
    const stub = object(); const value = draft();
    await runInDurableObject(stub, async (_instance, state) => {
      const queue = new ReportOutbox(state.storage);
      for (let n = 0; n < 499; n++) { const item = { ...value, id: crypto.randomUUID(), scheduled: undefined }; queue.prepare(item); queue.commit(item.id, item.actor, item.sector); }
    });
    expect(await stub.enqueueScheduledReport(value)).toMatchObject({ state: 'queued' });
    expect(await stub.enqueueScheduledReport(draft())).toMatchObject({ error: 'REPORT_DAILY_LIMIT', httpStatus: 429 });
    expect(fake.send).not.toHaveBeenCalled();
  });
});
