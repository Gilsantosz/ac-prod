import { supabase } from '@/lib/supabaseClient';

const MESSAGES = {
  DRIVE_NOT_CONFIGURED: 'Configure a pasta do Google Drive em Downloads e Backups para salvar o histórico.',
  DRIVE_CONNECTION_REQUIRED: 'Reconecte o Google Drive em Downloads e Backups para salvar o histórico.',
  DRIVE_API_FAILED: 'O Google Drive não respondeu. Tente novamente em alguns minutos.',
  DRIVE_READBACK_MISMATCH: 'A cópia no Drive não conferiu com a planilha gerada. Tente novamente.',
  ACCESS_DENIED: 'Somente administradores e gerentes salvam o histórico no Drive.',
  AUTH_REQUIRED: 'Entre novamente para salvar o histórico no Drive.',
  INVALID_YEAR: 'Ano do histórico inválido.',
  FUNCTION_UNAVAILABLE: 'O backup no Drive fica disponível depois da próxima publicação do servidor (à noite, fora do turno).',
};

async function invoke(body) {
  const { data, error } = await supabase.functions.invoke('replacement-history-backup', { body });
  if (error) {
    const status = error.context?.status;
    let code = status === 404 ? 'FUNCTION_UNAVAILABLE' : null;
    if (!code && typeof error.context?.json === 'function') {
      try { code = (await (typeof error.context.clone === 'function' ? error.context.clone() : error.context).json())?.error || null; } catch { code = null; }
    }
    const failure = new Error(MESSAGES[code] || 'Não foi possível consultar o backup do histórico no Drive.');
    failure.code = code || 'BACKUP_FAILED';
    throw failure;
  }
  if (!data?.success) {
    const failure = new Error(MESSAGES[data?.error] || 'Não foi possível consultar o backup do histórico no Drive.');
    failure.code = data?.error || 'BACKUP_FAILED';
    throw failure;
  }
  return data;
}

export const getReplacementHistoryBackupStatus = years => invoke({ operation: 'status', years });
export const backupReplacementHistory = year => invoke({ operation: 'backup', year });

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Which year the page saves on its own: the closed year until a complete copy
 * exists, then the current year once a week, so Drive always holds the year
 * before its count restarts in January.
 */
export function replacementBackupDue(status, now = Date.now()) {
  if (!status?.years?.length || status.drive !== 'connected') return null;
  const closed = status.years.find(entry => entry.complete_year && entry.rows > 0 && entry.file?.complete !== true);
  if (closed) return closed.year;
  const current = status.years.find(entry => !entry.complete_year && entry.rows > 0);
  if (!current) return null;
  const saved = Date.parse(current.file?.modifiedTime || '');
  return !Number.isFinite(saved) || now - saved > WEEK_MS ? current.year : null;
}
