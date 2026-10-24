import { corsHeaders, json, requireAiUser } from '../_shared/aiOperations.ts';
import { copyVerifiedBackup, MAX_DRIVE_BACKUP_BYTES } from '../_shared/driveRetention/verifiedBackup.mjs';

// ----------------------------------------------------------------
// Google Drive integration using OAuth2 user refresh token
// Uses the existing Google Cloud OAuth web client and the limited drive.file scope.
// Secrets needed (Supabase Edge Function secrets):
//   GOOGLE_OAUTH_CLIENT_ID      — use the Playground client or your own
//   GOOGLE_OAUTH_CLIENT_SECRET  — idem
//   GOOGLE_DRIVE_REFRESH_TOKEN  — obtained via OAuth2 Playground
//   GOOGLE_DRIVE_BACKUP_FOLDER_ID — Google Drive folder ID (from folder URL)
// ----------------------------------------------------------------

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const DEFAULT_DRIVE_FOLDER_SEGMENTS = ['Backups AC.Prod', 'Ordens de Produção'];
const DRIVE_FOLDER_ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/;

// ── OAuth2 helpers ──────────────────────────────────────────────

async function getAccessToken(): Promise<string> {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') || '';
  const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') || '';
  const refreshToken = Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN') || '';

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Configure os segredos GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET e GOOGLE_DRIVE_REFRESH_TOKEN no Supabase.',
    );
  }

  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await resp.json();
  if (!resp.ok) {
    throw new Error(
      body.error_description || body.error || 'Falha ao obter token do Google Drive.',
    );
  }
  return body.access_token as string;
}

// ── Drive API helpers ───────────────────────────────────────────

function mimeFromName(fileName: string) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.xlsx'))
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.csv')) return 'text/csv';
  return 'application/octet-stream';
}

