import { env, exports } from 'cloudflare:workers';
import { runInDurableObject, evictDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryPolicy, samePhone } from '../src/policy';

const fake = vi.hoisted(() => ({ sockets: [] as any[], openCount: 0, number: '5511999990000', send: vi.fn() }));
vi.mock('../src/connection', () => ({
  async openConnection() {
    fake.openCount++;
    let listener: (value: any) => void = () => {};
    const socket = {
      user: { id: `${fake.number}:1@s.whatsapp.net` }, isConnected: true,
      ev: { on(_name: string, handler: any) { listener = handler; } },
      sendMessage: fake.send,
      end: vi.fn(async () => {}), logout: vi.fn(async () => {}),
      update(value: any) { listener(value); },
    };
    fake.sockets.push(socket);
    return socket;
  },
}));

const testObjects: ReturnType<typeof env.WHATSAPP.getByName>[] = [];
const object = () => {
  const stub = env.WHATSAPP.getByName(crypto.randomUUID());
  testObjects.push(stub);
  return stub;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 25));
const emit = (stub: any, value: any) => runInDurableObject(stub, async () => { fake.sockets.at(-1).update(value); await settle(); });
const auth = { Authorization: 'Bearer local-test-only-32-characters-long-secret' };
const report = () => ({ id: crypto.randomUUID(), actor: crypto.randomUUID(), sector: crypto.randomUUID(), name: 'Synthetic recipient', phone: '+5511999988888', text: 'Produção autorizada: 12 peças', selection: { date: '2026-11-16', cells: ['Corte'], shifts: ['1º Turno'], contactId: crypto.randomUUID() } });

beforeEach(() => { fake.sockets = []; fake.openCount = 0; fake.number = '5511999990000'; fake.send.mockReset().mockResolvedValue({ key: { id: 'server-id' } }); });
afterEach(async () => {
  // Recovery alarms survive eviction. Stop each test's objects before the next
  // test resets shared connection mocks, otherwise an older session can wake
  // and increment the next test's socket counter after its three-second alarm.
  for (const stub of testObjects.splice(0)) {
    await stub.pause();
    await evictDurableObject(stub);
  }
});

