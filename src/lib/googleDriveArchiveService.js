import { supabase } from '@/lib/supabaseClient';

const DEFAULT_SETTING = {
  integration_type: 'google_drive',
  enabled: false,
  folder_path: 'Backups Leo Flow / Ordens de Produção',
  drive_folder_id: '',
  last_sync_at: null,
  last_sync_status: null,
  last_sync_error: null,
  last_sync_count: 0,
};
const DRIVE_FOLDER_ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/;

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

function normalizeDriveFolderInput(value = '') {
  const input = String(value || '').trim();
  const folderId = extractDriveFolderId(input);
  return {
    folderId,
    folderPath: folderId ? '' : input,
  };
}

async function getFunctionErrorMessage(error, fallback) {
  const context = error?.context;
  if (context && typeof context.json === 'function') {
    try {
      const body = await (typeof context.clone === 'function' ? context.clone() : context).json();
      if (body?.error) return body.error;
      if (body?.message) return body.message;
    } catch {
      // Mantém fallback abaixo quando a resposta não possui JSON legível.
    }
  }
  return error?.message || fallback;
}

export async function fetchGoogleDriveArchiveStatus() {
  const countFiles = () => supabase.from('backup_files').select('id', { count: 'exact', head: true });
  const results = await Promise.all([
    supabase.from('pcp_integration_settings')
      .select('id,integration_type,enabled,folder_path,drive_folder_id,last_sync_at,last_sync_status,last_sync_error,last_sync_count')
      .eq('integration_type', 'google_drive').maybeSingle(),
    supabase.from('backup_files').select('*').order('generated_at', { ascending: false }).order('id', { ascending: false }).limit(8),
    countFiles(),
    countFiles().eq('status', 'available'),
    countFiles().eq('external_storage_provider', 'google_drive').neq('status', 'archived')
      .or('external_sync_status.eq.synced,external_sync_status.is.null'),
    countFiles().eq('external_storage_provider', 'google_drive').eq('status', 'archived'),
    countFiles().eq('external_sync_status', 'error'),
    countFiles().or('external_storage_provider.is.null,external_storage_provider.neq.google_drive,external_sync_status.eq.pending'),
  ]);
  for (const result of results) if (result.error) throw result.error;
  const [setting, latest, ...counts] = results;
  if (counts.some(result => !Number.isFinite(result.count))) throw new Error('Não foi possível confirmar os totais de arquivos.');
  const [total, available, synced, archived, error, pending] = counts.map(result => result.count);
  return {
    setting: setting.data || DEFAULT_SETTING,
    totals: { total, available, synced, archived, error, pending },
    latestFiles: latest.data || [],
  };
}

export async function saveGoogleDriveArchiveSettings(values = {}) {
  const normalizedFolder = normalizeDriveFolderInput(values.driveFolderId || values.folderPath);
  const payload = {
    enabled: values.enabled === true,
    folder_path: normalizedFolder.folderPath || null,
    drive_folder_id: normalizedFolder.folderId || null,
    updated_at: new Date().toISOString(),
  };
  const legacyPayload = {
    enabled: payload.enabled,
    folder_path: payload.folder_path,
    updated_at: payload.updated_at,
  };

  const { data: existing, error: lookupError } = await supabase
    .from('pcp_integration_settings')
    .select('id')
    .eq('integration_type', 'google_drive')
    .maybeSingle();
  if (lookupError) throw lookupError;

  let result = existing?.id
    ? await supabase.from('pcp_integration_settings').update(payload).eq('id', existing.id).select('*').single()
    : await supabase.from('pcp_integration_settings').insert({ integration_type: 'google_drive', ...payload }).select('*').single();

  if (result.error?.message?.includes('drive_folder_id') || result.error?.message?.includes('schema cache')) {
    result = existing?.id
      ? await supabase.from('pcp_integration_settings').update(legacyPayload).eq('id', existing.id).select('*').single()
      : await supabase.from('pcp_integration_settings').insert({ integration_type: 'google_drive', ...legacyPayload }).select('*').single();
  }

  if (result.error) throw result.error;
  return result.data;
}

export async function syncGoogleDriveArchive({ archiveLocal = false, limit = 25 } = {}) {
  const { data, error } = await supabase.functions.invoke('sync-google-drive-archive', {
    body: { archiveLocal, limit },
  });
  if (error) {
    throw new Error(await getFunctionErrorMessage(error, 'Falha ao sincronizar com o Google Drive.'));
  }
  if (!data?.success && !data?.synced) {
    throw new Error(data?.error || data?.message || 'Falha ao sincronizar com o Google Drive.');
  }
  return data;
}

export async function downloadGoogleDriveBackup(backupFileId) {
  const { data, error } = await supabase.functions.invoke('sync-google-drive-archive', {
    body: { operation: 'download', backupFileId },
  });
  if (error) throw new Error(await getFunctionErrorMessage(error, 'Falha ao recuperar o arquivo do Drive.'));
  if (!(data instanceof Blob)) throw new Error(data?.error || 'Arquivo do Drive indisponível.');
  return data;
}

export async function connectGoogleDriveArchive() {
  const { data, error } = await supabase.functions.invoke('drive-production-retention', { body: { operation: 'begin_oauth' } });
  if (error || !data?.success) throw new Error(await getFunctionErrorMessage(error, 'Falha ao iniciar a conexão com o Drive.'));
  const url = new URL(data.url);
  if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth'
    || url.searchParams.get('scope') !== 'https://www.googleapis.com/auth/drive.file') throw new Error('Destino OAuth inválido.');
  return url.href;
}
