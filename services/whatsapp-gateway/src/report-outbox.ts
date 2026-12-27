export type ReportType = 'daily_production' | 'production_goals' | 'production_alerts' | 'lot_progress' | 'system_alerts' | 'item_tracking';
// COMETA includes every authorized order/load line; keep a bounded report
// without truncating a delivery or treating a partial list as the total.
export const reportTextLimit = (type?: ReportType) => type === 'lot_progress' ? 30_000 : 12_000;
export type ReportSummaryRow = { cell?: string; metricUnit: string; unitLabel: string; produced: number; target: number | null; attainment: number | null };
export type ReportPreviewSummary = { title: string; rows: ReportSummaryRow[]; totalsByUnit: ReportSummaryRow[] };
export type ReportSelection = { date: string; cells: string[]; shifts: string[]; contactId?: string; profileId?: string; reportType?: ReportType; includeGoals?: boolean };
export type ReportDraft = {
  id: string; actor: string; sector: string; name: string; phone: string;
  text: string; selection: ReportSelection; previewSummary?: ReportPreviewSummary;
  scheduled?: { runId: string; scheduleId: string; scheduledFor: string; snapshotHash: string };
};
type Row = { id: string; actor: string; sector: string; payload: string; state: string; created_at: number; expires_at: number; updated_at: number; message_id: string };

