import { validRequestId } from './policy';
import type { ReportDraft, ReportSelection, ReportPreviewSummary, ReportSummaryRow } from './report-outbox';
import { reportTextLimit } from './report-outbox';

const SUPABASE = 'https://uozuzdfvnufsjsonswag.supabase.co';
const origins = new Set(['https://leoflow.net', 'https://www.leoflow.net', 'https://ac-prod2.gilsantos-pereira.workers.dev', 'http://localhost:5173', 'http://127.0.0.1:5173']);
const sectorPattern = /^acprod-workspace\/1\/([0-9a-f-]{36})$/i;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class ReportError extends Error { constructor(public code: string, public status = 422) { super(code); } }
function fail(code: string, status = 422): never { throw new ReportError(code, status); }

async function backendFetch(url: string, init: RequestInit) {
  // Workers implements follow/manual, but rejects redirect:"error" before
  // sending a request. Keep credentials on the fixed Supabase origin and
  // explicitly reject redirects instead of letting fetch follow them.
  const response = await fetch(url, { ...init, redirect: 'manual' });
  if (response.status >= 300 && response.status < 400) fail('REPORT_BACKEND_REDIRECT', 502);
  return response;
}

async function limitedJSON(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) fail('REPORT_CONTENT_TYPE', 415);
  const reader = request.body?.getReader();
  if (!reader) fail('REPORT_BODY_REQUIRED', 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 32_768) { await reader.cancel(); fail('REPORT_BODY_TOO_LARGE', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { fail('REPORT_BODY_INVALID', 400); }
}

export async function reportContext(request: Request) {
  const marker = request.headers.get('x-client-info') || '';
  const sector = sectorPattern.exec(marker)?.[1]?.toLowerCase();
  if (!sector || !uuid.test(sector)) fail('WORKSPACE_CONTEXT_REQUIRED', 403);
  const authorization = request.headers.get('authorization') || '';
  const apikey = request.headers.get('apikey') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 4096 || !apikey || apikey.length > 4096) fail('AUTH_REQUIRED', 401);
  const headers = { Authorization: authorization, apikey, 'x-client-info': marker, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const api = async (body: Record<string, unknown>) => {
    const response = await backendFetch(SUPABASE + '/functions/v1/telegram-reports', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
    const data: any = await response.json();
    if (!response.ok || data.success !== true) fail(typeof data.error === 'string' && /^[A-Z_]{3,80}$/.test(data.error) ? data.error : 'REPORT_ACCESS_DENIED', response.status === 401 ? 401 : 403);
    return data;
  };
  // Both calls use the original user JWT. No service-role credential is stored
  // here; sector and recipient authorization remain in LeoFlow's existing API.
  const [userResponse, state] = await Promise.all([
    backendFetch(SUPABASE + '/auth/v1/user', { headers, signal: AbortSignal.timeout(10_000) }),
    api({ action: 'state' }),
  ]);
  if (!userResponse.ok) fail('AUTH_REQUIRED', 401);
  const user: any = await userResponse.json();
  if (!uuid.test(user.id || '') || state.sector?.id !== sector) fail('WORKSPACE_ACCESS_DENIED', 403);
  return { actor: user.id as string, sector, state, api };
}

function selectionFrom(body: any): ReportSelection {
  if (!body || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) fail('REPORT_CONFIGURATION_INVALID');
  if (body.reportType !== undefined && !['daily_production', 'production_goals', 'production_alerts', 'lot_progress'].includes(body.reportType)) fail('REPORT_TYPE_INVALID');
  if (body.includeGoals !== undefined && typeof body.includeGoals !== 'boolean') fail('REPORT_CONFIGURATION_INVALID');
  const hasContact = uuid.test(body.contactId || '');
  const hasProfile = uuid.test(body.profileId || '');
  if (hasContact === hasProfile) fail('REPORT_RECIPIENTS_EMPTY');
  const cells = Array.isArray(body.cells) ? [...new Set(body.cells)] : [];
  if (cells.length > 100 || cells.some(cell => typeof cell !== 'string' || cell.length > 160)) fail('REPORT_CONFIGURATION_INVALID');
  const shifts = Array.isArray(body.shifts) ? [...new Set(body.shifts)] : [];
  if (!shifts.length || shifts.some(shift => !['1º Turno', '2º Turno', '3º Turno'].includes(String(shift)))) fail('REPORT_CONFIGURATION_INVALID');
  return { date: body.date, cells: cells.sort() as string[], shifts: shifts.sort() as string[], ...(hasContact ? { contactId: body.contactId } : { profileId: body.profileId }),
    // Explicit daily and omitted type have the same identity. The goals option
    // is frozen even when false so changing it requires another preview.
    ...(body.reportType && body.reportType !== 'daily_production' ? { reportType: body.reportType as ReportSelection['reportType'] } : { includeGoals: body.includeGoals === true }) };
}

function previewSummary(preview: any, selection: ReportSelection): ReportPreviewSummary | undefined {
  if ((preview.reportType || 'daily_production') !== (selection.reportType || 'daily_production')) fail('REPORT_TYPE_UNAVAILABLE', 409);
  if ((!selection.reportType || selection.reportType === 'daily_production') && (preview.includeGoals === true) !== (selection.includeGoals === true)) fail('REPORT_TYPE_UNAVAILABLE', 409);
  if (selection.reportType !== 'production_goals') return undefined;
  const summary = preview.previewSummary;
  if (!summary || !Array.isArray(summary.rows) || !Array.isArray(summary.totalsByUnit) || summary.rows.length > 500 || summary.totalsByUnit.length > 20) fail('REPORT_PREVIEW_INVALID', 502);
  const clean = (row: any, withCell: boolean): ReportSummaryRow => {
    if (!row || (withCell && (typeof row.cell !== 'string' || !row.cell || row.cell.length > 160 || selection.cells.length > 0 && !selection.cells.includes(row.cell)))
      || typeof row.metricUnit !== 'string' || !row.metricUnit || row.metricUnit.length > 160
      || typeof row.unitLabel !== 'string' || !row.unitLabel || row.unitLabel.length > 160
      || !Number.isFinite(row.produced) || row.produced <= 0
      || row.target !== null && (!Number.isFinite(row.target) || row.target <= 0)
      || row.attainment !== null && (!Number.isFinite(row.attainment) || row.attainment < 0)) fail('REPORT_PREVIEW_INVALID', 502);
    return { ...(withCell ? { cell: row.cell } : {}), metricUnit: row.metricUnit, unitLabel: row.unitLabel,
      produced: row.produced, target: row.target, attainment: row.attainment };
  };
  return { title: 'Produção e metas por célula', rows: summary.rows.map((row: any) => clean(row, true)), totalsByUnit: summary.totalsByUnit.map((row: any) => clean(row, false)) };
}

function recipient(context: Awaited<ReturnType<typeof reportContext>>, selection: ReportSelection) {
  const rows = selection.contactId ? context.state.contacts : context.state.recipients;
  const contact = (rows || []).find((row: any) => row.id === (selection.contactId || selection.profileId));
  if (!contact) fail('REPORT_RECIPIENT_DENIED', 403);
  if (contact.report_delivery_enabled !== true) fail('REPORT_RECIPIENT_PAUSED', 403);
  const phone = String(contact.report_phone || '');
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) fail('REPORT_PHONE_INVALID');
  return { name: String(contact.name || 'Contato'), phone };
}

export async function handleReports(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Headers': 'authorization,apikey,x-client-info,content-type',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
  };
  if (origin && origins.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (origin && !origins.has(origin)) return json({ success: false, error: 'REPORT_ORIGIN_DENIED' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ success: false, error: 'REPORT_METHOD_INVALID' }, 405);
  try {
    const body = await limitedJSON(request);
    const context = await reportContext(request);
    const session = env.WHATSAPP.getByName('leoflow-self-test-v1');
    const action = new URL(request.url).pathname.slice('/reports/'.length);
    if (action === 'state') {
      const status = await session.status();
      return json({ success: true, state: status.state, error: status.error, phoneSuffix: status.phoneSuffix,
        connectedAt: status.connectedAt, canConfigure: context.state.canConfigureBot === true,
        qr: context.state.canConfigureBot === true ? status.qr : null,
        reports: await session.reportHistory(context.actor, context.sector), dailyLimit: 500 });
    }
    if (action === 'connect' || action === 'pause') {
      if (context.state.canConfigureBot !== true) fail('REPORT_ACCESS_DENIED', 403);
      const result = action === 'connect' ? await session.startPairing() : await session.pause();
      if ('httpStatus' in result) return json({ success: false, error: result.error }, result.httpStatus);
      return json({ success: true, state: result.state, qr: result.qr });
    }
    if (action === 'prepare') {
      if (!validRequestId(body?.requestId || '')) fail('INVALID_REQUEST_ID', 400);
      const selection = selectionFrom(body);
      const to = recipient(context, selection);
      const preview = await context.api({ action: 'preview_message', ...selection });
      const summary = previewSummary(preview, selection);
      if (!preview.hasProduction) return json({ success: true, reportType: selection.reportType || 'daily_production', text: preview.text, hasProduction: false, ...(summary ? { previewSummary: summary } : {}) });
      if (typeof preview.text !== 'string' || !preview.text.trim() || preview.text.length > reportTextLimit(selection.reportType)) fail('REPORT_TEXT_TOO_LARGE');
      const draft: ReportDraft = { id: body.requestId, actor: context.actor, sector: context.sector, name: to.name, phone: to.phone, text: preview.text, selection, ...(summary ? { previewSummary: summary } : {}) };
      const result = await session.prepareReport(draft);
      if ('error' in result) return json({ success: false, error: result.error }, result.httpStatus);
      return json({ success: true, ...result, hasProduction: true });
    }
    if (action === 'send') {
      if (body?.confirmed !== true || !validRequestId(body.id || '')) fail('REPORT_PREVIEW_CONFIRMATION_REQUIRED');
      const record = await session.readReport(body.id, context.actor, context.sector);
      if (!record) fail('REPORT_NOT_FOUND', 404);
      const to = recipient(context, record.draft.selection);
      if (to.phone !== record.draft.phone) fail('REPORT_RECIPIENT_CHANGED', 409);
      if (record.state === 'preview') {
        // Revalidate scope and source immediately before accepting the snapshot.
        // Never substitute new content that the user has not reviewed.
        const fresh = await context.api({ action: 'preview_message', ...record.draft.selection });
        const summary = previewSummary(fresh, record.draft.selection);
        if (!fresh.hasProduction || fresh.text !== record.draft.text || JSON.stringify(summary) !== JSON.stringify(record.draft.previewSummary)) fail('REPORT_SOURCE_CHANGED', 409);
      }
      const result = await session.commitReport(body.id, context.actor, context.sector);
      if ('error' in result) return json({ success: false, error: result.error }, result.httpStatus);
      return json({ success: true, ...result }, 202);
    }
    fail('REPORT_ACTION_INVALID', 404);
  } catch (error) {
    if (error instanceof ReportError) return json({ success: false, error: error.code }, error.status);
    console.error(JSON.stringify({ event: 'whatsapp_report_request_failed' }));
    return json({ success: false, error: 'REPORT_GATEWAY_UNAVAILABLE' }, 503);
  }
}
