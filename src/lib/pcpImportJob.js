import { applyPcpLoadWorkbook } from './pcpOrderLoadService';
import { productionRetentionUntil } from '../../supabase/functions/_shared/productionRetention.mjs';
import { supabase } from './supabaseClient';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';
import { savePcpImages } from './pcpImageService';
import { getFileProcessingCapabilities } from './fileProcessingService';
import { runDurablePcpFileJob } from './pcpDurableFileJob';
import { pcpRequestRolledBack, retryPcpRequest } from './pcpImportRetry';

  const getFileExtension = (fileName = '') => {
    const ext = String(fileName).split('.').pop()?.toLowerCase();
    return ext && ext !== fileName ? ext : 'bin';
  };

  const getContentType = (file) => {
    if (file?.type) return file.type;
    const ext = getFileExtension(file?.name);
    const contentTypes = {
      csv: 'text/csv',
      html: 'text/html',
      htm: 'text/html',
      txt: 'text/plain',
      tsv: 'text/tab-separated-values',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xml: 'application/xml',
    };
    return contentTypes[ext] || 'application/octet-stream';
  };

  const safeStorageSegment = (value, fallback = 'sem-identificacao') => {
    const clean = String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    return clean || fallback;
  };

  const buildOriginalFileStoragePath = (file, preview) => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const lotOrOrder = safeStorageSegment(
      preview?.order_code || preview?.general_lot_code || file?.name,
      'pcp'
    );
    const uniqueId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const fileName = safeStorageSegment(file?.name, `pcp-original.${getFileExtension(file?.name)}`);
    return `${year}/${month}/${lotOrOrder}/${uniqueId}/${fileName}`;
  };

  const archiveOriginalFile = async (file, preview) => {
    const storagePath = buildOriginalFileStoragePath(file, preview);
    const { error } = await supabase.storage
      .from('productive-backups')
      .upload(storagePath, file, {
        contentType: getContentType(file),
        upsert: false,
      });

    if (error) {
      throw new Error(`Falha ao salvar o arquivo original no Storage: ${error.message}`);
    }

    return {
      storagePath,
      retentionUntil: productionRetentionUntil(),
    };
  };


const stop = () => Object.assign(new Error('Importação pausada. Os blocos confirmados foram preservados; retome para continuar.'), { code: 'PCP_IMPORT_PAUSED' });
function assertScope(scope) {
  const current = sectorRuntime.snapshot();
  if (scope.sectorId !== 'legacy' && (!current.enabled || !current.context || current.context.id !== scope.sectorId
      || current.context.generation !== scope.generation || current.context.accountId !== scope.accountId)) {
    throw Object.assign(new Error('A sessão ou o setor mudou. Valide o acesso e retome a importação; os blocos confirmados foram preservados.'), { code: 'SECTOR_CONTEXT_CHANGED' });
  }
}

/** Sequential RPCs intentionally outlive the route. Replaying an unacknowledged
 * block reuses the same batch/row/piece IDs supported by commit_pcp_import. */
