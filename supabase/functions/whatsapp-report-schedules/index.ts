import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { createWorkspaceClient } from '../_shared/sectorWorkspace.ts';
import { createWorkspaceTransport, requestSectorId } from '../_shared/sectorWorkspaceTransport.mjs';
import { normalizeWhatsAppSchedule, safeWhatsAppError } from '../_shared/whatsappScheduleContract.mjs';
import { processWhatsAppOccurrence } from '../_shared/whatsappScheduleRunner.mjs';
import { buildRecipientDeliveryPreview } from '../_shared/recipientDeliveryPreview.ts';
import { fetchRealtimeMessage } from '../_shared/productionReports/realtimeMessages.mjs';
import { REALTIME_TYPES } from '../_shared/whatsappScheduleContract.mjs';

const origins = new Set(['https://leoflow.net', 'https://www.leoflow.net', 'https://ac-prod2.gilsantos-pereira.workers.dev', 'http://localhost:5173', 'http://127.0.0.1:5173']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const checked = async (operation: any) => {
  const { data, error } = await operation;
  if (error) throw new Error(safeWhatsAppError(error));
  return data;
};
async function equalSecret(a: string, b: string) {
  if (a.length < 32 || a.length > 512 || b.length < 32) return false;
  const encode = new TextEncoder();
  const hashes = await Promise.all([a, b].map(text => crypto.subtle.digest('SHA-256', encode.encode(text))));
  const left = new Uint8Array(hashes[0]), right = new Uint8Array(hashes[1]);
  let diff = 0;
  for (let index = 0; index < left.length; index++) diff |= left[index] ^ right[index];
  return diff === 0;
}

async function readBody(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Error('REPORT_CONTENT_TYPE');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('REPORT_CONFIGURATION_INVALID');
  const parts: Uint8Array[] = []; let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 32768) { await reader.cancel(); throw new Error('REPORT_BODY_TOO_LARGE'); }
    parts.push(value);
  }
  const bytes = new Uint8Array(length); let position = 0;
  for (const part of parts) { bytes.set(part, position); position += part.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('REPORT_CONFIGURATION_INVALID'); }
}

