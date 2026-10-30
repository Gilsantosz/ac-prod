import { acceptPcpFileJob, beginPcpFileJob, fileJobPending, getFileJob, stagePcpFileJobPart, resumeFileJob } from './fileProcessingService';

const ORIGINAL_PART_BYTES = 262144;
const toBase64 = bytes => {
 let text = '';
 for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
 return btoa(text);
};
const digest = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');

/** The receipt is accepted only after original bytes and normalized staging are
 * verified on the server. From that point this loop observes; it never commits
 * production. Losing this browser does not stop the canonical SQL consumer. */
export async function runDurablePcpFileJob({ item, batchId, sectorId, assertCurrent, shouldPause, checkpoint,
 api = {begin:beginPcpFileJob,stage:stagePcpFileJobPart,accept:acceptPcpFileJob,get:getFileJob,resume:resumeFileJob},
 wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)) }) {
 const {file,preview} = item;
 const current = () => {
  assertCurrent();
  if (shouldPause()) throw Object.assign(new Error(preview.durable_receipt?.durable
   ? 'Acompanhamento pausado. O trabalho aceito continua no servidor; as imagens ainda locais exigem este navegador.'
   : 'Transferência incompleta. Reselecione o mesmo arquivo para retomar; nenhum trabalho durável foi aceito.'), {code:'PCP_IMPORT_PAUSED'});
 };
 current();
 let receipt = preview.durable_job_id ? await api.get(preview.durable_job_id,sectorId) : null;
 // This function starts only from an explicit user start/resume action. A new
 // terminal failure observed later in the loop never triggers this recovery.
 if (receipt && api.resume && (receipt.state==='failed' && ['55P03','40P01','57014'].includes(receipt.error_code)
  || receipt.state==='stopped' && receipt.error_code==='42501')) receipt=await api.resume(receipt.job_id,sectorId);
 if (!receipt || receipt.state === 'receiving') {
  const original = new Uint8Array(await file.arrayBuffer());
  current();
  const hash = await digest(original);
  if(preview.durable_file_hash && preview.durable_file_hash !== hash) throw new Error('O arquivo selecionado diverge do hash da transferência salva. Reselecione o original.');
  preview.durable_file_hash = hash;
  if(!receipt) {
   receipt = await api.begin(batchId,hash,file.size,preview.validRows.length,{
    order_code:preview.order_code,lot_code:preview.lot_code,customer:preview.customer,project_name:preview.project_name,
   },sectorId);
   if(!receipt.job_id || receipt.kind!=='pcp' || receipt.batch_id!==batchId) throw new Error('O servidor não confirmou a transferência do mesmo lote.');
   preview.durable_job_id=receipt.job_id;preview.durable_receipt=receipt;
   await checkpoint({phase:'receiving',durable:false,serverState:receipt.state});
  }
  if(receipt.state==='receiving') {
   for(let offset=0,part=0;offset<original.length;offset+=ORIGINAL_PART_BYTES,part++) {
    current();
    await api.stage(receipt.job_id,'original',part,toBase64(original.subarray(offset,offset+ORIGINAL_PART_BYTES)),null,sectorId);
   }
   for(let offset=0,part=0;offset<preview.validRows.length;offset+=50,part++) {
    current();
    await api.stage(receipt.job_id,'rows',part,null,preview.validRows.slice(offset,offset+50),sectorId);
   }
   current();
   receipt=await api.accept(receipt.job_id,sectorId);
   if(receipt.durable!==true) throw new Error('O servidor ainda não confirmou todos os bytes e a composição. A transferência permanece incompleta.');
  }
 }
 for (;;) {
  current();
  if(receipt.job_id!==preview.durable_job_id || receipt.kind!=='pcp' || receipt.batch_id!==batchId
   || !Number.isSafeInteger(receipt.processed) || receipt.processed<Number(preview.processed_rows||0)
   || receipt.total!==preview.validRows.length || receipt.processed>receipt.total) throw new Error('O recibo do servidor diverge do lote ou do progresso salvo. Consulte o histórico.');
  preview.durable_receipt=receipt;preview.processed_rows=receipt.processed;
  if(receipt.state==='completed') {
   if(receipt.processed!==receipt.total) throw new Error('O servidor não confirmou a composição integral.');
   preview.committed=true;preview.import_error=null;
   await checkpoint({phase:'server',durable:true,serverState:receipt.state});
   return receipt;
  }
  await checkpoint({phase:'server',durable:receipt.durable===true,serverState:receipt.state});
  if(!fileJobPending(receipt)) throw Object.assign(new Error(receipt.error || 'O trabalho precisa de revisão. Efeitos confirmados foram preservados.'),{code:receipt.error_code||'PCP_FILE_JOB_REVIEW'});
  await wait(2000+Math.floor(Math.random()*1000));
  current();
  receipt=await api.get(receipt.job_id,sectorId);
 }
}