export async function runPcpImportJob({ items, images, scope, onCheckpoint, shouldPause, onImagesSaved = () => {}, onProgress = () => {}, onLotsReady = () => {} }) {
  assertScope(scope);
  const guard = sectorRuntime.beginLocalWrite();
  const imageJobs = [], pendingImageJobs = new Set();
  const reportProgress = value => {
    try { onProgress(value); }
    catch { /* A disposed progress view cannot abort confirmed production. */ }
  };
  const checkWrite = () => {
    if (shouldPause()) throw stop();
    assertScope(scope);
  };
  let imageLane = Promise.resolve(), imageError, jobError, csvFinished = false, csvProgress, activeImageProgress;
  const mergeImageProgress = () => {
    if (!activeImageProgress) return csvProgress;
    if (csvFinished || csvProgress?.currentFileIndex === activeImageProgress.currentFileIndex) return activeImageProgress;
    return { ...csvProgress, backgroundImages: true, imagePhase: activeImageProgress.imagePhase,
      imagesProcessed: activeImageProgress.imagesProcessed, imagesTotal: activeImageProgress.imagesTotal,
      imagesUploaded: activeImageProgress.imagesUploaded, imagesAnalyzed: activeImageProgress.imagesAnalyzed,
      imagesCurrentFileName: activeImageProgress.currentFileName, imagesCurrentFileIndex: activeImageProgress.currentFileIndex };
  };
  const queueImages = (item, index, batchId) => {
    const task = imageLane.then(async () => {
      assertScope(scope);
      if (shouldPause()) throw stop();
      // Only confirmed production can enter this independent lane. Image RPCs
      // set values within this batch; the next CSV still commits sequentially.
      if (!item.preview.committed) throw new Error('Confirme a produção deste lote antes de enviar as imagens.');
      const preview = item.preview;
      const imageProgress = counts => {
        activeImageProgress = { currentFileIndex: index + 1, totalFiles: items.length, currentFileName: item.file.name,
          processed: Number(preview.processed_rows || 0), total: preview.validRows.length,
          phase: 'images', imagePhase: counts.phase || 'upload', imagesProcessed: counts.completed, imagesTotal: counts.total,
          imagesUploaded: counts.uploaded, imagesAnalyzed: counts.analyzed };
        return mergeImageProgress();
      };
      await onCheckpoint(imageProgress({ completed: 0, total: images.length, uploaded: 0, analyzed: 0 }));
      let interrupted;
      try {
        preview.image_upload_result = await savePcpImages(batchId, preview.validRows, images, counts => reportProgress(imageProgress(counts)), {
          assertCurrent: () => { assertScope(scope); if (shouldPause()) throw stop(); },
        });
      } catch (error) {
        preview.image_upload_result = { saved: 0, unchanged: 0, failures: [{ name: 'Imagens', message: error.message }] };
        if (['SECTOR_CONTEXT_CHANGED', 'PCP_IMPORT_PAUSED'].includes(error.code)) interrupted = error;
      }
      preview.image_upload_complete = preview.image_upload_result.failures.length === 0;
      await onCheckpoint(mergeImageProgress());
      activeImageProgress = null;
      if (!csvFinished && csvProgress) reportProgress(csvProgress);
      if (preview.image_upload_result.saved + preview.image_upload_result.unchanged > 0) {
        void Promise.resolve().then(() => onImagesSaved(batchId)).catch(error => console.warn('Imagens salvas; atualização do histórico pendente.', error));
      }
      if (interrupted) throw interrupted;
    });
    imageLane = task.catch(error => { imageError ||= error; });
    imageJobs.push(task); pendingImageJobs.add(task);
    task.then(() => pendingImageJobs.delete(task), () => pendingImageJobs.delete(task));
  };
  try {
    const userRes = await supabase.auth.getUser();
    if (userRes.error || !userRes.data.user || userRes.data.user.id !== scope.accountId) throw new Error('Entre novamente na mesma conta para retomar a importação.');
    const capabilities = await getFileProcessingCapabilities(scope.sectorId);
    for (let index = 0; index < items.length; index++) {
      // One image batch may run while the next CSV commits. Bound the queue to
      // one running and one waiting image batch, with no additional commit RPC.
      if (pendingImageJobs.size >= 2) await Promise.race(pendingImageJobs);
      if (imageError) throw imageError;
      if (shouldPause()) throw stop();
      assertScope(scope);
      const item = items[index], preview = item.preview, file = item.file;
      const progress = () => ({ currentFileIndex: index + 1, totalFiles: items.length, currentFileName: file.name,
        processed: Number(preview.processed_rows || 0), total: preview.validRows.length });
      const checkpointCsv = (extra = {}) => { csvProgress = { ...progress(), ...extra }; return onCheckpoint(mergeImageProgress()); };
      const reportCsv = extra => { csvProgress = { ...progress(), ...extra }; reportProgress(mergeImageProgress()); };
      await checkpointCsv();
      try {
        let batchId = preview.import_batch_id;
        if (!batchId && preview.batch_creation_uncertain && preview.raw_xml_storage_path) {
          // A lost create response must never create a second batch. The path
          // belongs to this account and this persisted original file only.
          const found = await supabase.from('promob_import_batches').select('id,raw_xml_storage_path,status,total_parts')
            .eq('raw_xml_storage_path', preview.raw_xml_storage_path).eq('imported_by', scope.accountId).limit(2);
          if (found.error) throw found.error;
          if (found.data?.length === 1) {
            batchId = found.data[0].id;
            preview.import_batch_id = batchId;
          } else if (found.data?.length !== 0 || preview.import_error !== 'canceling statement due to statement timeout') {
            throw new Error('A criação do lote ainda não foi confirmada. Confira o Histórico antes de tentar novamente; nenhum lote duplicado foi criado.');
          }
          // Older versions classified the exact Postgres rollback message as uncertain.
          preview.batch_creation_uncertain = false;
          await checkpointCsv();
        }
        if (batchId) {
          const existing = await supabase.from('promob_import_batches').select('id,status,total_parts,raw_xml_storage_path,retention_until').eq('id', batchId).maybeSingle();
          if (existing.error) throw existing.error;
          if (!existing.data || existing.data.status === 'cancelled') throw new Error('A importação foi excluída, cancelada ou deixou de estar acessível. Ela não será recriada automaticamente.');
          if (existing.data.raw_xml_storage_path !== preview.raw_xml_storage_path) throw new Error('O arquivo original deste lote diverge da retomada salva. Nenhuma peça adicional foi enviada.');
          if (['imported', 'completed', 'processed'].includes(existing.data.status)) {
            if (Number(existing.data.total_parts) !== preview.validRows.length) throw new Error('O total do lote concluído diverge do arquivo salvo. Confira o Histórico antes de retomar.');
            preview.committed = true; preview.processed_rows = preview.validRows.length;
            await checkpointCsv();
          }
        }
        if (!preview.committed) {
          checkWrite();
          if (!preview.raw_xml_storage_path) {
            reportCsv({ phase: 'archiving' });
            const archived = await archiveOriginalFile(file, preview);
            preview.raw_xml_storage_path = archived.storagePath; preview.retention_until = archived.retentionUntil;
            await checkpointCsv();
          }
          if (!batchId) {
            const created = await retryPcpRequest(async () => {
              preview.batch_creation_uncertain = true;
              await checkpointCsv({ phase: 'registering' });
              try { checkWrite(); }
              catch (error) {
                preview.batch_creation_uncertain = false; // The request was never sent.
                throw error;
              }
              const response = await supabase.rpc('create_pcp_import_batch', { p_file: {
                file_name: file.name, general_lot_code: preview.general_lot_code || file.name.replace(/\.[^.]+$/, ''),
                file_size: file.size, source_format: file.name.split('.').pop()?.toLowerCase() || 'xlsx',
                total_lines: preview.total_lines, valid_lines: preview.valid_lines, raw_xml_storage_path: preview.raw_xml_storage_path,
              } });
              if (!response.error) return response;
              // A conclusive validation/authorization response rolled back the
              // create transaction. Network errors/5xx remain uncertain and are
              // reconciled by original-path + actor before another create.
              if (pcpRequestRolledBack(response.error)
                || /^(22|23|42)/.test(String(response.error.code || ''))
                || ['P0008','P0009'].includes(response.error.code)
                || [400,401,403,404,409,422].includes(response.status)) {
                preview.batch_creation_uncertain = false;
                await checkpointCsv({ phase: 'registering' });
              }
              throw response.error;
            }, { canRetry: pcpRequestRolledBack, check: checkWrite,
              onRetry: () => reportCsv({ phase: 'retrying' }) });
            if (!created.data?.id) throw new Error('O servidor não confirmou a criação do lote. Confira o Histórico antes de retomar.');
            batchId = created.data.id; preview.import_batch_id = batchId; preview.batch_creation_uncertain = false;
            await checkpointCsv();
          }
          if (preview.rework && !preview.rework_registered) {
            // O vínculo com o lote original vem antes da primeira peça: é ele que libera a etiqueta repetida.
            const { kind, suffix, original_lot: originalLot, reason } = preview.rework;
            await retryPcpRequest(async () => {
              const response = await supabase.rpc('register_pcp_rework_batch_v1', {
                p_batch_id: batchId, p_kind: kind, p_suffix: suffix, p_original_lot: originalLot, p_reason: reason || null,
              });
              if (response.error) throw response.error;
              return response;
            }, { canRetry: pcpRequestRolledBack, check: checkWrite,
              onRetry: () => reportCsv({ phase: 'retrying' }) });
            preview.rework_registered = true;
            await checkpointCsv();
          }
          const acknowledged = Number(preview.processed_rows || 0);
          if (!Number.isInteger(acknowledged) || acknowledged < 0 || acknowledged > preview.validRows.length) throw new Error('O progresso salvo é inválido. Nenhum bloco foi enviado.');
          if (preview.durable_job_id || capabilities.pcp === true && acknowledged === 0) {
            await runDurablePcpFileJob({ item, batchId, sectorId: scope.sectorId, shouldPause,
              assertCurrent: () => assertScope(scope), checkpoint: checkpointCsv,
              onProgress: reportCsv });
          } else {
          // Keep the existing bounded sequential chunks; never finalize a partial file.
          for (let offset = Number(preview.processed_rows || 0); offset < preview.validRows.length; offset += 50) {
            const rows = preview.validRows.slice(offset, offset + 50);
            const committed = await retryPcpRequest(async () => {
              const response = await supabase.rpc('commit_pcp_import', {
                p_batch_id: batchId, p_order_code: preview.order_code, p_lot_code: preview.lot_code,
                p_customer: preview.customer, p_project_name: preview.project_name,
                p_mapping_profile: 'pcp_promob_semicolon_v2', p_mapping_version: 2, p_rows: rows,
                p_finalize: offset + rows.length === preview.validRows.length,
              });
              if (response.error) throw response.error;
              return response;
            }, { canRetry: pcpRequestRolledBack, check: checkWrite,
              onRetry: () => reportCsv({ phase: 'retrying' }) });
            if (committed.data?.success !== true || committed.data.batch_id !== batchId
              || committed.data.finalized !== (offset + rows.length === preview.validRows.length)
              || Number(committed.data.rows_imported) < offset + rows.length) throw new Error('O servidor não confirmou o bloco; a retomada reutilizará o mesmo lote e as mesmas linhas.');
            preview.processed_rows = offset + rows.length;
            if (preview.processed_rows === preview.validRows.length) preview.committed = true;
            preview.import_error = null;
            await checkpointCsv();
          }
          }
        }
        if (images.length && !preview.image_upload_complete) queueImages(item, index, batchId);
        if (preview.loadRows?.length && !preview.load_upload_complete) {
          checkWrite();
          await applyPcpLoadWorkbook(batchId, preview.general_lot_code, preview.loadRows);
          preview.load_upload_complete = true;
          await checkpointCsv();
        }
      } catch (error) {
        preview.import_error = error.message;
        await checkpointCsv();
        throw error;
      }
    }
  } catch (error) { jobError = error; }
  finally {
    csvFinished = true;
    if (activeImageProgress) reportProgress(mergeImageProgress());
    // Navigation only unsubscribes the UI. Never release ownership or finish a
    // failed/paused job while an image upload can still commit in the background.
    await Promise.allSettled(imageJobs);
    if (csvProgress) reportProgress(csvProgress);
    guard.finish();
  }
  // Produção já confirmada e a escrita liberada: a Capacidade prepara o lote sem segurar a importação.
  const ready = items.filter(item => item.preview.committed && item.preview.import_batch_id).map(item => item.preview.import_batch_id);
  if (ready.length) void Promise.resolve().then(() => onLotsReady(ready)).catch(() => {});
  if (jobError) throw jobError;
  if (imageError) throw imageError;
}


