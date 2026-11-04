import { auditDateRange } from './auditDateRange.mjs';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export const BACKUP_PAGE_SIZE = 25;

export function backupSearchTerm(value) {
  return String(value || '').replace(/[,%()*"\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function formatBackupSize(value) {
  const bytes = Math.max(0, Number(value) || 0);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = bytes ? Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1) : 0;
  return `${(bytes / 1024 ** index).toLocaleString('pt-BR', { maximumFractionDigits: index ? 2 : 0 })} ${units[index]}`;
}

// An empty, aliased embed filters the relation without removing its display data.
// PostgREST does not accept related column names in a top-level OR expression.
export async function readBackupFilesPage({ search = '', type = '', date = '', status = '', ascending = false, page = 0, signal } = {}) {
  const scope = getWorkspaceContext();
  if (!scope) throw new Error('Selecione um setor para consultar os arquivos.');
  const term = backupSearchTerm(search);
  const index = Math.max(0, Number.isInteger(page) ? page : 0);
  let query = supabase.from('backup_files').select(
    '*,production_orders(order_code,customer_name),production_lots(lot_code)' + (term ? ',matched_order:production_orders()' : ''),
    { count: 'exact' },
  ).order('generated_at', { ascending }).order('id', { ascending })
    .range(index * BACKUP_PAGE_SIZE, (index + 1) * BACKUP_PAGE_SIZE - 1);
  if (date) {
    const { start, end } = auditDateRange(date, date);
    query = query.gte('generated_at', start).lt('generated_at', end);
  }
  if (status) query = query.eq('status', status);
  if (type) query = query.eq('file_type', type);
  if (term) {
    query = query.or(`order_code.ilike.%${term}%,customer_name.ilike.%${term}%`, { referencedTable: 'matched_order' })
      .or(`file_name.ilike.%${term}%,matched_order.not.is.null`);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
  try {
    const { data, count, error } = await query.retry(false).abortSignal(controller.signal);
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    if (timedOut) throw new Error('A consulta demorou além do esperado. Tente atualizar os arquivos.');
    if (getWorkspaceContext() !== scope) throw workspaceError();
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Não foi possível confirmar a lista de arquivos.');
    return { rows: data, total: Number.isFinite(count) ? count : null, hasMore: Number.isFinite(count) ? (index + 1) * BACKUP_PAGE_SIZE < count : data.length === BACKUP_PAGE_SIZE };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export function googleDriveFileUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['drive.google.com', 'docs.google.com'].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}
