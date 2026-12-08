// Backup anual do histórico de reposições no Google Drive.
//
// A contagem do histórico na página Reposição recomeça em 1º de janeiro. Antes
// disso o ano fica salvo como planilha .xlsx na pasta do Drive configurada em
// Downloads e Backups (mesma conexão OAuth do arquivo de produção). Os registros
// continuam no banco: nada é apagado aqui.
//
//   POST { operation: 'status', years: [2025, 2026] }  -> linhas por ano e cópia existente no Drive
//   POST { operation: 'backup', year: 2026 }          -> gera, envia, confere a leitura e devolve o arquivo
//
// Acesso: administrador ou gerente ativo (JWT) ou o segredo de agendamento (x-cron-secret).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.106.2';
import { getDriveAccessToken } from '../_shared/driveRetention/oauth.ts';
import {
  REPLACEMENT_HISTORY_FOLDER, buildReplacementHistoryWorkbook, replacementHistoryFileName,
} from '../_shared/replacementHistoryWorkbook.mjs';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CLOSED = ['completed', 'cancelled', 'Finalizada', 'Cancelada'];
const ORDER_COLUMNS = 'id,replacement_code,status,priority,reason,defect_name,notes,lot_code,general_lot_code,order_number,customer_name,environment_name,origin_cell_name,rejection_stage,operator_name,replacement_barcode,original_piece_id,created_at,updated_at,completed_at,cancelled_at';
const PAGE = 1000;
const MAX_ROWS = 300_000;
const FILE_FIELDS = 'id,name,webViewLink,modifiedTime,size,appProperties';

class Failure extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) { super(code); this.code = code; this.status = status; }
}

// Brasília (UTC-3, sem horário de verão desde 2019).
const plantYear = (now = new Date()) => new Date(now.getTime() - 3 * 3600 * 1000).getUTCFullYear();
function closedFilter(year: number) {
  const iso = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');
  const from = iso(Date.UTC(year, 0, 1, 3)), to = iso(Date.UTC(year + 1, 0, 1, 3));
  const between = (column: string) => `${column}.gte."${from}",${column}.lt."${to}"`;
  return [between('completed_at'), `completed_at.is.null,${between('cancelled_at')}`,
    `completed_at.is.null,cancelled_at.is.null,${between('updated_at')}`].map(branch => `and(${branch})`).join(',');
}
function validYear(value: unknown) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2020 || year > plantYear()) throw new Failure('INVALID_YEAR', 400);
  return year;
}

async function authorize(admin: any, request: Request) {
  const secret = request.headers.get('x-cron-secret');
  if (secret) {
    const { data, error } = await admin.rpc('verify_archive_cron_secret', { p_secret: secret });
    if (error || data !== true) throw new Failure('AUTH_REQUIRED', 401);
    return null;
  }
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) throw new Failure('AUTH_REQUIRED', 401);
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new Failure('AUTH_REQUIRED', 401);
  const profile = await admin.from('profiles').select('role,active').eq('id', data.user.id).maybeSingle();
  if (profile.error || profile.data?.active !== true || !['admin', 'manager'].includes(profile.data?.role)) throw new Failure('ACCESS_DENIED', 403);
  return data.user.id as string;
}

async function countYear(admin: any, year: number) {
  const { count, error } = await admin.from('replacement_orders').select('id', { count: 'exact', head: true })
    .in('status', CLOSED).or(closedFilter(year));
  if (error || !Number.isSafeInteger(count)) throw new Failure('HISTORY_UNAVAILABLE', 500);
  return count as number;
}

async function loadYear(admin: any, year: number) {
  const orders: any[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const { data, error } = await admin.from('replacement_orders').select(ORDER_COLUMNS)
      .in('status', CLOSED).or(closedFilter(year)).order('id').range(offset, offset + PAGE - 1);
    if (error) throw new Failure('HISTORY_UNAVAILABLE', 500);
    orders.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  const pieces = new Map<string, unknown>();
  const ids = [...new Set(orders.map(order => order.original_piece_id).filter(Boolean))];
  for (let index = 0; index < ids.length; index += 200) {
    const { data, error } = await admin.from('production_pieces').select('id,piece_name,piece_code,traceability_code').in('id', ids.slice(index, index + 200));
    if (error) throw new Failure('HISTORY_UNAVAILABLE', 500);
    for (const piece of data || []) pieces.set(piece.id, piece);
  }
  return { orders, pieces };
}

async function drive(token: string, url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Failure('DRIVE_API_FAILED', 502);
  return response;
}
const quote = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

async function driveRoot(admin: any) {
  const settings = await admin.from('pcp_integration_settings').select('enabled,drive_folder_id').eq('integration_type', 'google_drive').maybeSingle();
  if (settings.error) throw new Failure('SETTINGS_UNAVAILABLE', 500);
  const folderId = String(settings.data?.drive_folder_id || '');
  if (settings.data?.enabled !== true || !/^[A-Za-z0-9_-]{10,}$/.test(folderId)) throw new Failure('DRIVE_NOT_CONFIGURED', 422);
  return folderId;
}

async function historyFolder(token: string, rootId: string, create: boolean) {
  const q = `${quote(rootId)} in parents and trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='leoflow_kind' and value='replacement_history_folder' }`;
  const found = await (await drive(token, `${DRIVE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&orderBy=createdTime&pageSize=1`)).json();
  if (found.files?.[0] || !create) return found.files?.[0] || null;
  return (await drive(token, `${DRIVE}/files?fields=id,name,webViewLink`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: REPLACEMENT_HISTORY_FOLDER, mimeType: 'application/vnd.google-apps.folder', parents: [rootId],
      appProperties: { leoflow_kind: 'replacement_history_folder' } }) })).json();
}