export class ReportOutbox {
  constructor(private storage: DurableObjectStorage) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS report_jobs (
      id TEXT PRIMARY KEY,actor TEXT NOT NULL,sector TEXT NOT NULL,payload TEXT NOT NULL,
      state TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,message_id TEXT NOT NULL
    )`);
    storage.sql.exec('CREATE INDEX IF NOT EXISTS report_jobs_scope ON report_jobs(sector,actor,created_at)');
    storage.sql.exec('CREATE TABLE IF NOT EXISTS scheduled_report_attempts (id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, error TEXT)');
    // No transport starts in authorizing. Eviction here is safe to reauthorize.
    storage.sql.exec("UPDATE report_jobs SET state='queued',updated_at=? WHERE state='authorizing'", Date.now());
    storage.sql.exec("UPDATE report_jobs SET state='unknown',updated_at=? WHERE state='sending'", Date.now());
    storage.sql.exec("UPDATE report_jobs SET state='expired',updated_at=? WHERE state IN('preview','queued') AND expires_at<?", Date.now(), Date.now());
    storage.sql.exec('DELETE FROM report_jobs WHERE created_at<?', Date.now() - 90 * 86_400_000);
  }
  private row(id: string, actor: string, sector: string) {
    return this.storage.sql.exec<Row>('SELECT * FROM report_jobs WHERE id=? AND actor=? AND sector=?', id, actor, sector).toArray()[0];
  }
  private publicRow(row: Row) {
    const draft: ReportDraft = JSON.parse(row.payload);
    return { id: row.id, state: row.state, name: draft.name, phoneSuffix: draft.phone.slice(-4), text: draft.text,
      reportType: draft.selection.reportType || 'daily_production', ...(!draft.selection.reportType || draft.selection.reportType === 'daily_production' ? { includeGoals: draft.selection.includeGoals === true } : {}), ...(draft.previewSummary ? { previewSummary: draft.previewSummary } : {}),
      createdAt: row.created_at, expiresAt: row.expires_at, updatedAt: row.updated_at };
  }
  prepare(draft: ReportDraft) {
    this.expire();
    const existing = this.storage.sql.exec<Row>('SELECT * FROM report_jobs WHERE id=?', draft.id).toArray()[0];
    if (existing) {
      if (existing.actor !== draft.actor || existing.sector !== draft.sector || existing.payload !== JSON.stringify(draft)) return { error: 'IDEMPOTENCY_CONFLICT', httpStatus: 409 };
      return this.publicRow(existing);
    }
    const previews = this.storage.sql.exec<{ count: number }>("SELECT COUNT(*) AS count FROM report_jobs WHERE actor=? AND state='preview' AND expires_at>?", draft.actor, Date.now()).one().count;
    if (previews >= 100) return { error: 'REPORT_PREVIEW_LIMIT', httpStatus: 429 };
    const now = Date.now();
    const messageId = '3EB0' + Array.from(crypto.getRandomValues(new Uint8Array(14)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    this.storage.sql.exec('INSERT INTO report_jobs VALUES(?,?,?,?,?,?,?,?,?)', draft.id, draft.actor, draft.sector, JSON.stringify(draft), 'preview', now, now + 15 * 60_000, now, messageId);
    return this.publicRow(this.row(draft.id, draft.actor, draft.sector)!);
  }
  get(id: string, actor: string, sector: string) {
    this.expire();
    const row = this.row(id, actor, sector);
    return row ? { ...this.publicRow(row), draft: JSON.parse(row.payload) as ReportDraft } : null;
  }
  commit(id: string, actor: string, sector: string) {
    this.expire();
    const row = this.row(id, actor, sector);
    if (!row) return { error: 'REPORT_NOT_FOUND', httpStatus: 404 };
    if (row.state === 'expired') return { error: 'REPORT_PREVIEW_EXPIRED', httpStatus: 409 };
    if (row.state !== 'preview') return this.publicRow(row);
    if (row.expires_at <= Date.now()) return { error: 'REPORT_PREVIEW_EXPIRED', httpStatus: 409 };
    const count = this.storage.sql.exec<{ count: number }>("SELECT COUNT(*) AS count FROM report_jobs WHERE state NOT IN('preview','expired') AND created_at>?", Date.now() - 86_400_000).one().count;
    if (count >= 500) return { error: 'REPORT_DAILY_LIMIT', httpStatus: 429 };
    const acceptedAt = Date.now();
    // Confirmation ends the preview window. Give an accepted delivery its own
    // bounded queue window, even when confirmed just before the preview expires.
    this.storage.sql.exec("UPDATE report_jobs SET state='queued',updated_at=?,expires_at=? WHERE id=?", acceptedAt, acceptedAt + 60 * 60_000, id);
    return this.publicRow(this.row(id, actor, sector)!);
  }
  claim() {
    this.expire();
    // A worker repeatedly evicted during authorization still has a bounded
    // attempt budget. No WhatsApp call has happened in this state.
    this.storage.sql.exec("UPDATE report_jobs SET state='blocked',updated_at=? WHERE state='queued' AND id IN(SELECT id FROM scheduled_report_attempts WHERE attempts>=3)", Date.now());
    this.storage.sql.exec("UPDATE scheduled_report_attempts SET error=coalesce(error,'REPORT_AUTHORIZATION_UNAVAILABLE') WHERE id IN(SELECT id FROM report_jobs WHERE state='blocked')");
    const row = this.storage.sql.exec<Row>("SELECT j.* FROM report_jobs j LEFT JOIN scheduled_report_attempts a ON a.id=j.id WHERE j.state='queued' AND coalesce(a.next_at,0)<=? ORDER BY j.created_at,j.id LIMIT 1", Date.now()).toArray()[0];
    if (!row) return null;
    const draft = JSON.parse(row.payload) as ReportDraft;
    this.storage.sql.exec("UPDATE report_jobs SET state=?,updated_at=? WHERE id=? AND state='queued'", draft.scheduled ? 'authorizing' : 'sending', Date.now(), row.id);
    if (draft.scheduled) this.storage.sql.exec('INSERT INTO scheduled_report_attempts VALUES(?,1,0,NULL) ON CONFLICT(id) DO UPDATE SET attempts=attempts+1', row.id);
    return { ...row, draft };
  }
  beginScheduledSend(id: string) {
    this.storage.sql.exec("UPDATE report_jobs SET state='sending',updated_at=? WHERE id=? AND state='authorizing'", Date.now(), id);
    this.storage.sql.exec('UPDATE scheduled_report_attempts SET error=NULL WHERE id=?', id);
  }
  rejectAuthorization(id: string, error: string, retryable: boolean) {
    const attempts = this.storage.sql.exec<{ attempts: number }>('SELECT attempts FROM scheduled_report_attempts WHERE id=?', id).one().attempts;
    const retry = retryable && attempts < 3;
    this.storage.sql.exec("UPDATE report_jobs SET state=?,updated_at=? WHERE id=? AND state='authorizing'", retry ? 'queued' : 'blocked', Date.now(), id);
    this.storage.sql.exec('UPDATE scheduled_report_attempts SET error=?,next_at=? WHERE id=?', error, retry ? Date.now() + 30_000 * attempts : 0, id);
  }
  scheduledStatus(id: string, actor: string, sector: string) {
    const record = this.get(id, actor, sector);
    if (!record?.draft.scheduled) return null;
    const error = this.storage.sql.exec<{ error: string | null }>('SELECT error FROM scheduled_report_attempts WHERE id=?', id).toArray()[0]?.error;
    return { id, state: record.state === 'authorizing' ? 'queued' : record.state, ...(error ? { error } : {}) };
  }
  finish(id: string, state: 'sent' | 'unknown') {
    this.storage.sql.exec("UPDATE report_jobs SET state=?,updated_at=? WHERE id=? AND state IN('sending','unknown')", state, Date.now(), id);
  }
  // The recipient's number has no WhatsApp account. Nothing was transmitted;
  // the error shares the attempts table so history and scheduler can show it.
  notOnWhatsApp(id: string) {
    this.storage.sql.exec("UPDATE report_jobs SET state='blocked',updated_at=? WHERE id=? AND state IN('sending','unknown')", Date.now(), id);
    this.storage.sql.exec("INSERT INTO scheduled_report_attempts(id,attempts,next_at,error) VALUES(?,0,0,'WHATSAPP_NUMBER_NOT_FOUND') ON CONFLICT(id) DO UPDATE SET error='WHATSAPP_NUMBER_NOT_FOUND',next_at=0", id);
  }
  release(id: string) { this.storage.sql.exec("UPDATE report_jobs SET state='queued' WHERE id=? AND state IN('sending','authorizing')", id); }
  hasPending() { return this.storage.sql.exec<{ count: number }>("SELECT COUNT(*) AS count FROM report_jobs WHERE state='queued'").one().count > 0; }
  history(actor: string, sector: string) {
    this.expire();
    return this.storage.sql.exec<Row & { error: string | null }>('SELECT j.*,a.error FROM report_jobs j LEFT JOIN scheduled_report_attempts a ON a.id=j.id WHERE j.actor=? AND j.sector=? ORDER BY j.created_at DESC LIMIT 30', actor, sector).toArray().map(row => {
      const { text: _text, previewSummary: _previewSummary, ...summary } = this.publicRow(row);
      return row.state === 'blocked' && row.error ? { ...summary, error: row.error } : summary;
    });
  }
  private expire() {
    this.storage.sql.exec("UPDATE report_jobs SET state='expired',updated_at=? WHERE state IN('preview','queued') AND expires_at<?", Date.now(), Date.now());
    this.storage.sql.exec('DELETE FROM report_jobs WHERE created_at<?', Date.now() - 90 * 86_400_000);
    this.storage.sql.exec('DELETE FROM scheduled_report_attempts WHERE id NOT IN(SELECT id FROM report_jobs)');
  }
}