describe('pilot boundaries', () => {
  it('denies unauthenticated access and never sends QR in a cacheable response', async () => {
    const denied = await exports.default.fetch('https://worker/status');
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: 'UNAUTHORIZED' });
    const allowed = await exports.default.fetch('https://worker/status', { headers: auth });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('cache-control')).toContain('no-store');
    expect(fake.openCount).toBe(0);
    expect((await exports.default.fetch('https://worker/status?token=anything', { headers: auth })).status).toBe(400);
  });

  it('creates one socket for concurrent connects and keeps it while the engine reconnects', async () => {
    const stub = object();
    await Promise.all([stub.startPairing(), stub.startPairing(), stub.startPairing()]);
    expect(fake.openCount).toBe(1);
    await emit(stub, { connection: 'connecting' });
    await settle();
    await runDurableObjectAlarm(stub);
    await stub.startPairing();
    expect(fake.openCount).toBe(1);
  });

  it('rejects a different paired number without sending to it', async () => {
    fake.number = '5511988880000';
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await settle();
    expect((await stub.status()).state).toBe('wrong_number');
    expect(await stub.testSelf(crypto.randomUUID(), 'initial')).toMatchObject({ error: 'WHATSAPP_NOT_CONNECTED', httpStatus: 409 });
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.sockets[0].logout).toHaveBeenCalledOnce();
  });

  it('sends once for concurrent identical requests and never appends a third-party footer', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await settle();
    const id = crypto.randomUUID();
    await Promise.all([stub.testSelf(id, 'initial'), stub.testSelf(id, 'initial')]);
    await settle();
    expect(fake.send).toHaveBeenCalledOnce();
    expect(fake.send.mock.calls[0][0]).toBe('5511999990000@s.whatsapp.net');
    expect(fake.send.mock.calls[0][1].text).toBe('Teste do LeoFlow: conexão própria com o WhatsApp funcionando. Esta mensagem foi enviada sem rodapé de terceiros.');
    expect((await stub.testSelf(id, 'initial')).state).toBe('sent');
    expect(await stub.testSelf(id, 'reconnect')).toMatchObject({ error: 'IDEMPOTENCY_CONFLICT', httpStatus: 409 });
  });

  it('does not repeat a failed or interrupted send, including after eviction', async () => {
    fake.send.mockRejectedValue(new Error('provider details must not be exposed'));
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await settle();
    const id = crypto.randomUUID();
    await stub.testSelf(id, 'initial');
    await settle();
    expect((await stub.testSelf(id, 'initial')).state).toBe('unknown');
    await evictDurableObject(stub);
    expect((await stub.testSelf(id, 'initial')).state).toBe('unknown');
    expect(fake.send).toHaveBeenCalledOnce();
    const interrupted = crypto.randomUUID();
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec("INSERT INTO deliveries VALUES(?,'initial','example','sending',1,1)", interrupted);
    });
    await evictDurableObject(stub);
    expect((await stub.testSelf(interrupted, 'initial')).state).toBe('unknown');
  });

  it('stops automatic reconnect after logout and clears only protocol secrets', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await settle();
    const id = crypto.randomUUID();
    await stub.testSelf(id, 'initial');
    await settle();
    await emit(stub, { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
    await settle();
    const status = await stub.status();
    expect(status.state).toBe('logged_out');
    expect(status.enabled).toBe(false);
    expect(status.deliveries).toHaveLength(1);
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(fake.openCount).toBe(1);
  });

  it('recovers through an alarm after eviction and preserves an explicit pause', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await settle();
    await evictDurableObject(stub);
    await runDurableObjectAlarm(stub);
    expect(fake.openCount).toBe(2);
    await stub.pause();
    await evictDurableObject(stub);
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect((await stub.status()).state).toBe('stopped');
    expect(fake.openCount).toBe(2);
  });

  it('honors terminal restrictions and accepts only equivalent Brazilian mobile JIDs', () => {
    expect(retryPolicy(405, 0).retryMs).toBeNull();
    expect(retryPolicy(500, 0).retryMs).toBeNull();
    expect(retryPolicy(403, 0).retryMs).toBeNull();
    expect(retryPolicy(515, 0).retryMs).toBe(30_000);
    expect(samePhone('551199990000', '5511999990000')).toBe(true);
    expect(samePhone('5511888880000', '5511999990000')).toBe(false);
  });

  it('expires an initial connection even when the QR event never arrives', async () => {
    const stub = object();
    await stub.startPairing();
    await runInDurableObject(stub, async (_instance, state) => {
      const row = state.storage.sql.exec('SELECT value FROM control WHERE id=1').one();
      const control = JSON.parse(row.value as string);
      state.storage.sql.exec('UPDATE control SET value=? WHERE id=1', JSON.stringify({ ...control, pairingUntil: Date.now() - 1 }));
    });
    await runDurableObjectAlarm(stub);
    expect(await stub.status()).toMatchObject({ enabled: false, state: 'stopped', error: 'QR_EXPIRED' });
    expect(fake.sockets[0].end).toHaveBeenCalledOnce();
    expect(await runDurableObjectAlarm(stub)).toBe(false);
  });

  it('enforces the pilot limit before sending and rejects invalid idempotency keys', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await runInDurableObject(stub, async (_instance, state) => {
      for (let n = 0; n < 10; n++) state.storage.sql.exec("INSERT INTO deliveries VALUES(?,'initial',?,'sent',?,?)", crypto.randomUUID(), `test-${n}`, Date.now(), Date.now());
    });
    expect(await stub.testSelf(crypto.randomUUID(), 'initial')).toMatchObject({ error: 'PILOT_DAILY_LIMIT', httpStatus: 429 });
    expect(await stub.testSelf('invalid', 'initial')).toMatchObject({ error: 'INVALID_REQUEST_ID', httpStatus: 400 });
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('sends a report snapshot once under concurrent commits and preserves the outcome while paused', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    const draft = report();
    await stub.prepareReport(draft);
    await Promise.all([stub.commitReport(draft.id, draft.actor, draft.sector), stub.commitReport(draft.id, draft.actor, draft.sector)]);
    await settle();
    expect(fake.send).toHaveBeenCalledExactlyOnceWith('5511999988888@s.whatsapp.net', { text: draft.text }, { messageId: expect.stringMatching(/^3EB0[A-F0-9]+$/) });
    expect(await stub.reportHistory(draft.actor, draft.sector)).toEqual([expect.objectContaining({ id: draft.id, state: 'sent', phoneSuffix: '8888' })]);
    expect(await stub.reportHistory(crypto.randomUUID(), draft.sector)).toEqual([]);
    await stub.pause();
    expect(await stub.commitReport(draft.id, draft.actor, draft.sector)).toMatchObject({ id: draft.id, state: 'sent' });
    expect(fake.send).toHaveBeenCalledOnce();
  });

  it('does not retry an uncertain report after reconnecting', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    fake.send.mockRejectedValue(new Error('Uncertain send'));
    const draft = report();
    await stub.prepareReport(draft);
    await stub.commitReport(draft.id, draft.actor, draft.sector);
    await settle();
    expect(await stub.readReport(draft.id, draft.actor, draft.sector)).toMatchObject({ state: 'unknown' });
    await stub.pause();
    await evictDurableObject(stub);
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    expect(await stub.commitReport(draft.id, draft.actor, draft.sector)).toMatchObject({ state: 'unknown' });
    expect(fake.send).toHaveBeenCalledOnce();
  });

  it('does not rearm QR expiration when connect is repeated on a paired session', async () => {
    const stub = object();
    await stub.startPairing();
    await emit(stub, { connection: 'open' });
    await stub.startPairing();
    await runInDurableObject(stub, async (_instance, state) => {
      const control = JSON.parse(state.storage.sql.exec('SELECT value FROM control WHERE id=1').one().value as string);
      expect(control.pairingUntil).toBe(0);
    });
    expect(fake.openCount).toBe(1);
  });
});
