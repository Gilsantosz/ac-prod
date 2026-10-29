import { createPcpImportSession } from './pcpImportSession';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';

const sessions = new Map();
const savePcpImages = async (...args) => (await import('./pcpImageService')).savePcpImages(...args);
export async function runPcpImageUploadJob({ items, images, scope, onProgress, onCheckpoint, shouldPause, onImagesSaved = () => {} }) {
  const assertCurrent = () => {
    const current = sectorRuntime.snapshot();
    if (scope.sectorId !== 'legacy' && (!current.enabled || current.context?.id !== scope.sectorId
      || current.context?.generation !== scope.generation || current.context?.accountId !== scope.accountId)) {
      throw Object.assign(new Error('A conta ou o setor mudou. Retome o envio no acesso correto.'), { code:'SECTOR_CONTEXT_CHANGED' });
    }
    if (shouldPause()) throw Object.assign(new Error('Envio de imagens pausado. Os arquivos confirmados foram preservados.'), { code:'PCP_IMPORT_PAUSED' });
  };
  for (const item of items) {
    assertCurrent();
    const counts = value => ({ phase:'images',currentFileIndex:1,totalFiles:1,currentFileName:item.file.name,
      processed:0,total:item.preview.validRows.length,imagePhase:value.phase||'upload',imagesProcessed:value.completed,imagesTotal:value.total,imagesUploaded:value.uploaded,imagesAnalyzed:value.analyzed });
    await onCheckpoint(counts({completed:0,total:images.length}));
    item.preview.image_upload_result = await savePcpImages(item.preview.import_batch_id,item.preview.validRows,images,
      value=>onProgress(counts(value)),{assertCurrent});
    item.preview.image_upload_complete=item.preview.image_upload_result.failures.length===0;
    await onCheckpoint();
    if(item.preview.image_upload_result.saved+item.preview.image_upload_result.unchanged>0)
      void Promise.resolve().then(() => onImagesSaved(item.preview.import_batch_id)).catch(()=>{});
  }
}
export function getPcpImageUploadSession(accountId,sectorId) {
  const key=JSON.stringify(['images',accountId||'',sectorId||'']);
  if(!sessions.has(key)) sessions.set(key,createPcpImportSession(key,{execute:runPcpImageUploadJob,resetOnComplete:true}));
  return sessions.get(key);
}