// Deploy with verify_jwt=false: each branch below authenticates explicitly.
// Cron/callback credentials never authorize user CRUD actions or arbitrary reads.
Deno.serve(async request => {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Access-Control-Allow-Headers': 'authorization,apikey,x-client-info,content-type' };
  if (origin && origins.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (origin && !origins.has(origin)) return json({ success: false, error: 'REPORT_ORIGIN_DENIED' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ success: false, error: 'REPORT_METHOD_INVALID' }, 405);
  try {
    const body = await readBody(request);
    const url = Deno.env.get('SUPABASE_URL') || '', key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const service = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    if (['state', 'save', 'toggle', 'delete', 'tracking_search'].includes(body.action)) {
      const sector = requestSectorId(request);
      if (!sector) throw new Error('WORKSPACE_CONTEXT_REQUIRED');
      const jwt = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!jwt || jwt.length > 4096) return json({ success: false, error: 'AUTH_REQUIRED' }, 401);
      const { data, error } = await service.auth.getUser(jwt);
      if (error || !data.user) return json({ success: false, error: 'AUTH_REQUIRED' }, 401);
      const client = createWorkspaceClient(request, url, key);
      if (body.action === 'tracking_search') {
        if (typeof body.query !== 'string' || body.query.trim().length < 2 || body.query.length > 60) throw new Error('REPORT_TRACKING_QUERY_INVALID');
        const results = await checked(client.rpc('whatsapp_tracking_search_v1', { p_actor: data.user.id, p_sector: sector, p_query: body.query }));
        return json({ success: true, results });
      }
      let payload = body;
      if (body.action === 'save') payload = { schedule: normalizeWhatsAppSchedule(body.schedule) };
      if (['toggle', 'delete'].includes(body.action)) {
        if (!uuid.test(body.id || '') || !Number.isSafeInteger(body.version) || body.version < 1 || body.action === 'toggle' && typeof body.enabled !== 'boolean') throw new Error('REPORT_CONFIGURATION_INVALID');
        payload = { id: body.id, version: body.version, ...(body.action === 'toggle' ? { enabled: body.enabled } : {}) };
      }
      const result = await checked(client.rpc('whatsapp_report_schedules_v1', { p_action: body.action, p_actor: data.user.id, p_sector: sector, p_body: payload }));
      return json({ success: true, ...result });
    }
    if (body.action === 'authorize_run') {
      const transport = await checked(service.rpc('whatsapp_report_transport_v1'));
      if (!await equalSecret(request.headers.get('x-whatsapp-secret') || '', transport.secret || '')) return json({ success: false, authorized: false, error: 'AUTH_REQUIRED' }, 401);
      if (!uuid.test(body.runId || '')) throw new Error('REPORT_CONFIGURATION_INVALID');
      const result = await checked(service.rpc('whatsapp_report_run_v1', { p_action: 'authorize', p_run: body.runId }));
      return json({ success: true, ...result });
    }
    if (body.action !== undefined && body.action !== 'tick') throw new Error('REPORT_ACTION_INVALID');
    const cron = request.headers.get('x-cron-secret') || '';
    if (cron.length < 32 || cron.length > 512 || await checked(service.rpc('verify_report_cron_secret', { p_secret: cron })) !== true) return json({ success: false, error: 'AUTH_REQUIRED' }, 401);
    const transport = await checked(service.rpc('whatsapp_report_transport_v1'));
    if (typeof transport.secret !== 'string' || transport.secret.length < 32) throw new Error('REPORT_TRANSPORT_NOT_CONFIGURED');
    const lock = crypto.randomUUID(), deadline = Date.now() + 22000;
    const occurrences = await checked(service.rpc('claim_whatsapp_report_runs_v1', { p_lock: lock, p_limit: 3 }));
    const results = [];
    for (const parent of occurrences) {
      const rpc = (action: string, run: string, payload = {}) => checked(service.rpc('whatsapp_report_run_v1', { p_action: action, p_run: run, p_lock: lock, p_body: payload }));
      const gateway = async (payload: any) => {
        try {
          const response = await fetch(transport.gatewayUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-whatsapp-secret': transport.secret },
            body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(6000) });
          const result = await response.json();
          if (response.status === 404 && result.error === 'REPORT_NOT_FOUND') return result;
          if (!response.ok || result.success !== true) throw new Error(response.status >= 500 ? 'REPORT_GATEWAY_UNAVAILABLE' : safeWhatsAppError(result.error));
          return result;
        } catch (error) {
          const code = safeWhatsAppError(error);
          throw new Error(code === 'REPORT_SCHEDULE_UNAVAILABLE' ? 'REPORT_GATEWAY_UNAVAILABLE' : code);
        }
      };
      const render = async (run: any, context: any, date: string) => {
        if (context?.id !== run.sector_id || context.active !== true || !Array.isArray(context.scopedRelations)) throw new Error('WORKSPACE_ACCESS_DENIED');
        const scopedRequest = new Request(url, { headers: { 'x-client-info': `acprod-workspace/1/${context.id}`, Authorization: `Bearer ${key}` } });
        const fetchScoped = createWorkspaceTransport(scopedRequest, new URL(url).origin, async () => context);
        const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchScoped } });
        if (REALTIME_TYPES.includes(run.config.reportType)) return fetchRealtimeMessage(client, run.id);
        return buildRecipientDeliveryPreview(client, { actor: run.actor_id, sector: run.sector_id, context, selection: {
          date, cells: run.target.cells, shifts: run.config.shifts, reportType: run.config.reportType,
          ...(run.config.reportType === 'daily_production' ? { includeGoals: run.config.includeGoals === true } : {}),
          [run.target.kind === 'contact' ? 'contactId' : 'profileId']: run.target.id,
        } });
      };
      results.push(await processWhatsAppOccurrence(parent, { rpc, render, gateway, deadline }));
    }
    return json({ success: true, processed: results.length, results });
  } catch (error) {
    const code = safeWhatsAppError(error);
    const status = code.includes('VERSION_CONFLICT') ? 409 : code.endsWith('NOT_FOUND') ? 404 : code.endsWith('DENIED') || code === 'REPORT_SCHEDULE_CANCELLED' || code === 'REPORT_RECIPIENT_CHANGED' || code === 'REPORT_RUN_NOT_READY' ? 403 : code.endsWith('LIMIT') ? 429 : code.endsWith('UNAVAILABLE') ? 503 : 422;
    return json({ success: false, authorized: false, error: code }, status);
  }
});