async function yearFiles(token: string, folderId: string, year: number) {
  const q = `${quote(folderId)} in parents and trashed=false and appProperties has { key='leoflow_kind' and value='replacement_history' } and appProperties has { key='leoflow_year' and value='${year}' }`;
  const result = await (await drive(token, `${DRIVE}/files?q=${encodeURIComponent(q)}&fields=files(${FILE_FIELDS})&orderBy=modifiedTime desc&pageSize=10`)).json();
  return (result.files || []) as any[];
}

const describeFile = (file: any) => file ? { id: file.id, name: file.name, webViewLink: file.webViewLink || null, modifiedTime: file.modifiedTime || null,
  complete: file.appProperties?.leoflow_complete === 'true', rows: Number(file.appProperties?.leoflow_rows ?? NaN) } : null;

async function sha256(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function upload(token: string, { folderId, fileId, name, bytes, properties }: { folderId: string; fileId?: string; name: string; bytes: Uint8Array; properties: Record<string, string> }) {
  const boundary = `leoflow_${crypto.randomUUID()}`;
  const metadata = JSON.stringify(fileId ? { name, appProperties: properties } : { name, parents: [folderId], mimeType: XLSX, appProperties: properties });
  const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${XLSX}\r\n\r\n`);
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
  const url = `${UPLOAD}/files${fileId ? `/${encodeURIComponent(fileId)}` : ''}?uploadType=multipart&fields=${FILE_FIELDS}`;
  return (await drive(token, url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })).json();
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ success: false, error: 'METHOD_NOT_ALLOWED' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    await authorize(admin, request);
    const body = await request.json().catch(() => ({}));
    const current = plantYear();
    if (body.operation === 'status') {
      const requested: unknown[] = Array.isArray(body.years) ? body.years : [current - 1, current];
      const years: number[] = [...new Set(requested.slice(0, 3).map(validYear))];
      const counts = await Promise.all(years.map(year => countYear(admin, year)));
      let folder: any = null, driveStatus = 'connected';
      let files: any[][] = years.map(() => []);
      try {
        const token = await getDriveAccessToken(admin);
        folder = await historyFolder(token, await driveRoot(admin), false);
        if (folder) files = await Promise.all(years.map(year => yearFiles(token, folder.id, year)));
      } catch (error) {
        driveStatus = error instanceof Failure && error.code === 'DRIVE_NOT_CONFIGURED' ? 'not_configured'
          : error instanceof Error && error.message.startsWith('OAUTH_') ? 'connection_required' : 'unavailable';
      }
      return json({ success: true, current_year: current, drive: driveStatus, folder: folder ? { id: folder.id, name: folder.name, webViewLink: folder.webViewLink || null } : null,
        years: years.map((year, index) => ({ year, rows: counts[index], complete_year: year < current, file: describeFile(files[index][0]) })) });
    }
    if (body.operation !== 'backup') return json({ success: false, error: 'OPERATION_NOT_IMPLEMENTED' }, 400);

    const year = validYear(body.year);
    const complete = year < current;
    const { orders, pieces } = await loadYear(admin, year);
    if (!orders.length) return json({ success: true, status: 'empty', year, rows: 0 });
    const generatedAt = new Date().toISOString();
    const workbook = await buildReplacementHistoryWorkbook({ year, orders, pieces, generatedAt, complete });
    const token = await getDriveAccessToken(admin);
    const folder = await historyFolder(token, await driveRoot(admin), true);
    const existing = await yearFiles(token, folder.id, year);
    const properties = { leoflow_kind: 'replacement_history', leoflow_year: String(year), leoflow_complete: String(complete),
      leoflow_rows: String(workbook.rows), leoflow_generated_at: generatedAt };
    const file = await upload(token, { folderId: folder.id, fileId: existing[0]?.id, name: replacementHistoryFileName(year), bytes: workbook.bytes, properties });
    // The copy only counts after the Drive bytes are read back and match.
    const readback = new Uint8Array(await (await drive(token, `${DRIVE}/files/${encodeURIComponent(file.id)}?alt=media`)).arrayBuffer());
    if (readback.length !== workbook.bytes.length || await sha256(readback) !== await sha256(workbook.bytes)) throw new Failure('DRIVE_READBACK_MISMATCH', 502);
    // Two admins opening the page together may both create the year file; keep the newest.
    for (const duplicate of (await yearFiles(token, folder.id, year)).filter(item => item.id !== file.id)) {
      await drive(token, `${DRIVE}/files/${encodeURIComponent(duplicate.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }).catch(() => null);
    }
    return json({ success: true, status: 'saved', year, rows: workbook.rows, completed: workbook.completed, cancelled: workbook.cancelled,
      complete_year: complete, folder: { id: folder.id, name: folder.name, webViewLink: folder.webViewLink || null }, file: describeFile(file) });
  } catch (error) {
    if (error instanceof Failure) return json({ success: false, error: error.code }, error.status);
    const message = error instanceof Error ? error.message : '';
    if (message === 'OAUTH_CONNECTION_REQUIRED' || message === 'OAUTH_CONFIGURATION_REQUIRED' || message === 'OAUTH_CREDENTIAL_STORE_UNAVAILABLE') return json({ success: false, error: 'DRIVE_CONNECTION_REQUIRED' }, 422);
    return json({ success: false, error: 'BACKUP_FAILED' }, 500);
  }
});