function escapeDriveQuery(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

function splitFolderPath(value = '') {
  return String(value || '')
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function extractDriveFolderId(value = '') {
  const input = String(value || '').trim();
  if (!input) return '';

  try {
    const url = new URL(input);
    const folderMatch = url.pathname.match(/\/folders\/([^/?#]+)/);
    const id = folderMatch?.[1] || url.searchParams.get('id') || '';
    if (DRIVE_FOLDER_ID_PATTERN.test(id)) return id;
  } catch {
    // Não é URL, então validamos abaixo como ID direto.
  }

  return DRIVE_FOLDER_ID_PATTERN.test(input) && !/[\\/\s]/.test(input) ? input : '';
}

function resolveConfiguredFolder(setting: Record<string, unknown> = {}) {
  const envFolderId = extractDriveFolderId(Deno.env.get('GOOGLE_DRIVE_BACKUP_FOLDER_ID') || '');
  const rawDriveFolder = String(setting.drive_folder_id || '').trim();
  const rawFolderPath = String(setting.folder_path || '').trim();
  const savedFolderId = extractDriveFolderId(rawDriveFolder);

  if (savedFolderId) {
    return { rootFolderId: savedFolderId, baseSegments: [] as string[] };
  }

  const configuredPaths = [rawDriveFolder, rawFolderPath]
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index);
  const baseSegments = configuredPaths.flatMap(splitFolderPath);

  return {
    rootFolderId: envFolderId || 'root',
    baseSegments: baseSegments.length ? baseSegments : (envFolderId ? [] : DEFAULT_DRIVE_FOLDER_SEGMENTS),
  };
}

function statusFromErrorMessage(message: string) {
  if (message === 'AUTH_REQUIRED') return 401;
  if (message === 'ACCESS_DENIED' || message.includes('Apenas administradores')) return 403;
  if (
    message.includes('Ative a integração') ||
    message.includes('Configure os segredos') ||
    message.includes('Informe o ID')
  ) {
    return 422;
  }
  if (message.includes('Google Drive') || message.includes('oauth') || message.includes('invalid_grant')) {
    return 502;
  }
  return 500;
}

async function driveFetch(token: string, path: string, init: RequestInit = {}) {
  const resp = await fetch(path, {
    ...init,
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const contentType = resp.headers.get('content-type') || '';
  const body = contentType.includes('application/json')
    ? await resp.json()
    : await resp.text();
  if (!resp.ok) {
    throw new Error(body?.error?.message || body?.error || body || 'Erro no Google Drive API.');
  }
  return body;
}

async function resolveRootFolderId(token: string, folderId: string) {
  if (folderId !== 'root') return folderId;
  const about = await driveFetch(token, `${DRIVE_API}/about?fields=rootFolderId`);
  return about.rootFolderId || 'root';
}

async function findDriveFile(
  token: string,
  parentId: string,
  name: string,
  folder = false,
): Promise<{ id: string; name: string; webViewLink?: string } | null> {
  const mimeFilter = folder ? " and mimeType = 'application/vnd.google-apps.folder'" : '';
  const q = `'${escapeDriveQuery(parentId)}' in parents and name = '${escapeDriveQuery(name)}' and trashed = false${mimeFilter}`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`;
  const result = await driveFetch(token, url);
  return result.files?.[0] || null;
}

async function createDriveFolder(token: string, parentId: string, name: string) {
  return driveFetch(token, `${DRIVE_API}/files?fields=id,name,webViewLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
}

async function ensureFolderPath(token: string, rootFolderId: string, segments: string[]) {
  let parentId = rootFolderId;
  const path: string[] = [];
  for (const segment of segments.filter(Boolean)) {
    path.push(segment);
    const existing = await findDriveFile(token, parentId, segment, true);
    parentId = existing?.id || (await createDriveFolder(token, parentId, segment)).id;
  }
  return { folderId: parentId, path: path.join('/') };
}

function concatBytes(parts: Uint8Array[]) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part) => {
    result.set(part, offset);
    offset += part.length;
  });
  return result;
}

async function createDriveFile(
  token: string,
  parentId: string,
  fileName: string,
  bytes: Uint8Array,
) {
  const boundary = `acprod_${crypto.randomUUID()}`;
  const mimeType = mimeFromName(fileName);
  const metadata = JSON.stringify({ name: fileName, parents: [parentId] });
  const encoder = new TextEncoder();
  const body = concatBytes([
    encoder.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    ),
    encoder.encode(`--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    bytes,
    encoder.encode(`\r\n--${boundary}--`),
  ]);
  return driveFetch(
    token,
    `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,name,webViewLink,webContentLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    },
  );
}

async function updateDriveFile(
  token: string,
  fileId: string,
  fileName: string,
  bytes: Uint8Array,
) {
  return driveFetch(
    token,
    `${DRIVE_UPLOAD}/files/${fileId}?uploadType=media&fields=id,name,webViewLink,webContentLink`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': mimeFromName(fileName) },
      body: bytes,
    },
  );
}

async function readDriveBytes(token: string, fileId: string): Promise<Uint8Array> {
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('DRIVE_DOWNLOAD_FAILED');
  if (Number(response.headers.get('content-length')) > MAX_DRIVE_BACKUP_BYTES) throw new Error('BACKUP_TOO_LARGE');
  const reader = response.body!.getReader();
  const parts: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_DRIVE_BACKUP_BYTES) { await reader.cancel(); throw new Error('BACKUP_TOO_LARGE'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  return concatBytes(parts);
}

async function uploadBackupFile(
  token: string,
  rootFolderId: string,
  backupFile: Record<string, unknown>,
  bytes: Uint8Array,
  baseSegments: string[] = [],
) {
  const storagePath = String(backupFile.storage_path || backupFile.file_name || '');
  const segments = storagePath.split('/').filter(Boolean);
  const fileName =
    (backupFile.file_name as string) ||
    segments.at(-1) ||
    `backup-${backupFile.id as string}.json`;
  const folderSegments = [...baseSegments, ...segments.slice(0, -1)];
  const folder = await ensureFolderPath(token, rootFolderId, folderSegments);
  const existing = backupFile.external_file_id
    ? { id: backupFile.external_file_id as string }
    : await findDriveFile(token, folder.folderId, fileName, false);
  const uploaded = existing?.id
    ? await updateDriveFile(token, existing.id, fileName, bytes)
    : await createDriveFile(token, folder.folderId, fileName, bytes);
  return {
    ...uploaded,
    drivePath: [folder.path, fileName].filter(Boolean).join('/'),
  };
}

async function audit(
  admin: ReturnType<typeof import('https://esm.sh/@supabase/supabase-js@2.49.4').createClient>,
  user: { id: string; email?: string },
  profile: { name?: string; email?: string; role?: string },
  action: string,
  metadata: Record<string, unknown>,
) {
  await (admin as any).from('system_audit_logs').insert({
    user_id: user.id,
    user_name: profile.name || user.email,
    user_email: profile.email || user.email,
    user_role: profile.role,
    action,
    entity: 'backup_file',
    method: 'edge_function',
    metadata,
    success: true,
  });
}

// ── Main handler ────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  let admin: any = null;
  let settingId: string | null = null;

  try {
    const auth = await requireAiUser(req, true);
    admin = auth.admin;
    if (auth.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem arquivar backups no Google Drive.');
    }

    const body = await req.json().catch(() => ({}));
    const limit = Math.max(1, Math.min(Number(body.limit || 25), 100));
    const archiveLocal = body.archiveLocal === true;
    if (archiveLocal) return json({ success: false, error: 'A remoção local aguarda a validação do fechamento anual e da autorização permanente do Drive.' }, 422);
    if (!auth.profile.workspace_id) throw new Error('ACCESS_DENIED');

    // Read Google Drive settings from DB
    const { data: setting, error: settingError } = await admin
      .from('pcp_integration_settings')
      .select('*')
      .eq('integration_type', 'google_drive')
      .maybeSingle();
    if (settingError) throw settingError;
    settingId = setting?.id || null;
    if (!setting?.enabled) {
      throw new Error('Ative a integração Google Drive antes de sincronizar.');
    }

    const configuredFolder = resolveConfiguredFolder(setting || {});

    // File IDs come from the sector-scoped catalog, never directly from the caller.
    if (body.operation === 'download') {
      const { data: file, error } = await admin.from('backup_files')
        .select('id,file_name,file_size,external_storage_provider,external_file_id')
        .eq('id', body.backupFileId || '').maybeSingle();
      if (error || !file?.external_file_id || file.external_storage_provider !== 'google_drive') {
        return json({ error: 'BACKUP_NOT_FOUND' }, 404);
      }
      if (Number(file.file_size) > MAX_DRIVE_BACKUP_BYTES) return json({ error: 'BACKUP_TOO_LARGE' }, 422);
      const token = await getAccessToken();
      const bytes = await readDriveBytes(token, file.external_file_id);
      return new Response(bytes, { headers: { ...corsHeaders,
        'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.file_name || 'backup')}`,
      } });
    }
    if (body.operation && body.operation !== 'sync') return json({ error: 'UNKNOWN_OPERATION' }, 400);


    // Query backup files
    let query = admin
      .from('backup_files')
      .select('*')
      .eq('status', 'available')
      .order('generated_at', { ascending: false })
      .limit(limit);
    if (body.backupFileId) query = query.eq('id', body.backupFileId);
    if (body.orderId) query = query.eq('order_id', body.orderId);

    const { data: files, error: filesError } = await query;
    if (filesError) throw filesError;
    if (!files?.length) {
      return json({
        success: true,
        synced: 0,
        archived: 0,
        failed: 0,
        message: 'Nenhum backup local pendente para sincronizar.',
      });
    }

    // Get OAuth2 access token from stored refresh token
    const token = await getAccessToken();
    const rootFolderId = await resolveRootFolderId(token, configuredFolder.rootFolderId);

    const results: Array<Record<string, unknown>> = [];
    for (const file of files) {
      try {
        if (Number(file.file_size) > MAX_DRIVE_BACKUP_BYTES) throw new Error('BACKUP_TOO_LARGE');
        // Download from Supabase Storage
        const { data: blob, error: downloadError } = await admin.storage
          .from('productive-backups')
          .download(file.storage_path);
        if (downloadError) throw downloadError;
        if (blob.size > MAX_DRIVE_BACKUP_BYTES) throw new Error('BACKUP_TOO_LARGE');
        const bytes = new Uint8Array(await blob.arrayBuffer());

        // The local object remains available until the annual archival workflow is validated.
        const uploaded = await copyVerifiedBackup({
          bytes,
          upload: () => uploadBackupFile(token, rootFolderId, file, bytes, configuredFolder.baseSegments),
          readback: (id: string) => readDriveBytes(token, id),
          record: async (verified: any) => {
            const { error } = await admin.from('backup_files').update({
              external_storage_provider: 'google_drive', external_storage_path: verified.drivePath,
              external_file_id: verified.id, external_web_url: verified.webViewLink || null,
              external_synced_at: new Date().toISOString(), external_sync_status: 'synced',
              external_sync_error: null,
            }).eq('id', file.id);
            if (error) throw new Error('BACKUP_CATALOG_SAVE_FAILED');
          },
        });

        results.push({
          id: file.id,
          fileName: file.file_name,
          success: true,
          archived: archiveLocal,
          driveFileId: uploaded.id,
          driveUrl: uploaded.webViewLink || null,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        await admin
          .from('backup_files')
          .update({ external_sync_status: 'error', external_sync_error: message })
          .eq('id', file.id);
        results.push({ id: file.id, fileName: file.file_name, success: false, error: message });
      }
    }

    const synced = results.filter((r) => r.success).length;
    const failed = results.length - synced;

    if (settingId) {
      await admin
        .from('pcp_integration_settings')
        .update({
          last_sync_at: new Date().toISOString(),
          last_sync_status: failed ? 'partial_error' : 'synced',
          last_sync_error: failed ? `${failed} arquivo(s) falharam.` : null,
          last_sync_count: synced,
        })
        .eq('id', settingId);
    }

    await audit(admin, auth.user, auth.profile, 'google_drive_archive_sync', {
      synced,
      failed,
      archiveLocal,
      fileIds: results.map((r) => r.id),
    });

    return json(
      {
        success: failed === 0,
        synced,
        archived: archiveLocal ? synced : 0,
        failed,
        results,
        message: archiveLocal
          ? `${synced} arquivo(s) enviados ao Google Drive e arquivados localmente.`
          : `${synced} arquivo(s) sincronizados com o Google Drive.`,
      },
      failed ? 207 : 200,
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (admin && settingId) {
      await admin
        .from('pcp_integration_settings')
        .update({
          last_sync_at: new Date().toISOString(),
          last_sync_status: 'error',
          last_sync_error: message,
        })
        .eq('id', settingId);
    }
    return json({ success: false, error: message }, statusFromErrorMessage(message));
  }
});
