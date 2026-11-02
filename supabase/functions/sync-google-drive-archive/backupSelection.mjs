// A verified Drive copy is complete only when its provider, file ID and sync
// status agree. Incomplete metadata and failed copies remain retryable.
export const PENDING_DRIVE_BACKUP_FILTER = [
  'external_storage_provider.is.null',
  'external_storage_provider.neq.google_drive',
  'external_file_id.is.null',
  'external_file_id.eq.""',
  'external_sync_status.is.null',
  'external_sync_status.neq.synced',
].join(',');

export function buildBackupSyncQuery(client, { limit, backupFileId, orderId } = {}) {
  let query = client.from('backup_files').select('*').eq('status', 'available');
  // An explicit file request keeps the existing ability to copy that file
  // again. Ordinary batches advance past copies already verified on Drive.
  if (!backupFileId) query = query.or(PENDING_DRIVE_BACKUP_FILTER);
  if (backupFileId) query = query.eq('id', backupFileId);
  if (orderId) query = query.eq('order_id', orderId);
  return query.order('generated_at', { ascending: false })
    .order('id', { ascending: false }).limit(limit);
}
