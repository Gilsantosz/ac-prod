import type { ReportDraft, ReportPreviewSummary } from './report-outbox';
import { reportTextLimit } from './report-outbox';
import { validRequestId } from './policy';

const CALLBACK = 'https://uozuzdfvnufsjsonswag.supabase.co/functions/v1/whatsapp-report-schedules';
const MAX_BYTES = 131_072;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const safeCode = (value: unknown, fallback: string) => typeof value === 'string' && /^REPORT_[A-Z_]{1,70}$/.test(value) ? value : fallback;
class ScheduledError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}
const fail = (code: string, status = 400): never => { throw new ScheduledError(code, status); };
const object = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
export function canonicalJSON(value: any): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJSON).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJSON(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function withDailyGoalsDefault(value: any) {
  if (object(value) && object(value.selection) && value.selection.reportType === 'daily_production' && value.selection.includeGoals === undefined)
    return { ...value, selection: { ...value.selection, includeGoals: false } };
  return value;
}
async function equalSecret(actual: string, expected: string) {
  const encode = new TextEncoder();
  const [a, b] = await Promise.all([actual, expected].map(value => crypto.subtle.digest('SHA-256', encode.encode(value))));
  return crypto.subtle.timingSafeEqual(a, b);
}
async function boundedJSON(body: ReadableStream<Uint8Array> | null) {
  if (!body) fail('REPORT_BODY_REQUIRED');
  const reader = body!.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BYTES) { await reader.cancel(); fail('REPORT_BODY_TOO_LARGE', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { fail('REPORT_BODY_INVALID'); }
}
function summary(value: any): ReportPreviewSummary | undefined {
  if (value === undefined) return undefined;
  if (!object(value) || typeof value.title !== 'string' || value.title.length > 160
    || !Array.isArray(value.rows) || value.rows.length > 500 || !Array.isArray(value.totalsByUnit) || value.totalsByUnit.length > 20) fail('REPORT_PREVIEW_INVALID');
  for (const row of [...value.rows, ...value.totalsByUnit]) {
    if (!object(row) || row.cell !== undefined && (typeof row.cell !== 'string' || row.cell.length > 160)
      || typeof row.metricUnit !== 'string' || row.metricUnit.length > 160 || typeof row.unitLabel !== 'string' || row.unitLabel.length > 160
      || !Number.isFinite(row.produced) || row.produced <= 0 || row.target !== null && (!Number.isFinite(row.target) || row.target <= 0)
      || row.attainment !== null && (!Number.isFinite(row.attainment) || row.attainment < 0)) fail('REPORT_PREVIEW_INVALID');
  }
  return JSON.parse(canonicalJSON(value));
}
function draftFrom(body: any): ReportDraft {
  const selected = body.selection;
  if (!validRequestId(body.runId || '') || !uuid.test(body.actor || '') || !uuid.test(body.sector || '')
    || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 160
    || typeof body.phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(body.phone)
    || typeof body.text !== 'string' || !body.text.trim() || body.text.length > reportTextLimit(selected?.reportType)) fail('REPORT_CONFIGURATION_INVALID');
  if (!object(selected) || !/^\d{4}-\d{2}-\d{2}$/.test(selected.date || '')
    || !Number.isFinite(Date.parse(selected.date + 'T00:00:00Z')) || new Date(selected.date + 'T00:00:00Z').toISOString().slice(0, 10) !== selected.date
    // Alerts and stage tracking exist only as authorized scheduled occurrences.
    || !['daily_production', 'production_goals', 'production_alerts', 'lot_progress', 'system_alerts', 'item_tracking'].includes(selected.reportType)
    || selected.includeGoals !== undefined && typeof selected.includeGoals !== 'boolean'
    || !Array.isArray(selected.cells) || !selected.cells.length || selected.cells.length > 500 || selected.cells.some((cell: any) => typeof cell !== 'string' || !cell.trim() || cell.length > 160)
    || !Array.isArray(selected.shifts) || !selected.shifts.length || selected.shifts.length > 3 || selected.shifts.some((shift: any) => !['1º Turno', '2º Turno', '3º Turno'].includes(shift))
    || uuid.test(selected.contactId || '') === uuid.test(selected.profileId || '')) fail('REPORT_CONFIGURATION_INVALID');
  const previewSummary = summary(body.previewSummary);
  if (selected.reportType === 'production_goals' && !previewSummary) fail('REPORT_PREVIEW_INVALID');
  return { id: body.runId, actor: body.actor, sector: body.sector, name: body.name, phone: body.phone, text: body.text,
    selection: { date: selected.date, cells: selected.cells, shifts: selected.shifts,
      ...(selected.contactId ? { contactId: selected.contactId } : { profileId: selected.profileId }), reportType: selected.reportType,
      ...(selected.reportType === 'daily_production' ? { includeGoals: selected.includeGoals === true } : {}) },
    ...(previewSummary ? { previewSummary } : {}) };
}

/** Runs immediately before the durable transition to sending, never on a user JWT. */
export async function authorizeScheduledReport(draft: ReportDraft, secret?: string): Promise<{ authorized: true } | { authorized: false; error: string; retryable: boolean }> {
  if (!secret || secret.length < 32 || !draft.scheduled) return { authorized: false, error: 'REPORT_SCHEDULE_NOT_CONFIGURED', retryable: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(CALLBACK, { method: 'POST', redirect: 'manual', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'x-whatsapp-secret': secret, 'Cache-Control': 'no-store' },
      body: JSON.stringify({ action: 'authorize_run', runId: draft.scheduled.runId }) });
    if (response.status >= 300 && response.status < 400) return { authorized: false, error: 'REPORT_AUTHORIZATION_REDIRECT', retryable: false };
    if (response.status >= 500 || response.status === 429) return { authorized: false, error: 'REPORT_AUTHORIZATION_UNAVAILABLE', retryable: true };
    const data = await boundedJSON(response.body);
    if (!response.ok || !object(data) || data.success !== true || data.authorized !== true)
      return { authorized: false, error: safeCode(data?.error, 'REPORT_SCHEDULE_DENIED'), retryable: false };
    const { scheduled, ...frozen } = draft;
    // Legacy queued snapshots omitted false. Normalize only that documented
    // default for comparison; retain the original payload and snapshot hash.
    if (data.runId !== scheduled.runId || data.snapshotHash !== scheduled.snapshotHash || canonicalJSON(withDailyGoalsDefault(data.draft)) !== canonicalJSON(withDailyGoalsDefault(frozen)))
      return { authorized: false, error: 'REPORT_SNAPSHOT_CHANGED', retryable: false };
    return { authorized: true };
  } catch {
    return { authorized: false, error: 'REPORT_AUTHORIZATION_UNAVAILABLE', retryable: true };
  } finally { clearTimeout(timer); }
}

export async function handleScheduledReports(request: Request, env: Env): Promise<Response> {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  if (request.headers.has('origin')) return json({ success: false, error: 'REPORT_ORIGIN_DENIED' }, 403);
  if (request.method !== 'POST') return json({ success: false, error: 'REPORT_METHOD_INVALID' }, 405);
  const secret = env.WHATSAPP_SCHEDULE_SECRET;
  if (!secret || secret.length < 32) return json({ success: false, error: 'REPORT_SCHEDULE_NOT_CONFIGURED' }, 503);
  const provided = request.headers.get('x-whatsapp-secret') || '';
  if (provided.length > 512 || !await equalSecret(provided, secret)) return json({ success: false, error: 'REPORT_AUTH_REQUIRED' }, 401);
  try {
    if (new URL(request.url).search) fail('REPORT_QUERY_NOT_ALLOWED');
    if (!request.headers.get('content-type')?.startsWith('application/json')) fail('REPORT_CONTENT_TYPE', 415);
    const body = await boundedJSON(request.body);
    if (!object(body) || !validRequestId(body.runId || '') || !uuid.test(body.actor || '') || !uuid.test(body.sector || '')) fail('REPORT_CONFIGURATION_INVALID');
    const session = env.WHATSAPP.getByName('leoflow-self-test-v1');
    if (body.action === 'status') {
      const result = await session.scheduledReportStatus(body.runId, body.actor, body.sector);
      return result ? json({ success: true, ...result }) : json({ success: false, error: 'REPORT_NOT_FOUND' }, 404);
    }
    if (body.action !== 'enqueue') fail('REPORT_ACTION_INVALID');
    if (!uuid.test(body.scheduleId || '') || typeof body.scheduledFor !== 'string' || !Number.isFinite(Date.parse(body.scheduledFor))
      || typeof body.snapshotHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.snapshotHash)) fail('REPORT_CONFIGURATION_INVALID');
    const draft = draftFrom(body);
    draft.scheduled = { runId: body.runId, scheduleId: body.scheduleId, scheduledFor: body.scheduledFor, snapshotHash: body.snapshotHash };
    const result = await session.enqueueScheduledReport(draft);
    if ('httpStatus' in result) return json({ success: false, error: result.error }, result.httpStatus);
    return json({ success: true, ...result }, 202);
  } catch (error) {
    const code = error instanceof ScheduledError ? error.code : 'REPORT_GATEWAY_UNAVAILABLE';
    console.error(JSON.stringify({ event: 'whatsapp_scheduled_request_failed', error: code }));
    return json({ success: false, error: code }, error instanceof ScheduledError ? error.status : 503);
  }
}
