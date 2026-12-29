export const PCP_RESUMABLE_STATUSES = new Set(['pending', 'parsed', 'error']);

/** Read the original from the same authorized batch, rather than creating a
 * second import after an older page lost its in-memory progress. The caller
 * must still review the file and explicitly start the idempotent replay. */
export async function loadPcpImportForResume(client, batchId, scope, assertCurrent = () => {}) {
  if (!scope?.accountId || !scope.sectorId || scope.generation == null || !batchId) throw new Error('Valide a conta e o setor antes de retomar.');
  assertCurrent();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
  const { data: batch, error } = await client.from('promob_import_batches')
    .select('id,file_name,general_lot_code,status,raw_xml_storage_path,retention_until')
    .eq('id', batchId).maybeSingle().abortSignal(controller.signal);
  assertCurrent();
  if (error) throw error;
  if (!batch || batch.id !== batchId || !PCP_RESUMABLE_STATUSES.has(batch.status)) throw new Error('O lote foi concluído, cancelado, excluído ou deixou de estar acessível. Atualize o Histórico.');
  if (!batch.raw_xml_storage_path || !batch.file_name) throw new Error('O arquivo original desta importação não está disponível para retomada. Nenhum novo lote foi criado.');
  const downloaded = await client.storage.from('productive-backups').download(batch.raw_xml_storage_path, {}, { signal: controller.signal });
  assertCurrent();
  if (downloaded.error) throw downloaded.error;
  if (!(downloaded.data instanceof Blob)) throw new Error('O servidor não confirmou o arquivo original para retomada.');
  return {
    file: new File([downloaded.data], batch.file_name, { type: downloaded.data.type }),
    import: { batchId, rawXmlStoragePath: batch.raw_xml_storage_path, retentionUntil: batch.retention_until,
      ...(batch.general_lot_code ? { generalLotCode: batch.general_lot_code } : {}),
      accountId: scope.accountId, sectorId: scope.sectorId, generation: scope.generation },
  };
  } finally { clearTimeout(timer); }
}
