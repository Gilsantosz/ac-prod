import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.106.2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function safePathPart(value: unknown) {
  return String(value || 'lote')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'lote';
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

async function gzip(bytes: Uint8Array) {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array) {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const COUNTED_SECTIONS = [
  'pieces',
  'stage_readings',
  'collection_events',
  'production_entries',
  'production_events',
  'lot_step_events',
  'production_lot_items',
  'legacy_lot_items',
  'routes',
  'tags',
  'occurrences',
  'replacement_orders',
  'rework_orders',
];

function getRowCounts(payload: Record<string, unknown>) {
  return Object.fromEntries(
    COUNTED_SECTIONS.map((section) => [
      section,
      Array.isArray(payload[section]) ? payload[section].length : 0,
    ]),
  );
}

function equalCounts(
  expected: Record<string, number>,
  actual: Record<string, number>,
) {
  return COUNTED_SECTIONS.every(
    (section) => Number(expected[section] || 0) === Number(actual[section] || 0),
  );
}

async function getDriveAccessToken() {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') || '';
  const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') || '';
  const refreshToken = Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN') || '';
  if (!clientId || !clientSecret || !refreshToken) return null;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) {
    throw new Error(
      body.error_description || body.error || 'Falha ao autenticar no Google Drive.',
    );
  }
  return String(body.access_token);
}

async function deleteDriveFile(accessToken: string, fileId: string) {
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!response.ok && response.status !== 404) {
    const message = await response.text();
    throw new Error(message || `Google Drive respondeu ${response.status}.`);
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ success: false, error: 'Método inválido.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ success: false, error: 'Configuração do Supabase ausente.' }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = await request.json().catch(() => ({}));
    const cronSecret = request.headers.get('x-cron-secret') || '';
    const authorization = request.headers.get('Authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '');

    if (cronSecret) {
      const { data: validSecret, error: secretError } = await admin
        .rpc('verify_archive_cron_secret', { p_secret: cronSecret });
      if (secretError || validSecret !== true) {
        throw new Error('Chamada de arquivamento não autorizada.');
      }
    } else {
      if (!token || token === serviceRoleKey) {
        throw new Error('Autenticação administrativa necessária.');
      }
      const { data: authData, error: authError } = await admin.auth.getUser(token);
      if (authError || !authData.user) throw new Error('Sessão inválida ou expirada.');

      const { data: profile } = await admin
        .from('profiles')
        .select('role,active')
        .eq('id', authData.user.id)
        .maybeSingle();
      if (
        !profile
        || profile.active === false
        || !['admin', 'manager'].includes(profile.role)
      ) {
        throw new Error('Apenas administração e gestão podem executar o arquivamento.');
      }
    }

    const limit = Math.min(Math.max(Number(body.limit || 5), 1), 20);
    const purge = body.purge !== false;
    const expire = body.expire !== false;
    const archiveAudit = body.audit !== false;
    const lockToken = crypto.randomUUID();
    const results: Array<Record<string, unknown>> = [];

    await admin.rpc('enqueue_production_archive_jobs', {
      p_limit: Math.max(limit * 4, 20),
    });

    const { data: jobs, error: claimError } = await admin.rpc(
      'claim_production_archive_jobs',
      { p_limit: limit, p_lock_token: lockToken },
    );
    if (claimError) throw claimError;

    for (const job of jobs || []) {
      try {
        const { data: payload, error: payloadError } = await admin.rpc(
          'archive_production_lot_payload',
          { p_lot_id: job.lot_id },
        );
        if (payloadError) throw payloadError;
        if (!payload?.lot?.id) throw new Error('Snapshot do lote não foi gerado.');

        const rawBytes = encoder.encode(JSON.stringify(payload));
        const expectedHash = await sha256(rawBytes);
        const expectedCounts = getRowCounts(payload);
        const compressed = await gzip(rawBytes);
        const closedAt = new Date(payload.lot.closed_at || new Date().toISOString());
        const year = closedAt.getUTCFullYear();
        const month = String(closedAt.getUTCMonth() + 1).padStart(2, '0');
        const fileName = `${safePathPart(payload.lot.lot_code)}-${job.lot_id}.json.gz`;
        const storagePath = `${year}/${month}/${fileName}`;

        const { error: uploadError } = await admin.storage
          .from('production-archive')
          .upload(storagePath, compressed, {
            contentType: 'application/gzip',
            upsert: true,
          });
        if (uploadError) throw uploadError;

        // Readback obrigatório: o banco só é purgado após provar que o objeto
        // baixado reconstrói exatamente o conteúdo enviado.
        const { data: storedBlob, error: downloadError } = await admin.storage
          .from('production-archive')
          .download(storagePath);
        if (downloadError || !storedBlob) throw downloadError || new Error('Readback vazio.');

        const storedCompressed = new Uint8Array(await storedBlob.arrayBuffer());
        const restoredBytes = await gunzip(storedCompressed);
        const restoredHash = await sha256(restoredBytes);
        const restoredPayload = JSON.parse(decoder.decode(restoredBytes));
        const restoredCounts = getRowCounts(restoredPayload);

        if (restoredHash !== expectedHash || !equalCounts(expectedCounts, restoredCounts)) {
          throw new Error('Falha na verificação de hash ou contagem do arquivo histórico.');
        }

        const { data: completion, error: completionError } = await admin.rpc(
          'complete_production_archive_job',
          {
            p_job_id: job.id,
            p_lock_token: lockToken,
            p_storage_path: storagePath,
            p_sha256: expectedHash,
            p_object_size_bytes: storedCompressed.byteLength,
            p_row_counts: expectedCounts,
            p_purge: purge,
          },
        );
        if (completionError) throw completionError;

        results.push({
          jobId: job.id,
          lotId: job.lot_id,
          success: true,
          storagePath,
          sha256: expectedHash,
          rowCounts: expectedCounts,
          purged: purge,
          completion,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await admin.rpc('fail_production_archive_job', {
          p_job_id: job.id,
          p_lock_token: lockToken,
          p_error: message,
        });
        results.push({
          jobId: job.id,
          lotId: job.lot_id,
          success: false,
          error: message,
        });
      }
    }

    let auditResult: Record<string, unknown> | null = null;
    if (archiveAudit) {
      const auditCutoff = new Date(
        Date.now() - 90 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const { data: auditLogs, error: auditReadError } = await admin
        .from('system_audit_logs')
        .select('*')
        .lte('created_at', auditCutoff)
        .order('created_at', { ascending: true })
        .limit(2_000);
      if (auditReadError) throw auditReadError;

      if (auditLogs?.length) {
        const periodStart = auditLogs[0].created_at;
        const periodEnd = auditLogs.at(-1).created_at;
        const auditPayload = {
          schema_version: 1,
          type: 'system_audit_logs',
          generated_at: new Date().toISOString(),
          period_start: periodStart,
          period_end: periodEnd,
          logs: auditLogs,
        };
        const rawBytes = encoder.encode(JSON.stringify(auditPayload));
        const expectedHash = await sha256(rawBytes);
        const compressed = await gzip(rawBytes);
        const firstDate = new Date(periodStart);
        const year = firstDate.getUTCFullYear();
        const month = String(firstDate.getUTCMonth() + 1).padStart(2, '0');
        const storagePath =
          `audit/${year}/${month}/audit-${safePathPart(periodStart)}-${crypto.randomUUID()}.json.gz`;

        const { error: uploadError } = await admin.storage
          .from('production-archive')
          .upload(storagePath, compressed, {
            contentType: 'application/gzip',
            upsert: false,
          });
        if (uploadError) throw uploadError;

        const { data: storedBlob, error: downloadError } = await admin.storage
          .from('production-archive')
          .download(storagePath);
        if (downloadError || !storedBlob) throw downloadError || new Error('Readback da auditoria vazio.');

        const storedCompressed = new Uint8Array(await storedBlob.arrayBuffer());
        const restoredBytes = await gunzip(storedCompressed);
        const restoredHash = await sha256(restoredBytes);
        const restoredPayload = JSON.parse(decoder.decode(restoredBytes));
        if (
          restoredHash !== expectedHash
          || !Array.isArray(restoredPayload.logs)
          || restoredPayload.logs.length !== auditLogs.length
        ) {
          throw new Error('Falha na verificação do arquivo de auditoria.');
        }

        const { data: completedAudit, error: completeAuditError } = await admin.rpc(
          'complete_audit_archive_batch',
          {
            p_log_ids: auditLogs.map((log) => log.id),
            p_storage_path: storagePath,
            p_sha256: expectedHash,
            p_object_size_bytes: storedCompressed.byteLength,
            p_period_start: periodStart,
            p_period_end: periodEnd,
          },
        );
        if (completeAuditError) throw completeAuditError;

        auditResult = {
          success: true,
          storagePath,
          sha256: expectedHash,
          rowCount: auditLogs.length,
          completion: completedAudit,
        };
      }
    }

    const expirationResults: Array<Record<string, unknown>> = [];
    if (expire) {
      const now = new Date().toISOString();
      const { data: expiredArchives, error: archiveExpiryError } = await admin
        .from('production_archive_manifests')
        .select('id,storage_bucket,storage_path,retention_until')
        .lte('retention_until', now)
        .is('deleted_at', null)
        .eq('legal_hold', false)
        .limit(100);
      if (archiveExpiryError) throw archiveExpiryError;

      for (const manifest of expiredArchives || []) {
        try {
          const { error: removeError } = await admin.storage
            .from(manifest.storage_bucket)
            .remove([manifest.storage_path]);
          if (removeError) throw removeError;

          await admin
            .from('production_archive_manifests')
            .update({
              status: 'expired',
              deleted_at: now,
              deletion_tombstone: {
                deleted_at: now,
                storage_path: manifest.storage_path,
                reason: 'retention_36_months',
              },
              updated_at: now,
            })
            .eq('id', manifest.id);

          expirationResults.push({ type: 'production_archive', id: manifest.id, success: true });
        } catch (error) {
          expirationResults.push({
            type: 'production_archive',
            id: manifest.id,
            success: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const { data: expiredAuditArchives, error: auditExpiryError } = await admin
        .from('audit_archive_manifests')
        .select('id,storage_bucket,storage_path,retention_until')
        .lte('retention_until', now)
        .is('deleted_at', null)
        .eq('legal_hold', false)
        .limit(100);
      if (auditExpiryError) throw auditExpiryError;

      for (const manifest of expiredAuditArchives || []) {
        try {
          const { error: removeError } = await admin.storage
            .from(manifest.storage_bucket)
            .remove([manifest.storage_path]);
          if (removeError) throw removeError;

          await admin
            .from('audit_archive_manifests')
            .update({
              status: 'expired',
              deleted_at: now,
              deletion_tombstone: {
                deleted_at: now,
                storage_path: manifest.storage_path,
                reason: 'retention_36_months',
              },
              updated_at: now,
            })
            .eq('id', manifest.id);

          expirationResults.push({ type: 'audit_archive', id: manifest.id, success: true });
        } catch (error) {
          expirationResults.push({
            type: 'audit_archive',
            id: manifest.id,
            success: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const { data: expiredBackups, error: backupExpiryError } = await admin
        .from('backup_files')
        .select('id,storage_path,external_file_id')
        .lte('expires_at', now)
        .neq('status', 'expired')
        .limit(100);
      if (backupExpiryError) throw backupExpiryError;

      let driveToken: string | null | undefined;
      for (const backup of expiredBackups || []) {
        try {
          if (backup.storage_path) {
            const { error: removeError } = await admin.storage
              .from('productive-backups')
              .remove([backup.storage_path]);
            if (removeError) throw removeError;
          }

          if (backup.external_file_id) {
            if (driveToken === undefined) driveToken = await getDriveAccessToken();
            if (!driveToken) {
              throw new Error('Cópia externa existe, mas o Google Drive não está configurado para exclusão.');
            }
            await deleteDriveFile(driveToken, backup.external_file_id);
          }

          await admin
            .from('backup_files')
            .update({
              status: 'expired',
              external_sync_error: null,
            })
            .eq('id', backup.id);

          expirationResults.push({ type: 'productive_backup', id: backup.id, success: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await admin
            .from('backup_files')
            .update({
              external_sync_status: 'error',
              external_sync_error: message,
            })
            .eq('id', backup.id);
          expirationResults.push({
            type: 'productive_backup',
            id: backup.id,
            success: false,
            error: message,
          });
        }
      }
    }

    const succeeded = results.filter((result) => result.success).length;
    const failed = results.length - succeeded;
    return jsonResponse(
      {
        success: failed === 0,
        claimed: results.length,
        archived: succeeded,
        failed,
        results,
        audit: auditResult,
        expirations: expirationResults,
      },
      failed ? 207 : 200,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('autoriz') || message.includes('Sessão') ? 401 : 500;
    return jsonResponse({ success: false, error: message }, status);
  }
});
