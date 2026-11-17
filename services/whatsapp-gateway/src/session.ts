import { DurableObject } from 'cloudflare:workers';
import type { HostConnectionUpdate, HostWASocket } from '@oxidezap/baileyrs/host';
import { createProtocolStore } from './storage';
import { openConnection } from './connection';
import { ReportOutbox, type ReportDraft } from './report-outbox';
import { authorizeScheduledReport } from './scheduled-reports';
import { phoneFromJid, retryPolicy, samePhone, SELF_TEST_TEXT, RECONNECT_TEST_TEXT, validRequestId } from './policy';

type Control = { desired: boolean; state: string; retryAt: number; failures: number; pairingUntil: number; error?: string; connectedAt?: number };
type Delivery = { id: string; phase: string; state: string; created_at: number; updated_at: number };
const initial: Control = { desired: false, state: 'stopped', retryAt: 0, failures: 0, pairingUntil: 0 };
const CHECK_INTERVAL = 5 * 60_000;
const PAIRING_WINDOW = 10 * 60_000;

const failure = (error: string, httpStatus = 409) => ({ error, httpStatus });

export class WhatsAppSession extends DurableObject<Env> {
  private instanceId = crypto.randomUUID();
  private instanceStartedAt = Date.now();
  private socket?: HostWASocket;
  private starting?: Promise<void>;
  private closing?: Promise<void>;
  private qr?: string;
  private store: ReturnType<typeof createProtocolStore>;
  private reports: ReportOutbox;
  private pumping?: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // All schema and recovery writes are synchronous; there is no external I/O
    // or await between the read/modify/write operations of a transaction.
    this.store = createProtocolStore(ctx.storage);
    this.reports = new ReportOutbox(ctx.storage);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS control (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)');
    ctx.storage.sql.exec('INSERT OR IGNORE INTO control VALUES(1,?)', JSON.stringify(initial));
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY, phase TEXT NOT NULL, message_id TEXT NOT NULL,
      state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`);
    ctx.storage.sql.exec("UPDATE deliveries SET state='unknown',updated_at=? WHERE state='sending'", Date.now());
    const previous = this.control();
    if (previous.desired && ['connected', 'connecting', 'waiting_for_qr'].includes(previous.state)) {
      this.save({ state: 'recovering' });
    }
    this.ctx.blockConcurrencyWhile(async () => {
      const control = this.control();
      if (control.desired && control.state === 'recovering') {
        const recoveryAt = Math.max(Date.now() + 3_000, control.retryAt);
        const alarm = await this.ctx.storage.getAlarm();
        if (alarm === null || alarm > recoveryAt) await this.ctx.storage.setAlarm(recoveryAt);
      }
    });
  }

  private control(): Control { return JSON.parse(this.ctx.storage.sql.exec<{ value: string }>('SELECT value FROM control WHERE id=1').one().value); }
  private save(update: Partial<Control>) {
    const next = { ...this.control(), ...update };
    this.ctx.storage.sql.exec('UPDATE control SET value=? WHERE id=1', JSON.stringify(next));
    return next;
  }
  private deliveries() {
    return this.ctx.storage.sql.exec<Delivery>('SELECT id,phase,state,created_at,updated_at FROM deliveries ORDER BY created_at DESC LIMIT 10').toArray();
  }
  async status() {
    const control = this.control();
    return {
      state: control.state, enabled: control.desired, qr: this.qr ?? null,
      error: control.error ?? null, retryAt: control.retryAt || null,
      connectedAt: control.connectedAt ?? null,
      phoneSuffix: this.env.PILOT_PHONE?.slice(-4) ?? null,
      mode: this.env.MODE, deliveries: this.deliveries(),
      instanceId: this.instanceId, instanceStartedAt: this.instanceStartedAt,
      nextCheckAt: await this.ctx.storage.getAlarm(),
    };
  }

  async startPairing() {
    if (!/^\d{10,15}$/.test(this.env.PILOT_PHONE ?? '')) return failure('PILOT_NOT_CONFIGURED', 503);
    const previous = this.control();
    if (previous.state === 'connected' && this.socket?.isConnected) return this.status();
    if (previous.retryAt > Date.now()) return this.status();
    this.save({ desired: true, pairingUntil: Date.now() + PAIRING_WINDOW, error: undefined });
    await this.start(true);
    return this.status();
  }

  async pause() {
    this.save({ desired: false, state: 'stopped', retryAt: 0, error: undefined });
    this.qr = undefined;
    const socket = this.socket;
    this.socket = undefined;
    await this.ctx.storage.deleteAlarm();
    await socket?.end();
    return this.status();
  }

  async restartSession() {
    if (!this.control().desired || this.control().state !== 'connected') return failure('WHATSAPP_NOT_CONNECTED');
    if (this.pumping || this.deliveries().some(delivery => delivery.state === 'sending')) return failure('DELIVERY_IN_PROGRESS');
    // Force a real runtime restart, preserving committed SQLite data. The
    // persistent alarm, not a browser request, must restore the saved account.
    await this.ctx.storage.setAlarm(Date.now() + 2_000);
    await this.ctx.storage.sync();
    this.ctx.abort('Authorized WhatsApp connection recovery check');
  }

  private async schedule() {
    const control = this.control();
    if (!control.desired) return;
    await this.ctx.storage.setAlarm(control.retryAt > Date.now() ? control.retryAt : Date.now() + (this.reports.hasPending() ? 5_000 : CHECK_INTERVAL));
  }

  private async start(allowPairing: boolean) {
    if (this.closing) await this.closing;
    if (this.socket) return;
    if (this.starting) return this.starting;
    const starting = this.open(allowPairing).catch(async () => {
      this.save({ state: 'setup_error', desired: false, error: 'CONNECTION_SETUP_FAILED' });
      await this.ctx.storage.deleteAlarm();
      console.error(JSON.stringify({ event: 'whatsapp_setup_failed' }));
    });
    this.starting = starting;
    try { await starting; } finally { if (this.starting === starting) this.starting = undefined; }
  }

  private async open(allowPairing: boolean) {
    const control = this.control();
    if (!control.desired || control.retryAt > Date.now()) return;
    this.save({ state: 'connecting', error: undefined });
    const socket = await openConnection(this.store, allowPairing);
    if (!this.control().desired) { await socket?.end(); return; }
    if (!socket) {
      this.save({ state: 'stopped', desired: false, error: 'PAIRING_REQUIRED' });
      await this.ctx.storage.deleteAlarm();
      return;
    }
    this.socket = socket;
    socket.ev.on('connection.update', update => {
      this.ctx.waitUntil(this.connectionChanged(socket, update).catch(async () => {
        // A persistence failure must not be translated into a fresh empty login.
        this.save({ state: 'setup_error', desired: false, error: 'CONNECTION_STATE_FAILED' });
        console.error(JSON.stringify({ event: 'whatsapp_state_failed' }));
        this.socket = undefined;
        await socket.end();
        await this.ctx.storage.deleteAlarm();
      }));
    });
    // No incoming-message listener: this service never replies to a chat.
    await this.schedule();
  }

  private async connectionChanged(socket: HostWASocket, update: HostConnectionUpdate) {
    if (this.socket !== socket || !this.control().desired) return;
    if (update.qr) {
      this.qr = update.qr;
      this.save({ state: 'waiting_for_qr' });
    } else if (update.connection === 'open') {
      if (!samePhone(phoneFromJid(socket.user?.id ?? ''), this.env.PILOT_PHONE)) {
        this.save({ state: 'wrong_number', desired: false, error: 'PILOT_NUMBER_MISMATCH' });
        this.socket = undefined;
        this.qr = undefined;
        const closing = (async () => {
          await socket.logout();
          this.ctx.storage.sql.exec('DELETE FROM protocol');
          await this.ctx.storage.deleteAlarm();
        })();
        this.closing = closing;
        try { await closing; } finally { if (this.closing === closing) this.closing = undefined; }
        return;
      }
      this.qr = undefined;
      this.save({ state: 'connected', retryAt: 0, failures: 0, pairingUntil: 0, connectedAt: Date.now(), error: undefined });
      await this.schedule();
      this.kickReports();
    } else if (update.connection === 'connecting') {
      // The Rust engine owns transient reconnects. Never spawn a second socket.
      this.qr = undefined;
      this.save({ state: 'connecting' });
    } else if (update.connection === 'close') {
      this.socket = undefined;
      this.qr = undefined;
      const error = update.lastDisconnect?.error as (Error & { output?: { statusCode?: number }; data?: { expire?: number } }) | undefined;
      const code = error?.output?.statusCode;
      const current = this.control();
      const policy = retryPolicy(code, current.failures, error?.data?.expire);
      this.save({ state: policy.state, desired: policy.retryMs !== null, retryAt: policy.retryMs === null ? 0 : Date.now() + policy.retryMs, failures: current.failures + 1, error: code ? `WA_${code}` : 'CONNECTION_CLOSED' });
      if (code === 401) this.ctx.storage.sql.exec('DELETE FROM protocol');
      if (policy.retryMs === null) await this.ctx.storage.deleteAlarm();
      else await this.schedule();
      console.log(JSON.stringify({ event: 'whatsapp_closed', code: code ?? null, state: policy.state }));
      return;
    }
    if (update.connection || update.qr) console.log(JSON.stringify({ event: 'whatsapp_state', state: this.control().state }));
  }

  async alarm() {
    const control = this.control();
    if (!control.desired) return;
    if (control.pairingUntil && control.pairingUntil <= Date.now()) {
      await this.pause();
      this.save({ error: 'QR_EXPIRED' });
      return;
    }
    if (!this.socket) await this.start(control.pairingUntil > Date.now());
    this.kickReports();
    // If a socket is reconnecting internally, retain it and only check again.
    await this.schedule();
  }

  async prepareReport(draft: ReportDraft) {
    const result = this.reports.prepare(draft);
    await this.ctx.storage.sync();
    return result;
  }
  async readReport(id: string, actor: string, sector: string) { return this.reports.get(id, actor, sector); }
  async reportHistory(actor: string, sector: string) { return this.reports.history(actor, sector); }
  async scheduledReportStatus(id: string, actor: string, sector: string) { return this.reports.scheduledStatus(id, actor, sector); }
  async enqueueScheduledReport(draft: ReportDraft) {
    if (!draft.scheduled || draft.scheduled.runId !== draft.id) return failure('REPORT_CONFIGURATION_INVALID', 400);
    const prepared = this.reports.prepare(draft);
    if ('error' in prepared) return prepared;
    // A durable queue accepts disconnected sessions; an explicit pause remains
    // paused, and expiry bounds how long an occurrence may wait for reconnect.
    const committed = this.reports.commit(draft.id, draft.actor, draft.sector);
    if ('error' in committed) return committed;
    await this.ctx.storage.sync();
    this.kickReports();
    return this.reports.scheduledStatus(draft.id, draft.actor, draft.sector)!;
  }
  async commitReport(id: string, actor: string, sector: string) {
    const existing = this.reports.get(id, actor, sector);
    if (existing && !['preview', 'expired'].includes(existing.state)) {
      const { draft: _draft, ...result } = existing;
      return result;
    }
    if (!this.socket?.isConnected || this.control().state !== 'connected') return failure('WHATSAPP_NOT_CONNECTED');
    const result = this.reports.commit(id, actor, sector);
    await this.ctx.storage.sync();
    if (!('error' in result)) this.kickReports();
    return result;
  }
  private kickReports() {
    if (this.pumping || !this.socket?.isConnected || this.control().state !== 'connected') return;
    const pumping = this.drainReports();
    this.pumping = pumping;
    this.ctx.waitUntil(pumping.catch(() => {
      console.error(JSON.stringify({ event: 'whatsapp_report_queue_failed' }));
    }).finally(() => { if (this.pumping === pumping) this.pumping = undefined; }));
  }
  private async drainReports() {
    for (let count = 0; count < 10 && this.control().state === 'connected' && this.socket?.isConnected; count++) {
      const job = this.reports.claim();
      if (!job) break;
      await this.ctx.storage.sync();
      if (job.draft.scheduled) {
        const authorization = await authorizeScheduledReport(job.draft, this.env.WHATSAPP_SCHEDULE_SECRET);
        if (!authorization.authorized) {
          this.reports.rejectAuthorization(job.id, authorization.error, authorization.retryable);
          await this.ctx.storage.sync();
          console.error(JSON.stringify({ event: 'whatsapp_scheduled_authorization_failed', error: authorization.error, retryable: authorization.retryable }));
          continue;
        }
        this.reports.beginScheduledSend(job.id);
        // Once sending is durable, eviction must never schedule another send.
        await this.ctx.storage.sync();
      }
      const socket = this.socket;
      if (!socket?.isConnected || this.control().state !== 'connected') { this.reports.release(job.id); break; }
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Brazilian mobiles may be registered with or without the ninth digit.
      // Ask WhatsApp for the account's real JID; a number that is confirmed
      // absent is never "sent". An inconclusive lookup keeps the direct JID.
      const completion = resolveRecipientJid(socket, job.draft.phone).then(jid => {
        if (!jid) { this.reports.notOnWhatsApp(job.id); return; }
        return socket.sendMessage(jid, { text: job.draft.text }, { messageId: job.message_id })
          .then(() => { this.reports.finish(job.id, 'sent'); });
      }).catch(() => { this.reports.finish(job.id, 'unknown'); });
      try {
        await Promise.race([completion, new Promise<void>(resolve => {
          timer = setTimeout(() => { this.reports.finish(job.id, 'unknown'); resolve(); }, 30_000);
        })]);
        this.ctx.waitUntil(completion);
      } finally { if (timer) clearTimeout(timer); }
      // Bound processing and spread a distribution over time. This is workload
      // control, not a guarantee against WhatsApp restrictions.
      if (this.reports.hasPending()) await new Promise(resolve => setTimeout(resolve, 2_000));
    }
    await this.schedule();
  }

  async testSelf(id: string, phase: 'initial' | 'reconnect') {
    if (!validRequestId(id)) return failure('INVALID_REQUEST_ID', 400);
    const existing = this.ctx.storage.sql.exec<Delivery>('SELECT id,phase,state,created_at,updated_at FROM deliveries WHERE id=?', id).toArray()[0];
    if (existing) {
      if (existing.phase !== phase) return failure('IDEMPOTENCY_CONFLICT');
      return existing;
    }
    const socket = this.socket;
    if (this.control().state !== 'connected' || !socket?.isConnected) return failure('WHATSAPP_NOT_CONNECTED');
    const jid = socket.user?.id ?? '';
    if (!samePhone(phoneFromJid(jid), this.env.PILOT_PHONE)) return failure('PILOT_NUMBER_MISMATCH', 403);
    const now = Date.now();
    const count = this.ctx.storage.sql.exec<{ count: number }>('SELECT COUNT(*) AS count FROM deliveries WHERE created_at>?', now - 86_400_000).one().count;
    if (count >= 10) return failure('PILOT_DAILY_LIMIT', 429);
    const messageId = '3EB0' + Array.from(crypto.getRandomValues(new Uint8Array(14)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    this.ctx.storage.sql.exec('INSERT INTO deliveries VALUES(?,?,?,?,?,?)', id, phase, messageId, 'sending', now, now);
    // Persist before external I/O. A crash leaves "unknown" and never retries.
    await this.ctx.storage.sync();
    this.ctx.waitUntil(this.send(socket, jid.replace(/:\d+@/, '@'), id, messageId, phase));
    return { id, phase, state: 'sending', created_at: now, updated_at: now };
  }

  private async send(socket: HostWASocket, jid: string, id: string, messageId: string, phase: string) {
    const record = (state: string) => {
      this.ctx.storage.sql.exec('UPDATE deliveries SET state=?,updated_at=? WHERE id=?', state, Date.now(), id);
      console.log(JSON.stringify({ event: 'whatsapp_self_test', state }));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const completion = Promise.resolve().then(() => socket.sendMessage(jid, { text: phase === 'reconnect' ? RECONNECT_TEST_TEXT : SELF_TEST_TEXT }, { messageId }))
      .then(() => record('sent'), () => record('unknown'));
    try {
      await Promise.race([
        completion,
        new Promise<void>(resolve => { timer = setTimeout(() => { record('unknown'); resolve(); }, 30_000); }),
      ]);
      // Timeout is not cancellation. A late success can still change unknown to
      // sent; repeating the same request only reads its durable record.
      this.ctx.waitUntil(completion);
    } finally { if (timer) clearTimeout(timer); }
  }
}

type RecipientLookup = { onWhatsApp?: (...phones: string[]) => Promise<{ exists: boolean; jid: string }[] | undefined> };
export async function resolveRecipientJid(socket: unknown, phone: string, timeoutMs = 10_000): Promise<string | null> {
  const digits = phone.replace(/^\+/, '');
  const direct = `${digits}@s.whatsapp.net`;
  const lookup = (socket as RecipientLookup).onWhatsApp;
  if (typeof lookup !== 'function') return direct;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const results = await Promise.race([
      lookup.call(socket, digits),
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), timeoutMs); }),
    ]);
    if (!Array.isArray(results) || !results.length) return direct;
    const found = results.find(item => item?.exists && typeof item.jid === 'string' && item.jid.includes('@'));
    if (found) return found.jid;
    return results.every(item => item?.exists === false) ? null : direct;
  } catch {
    return direct;
  } finally { if (timer) clearTimeout(timer); }
}
