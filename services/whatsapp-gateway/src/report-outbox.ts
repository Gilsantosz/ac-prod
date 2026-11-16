export type ReportType = 'daily_production' | 'production_goals';
export type ReportSummaryRow = { cell?: string; metricUnit: string; unitLabel: string; produced: number; target: number | null; attainment: number | null };
export type ReportPreviewSummary = { title: string; rows: ReportSummaryRow[]; totalsByUnit: ReportSummaryRow[] };
export type ReportSelection = { date: string; cells: string[]; shifts: string[]; contactId?: string; profileId?: string; reportType?: ReportType };
export type ReportDraft = {
  id: string; actor: string; sector: string; name: string; phone: string;
  text: string; selection: ReportSelection; previewSummary?: ReportPreviewSummary;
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
      reportType: draft.selection.reportType || 'daily_production', ...(draft.previewSummary ? { previewSummary: draft.previewSummary } : {}),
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
    const row = this.storage.sql.exec<Row>("SELECT * FROM report_jobs WHERE state='queued' ORDER BY created_at,id LIMIT 1").toArray()[0];
    if (!row) return null;
    this.storage.sql.exec("UPDATE report_jobs SET state='sending',updated_at=? WHERE id=? AND state='queued'", Date.now(), row.id);
    return { ...row, draft: JSON.parse(row.payload) as ReportDraft };
  }
  finish(id: string, state: 'sent' | 'unknown') {
    this.storage.sql.exec("UPDATE report_jobs SET state=?,updated_at=? WHERE id=? AND state IN('sending','unknown')", state, Date.now(), id);
  }
  release(id: string) { this.storage.sql.exec("UPDATE report_jobs SET state='queued' WHERE id=? AND state='sending'", id); }
  hasPending() { return this.storage.sql.exec<{ count: number }>("SELECT COUNT(*) AS count FROM report_jobs WHERE state='queued'").one().count > 0; }
  history(actor: string, sector: string) {
    this.expire();
    return this.storage.sql.exec<Row>('SELECT * FROM report_jobs WHERE actor=? AND sector=? ORDER BY created_at DESC LIMIT 30', actor, sector).toArray().map(row => {
      const { text: _text, previewSummary: _previewSummary, ...summary } = this.publicRow(row);
      return summary;
    });
  }
  private expire() {
    this.storage.sql.exec("UPDATE report_jobs SET state='expired',updated_at=? WHERE state IN('preview','queued') AND expires_at<?", Date.now(), Date.now());
    this.storage.sql.exec('DELETE FROM report_jobs WHERE created_at<?', Date.now() - 90 * 86_400_000);
  }
}
