import { getWorkspaceContext } from './sectorWorkspaceRuntime.mjs';

export const durableFileProcessingRequested = () => import.meta.env.VITE_DURABLE_FILE_JOBS_V1 === 'true';
const assertScope = (sectorId, generation) => {
 const context = getWorkspaceContext();
 if (!sectorId || context?.id !== sectorId || context.generation !== generation) {
  throw Object.assign(new Error('O setor mudou. O recibo do trabalho permanece salvo no servidor.'), {code:'SECTOR_CONTEXT_CHANGED'});
 }
};
async function request(name, payload, sectorId) {
 const generation = getWorkspaceContext()?.generation;
 assertScope(sectorId, generation);
 const {supabase} = await import('./supabaseClient');
 const {data,error,status} = await supabase.rpc(name,payload);
 assertScope(sectorId,generation);
 if(error) throw Object.assign(new Error(error.message || 'Não foi possível consultar o recibo do trabalho.'), {code:error.code,status:error.status || status});
 if(!data || typeof data!=='object' || Array.isArray(data)) throw new Error('O servidor não confirmou o recibo do trabalho.');
 return data;
}
export function getFileProcessingCapabilities(sectorId) {
 if(!durableFileProcessingRequested()) return Promise.resolve({contract_version:1,external:false,pcp:false});
 return request('file_processing_capabilities_v1',{},sectorId);
}
export const queueExternalPackaging = (importId,confirmation,sectorId) => request('queue_external_packaging_v1',{p_import_id:importId,p_confirmation:confirmation},sectorId);
export const queueExternalPackagingPreview = (payload,sectorId) => request('queue_external_packaging_preview_v1',payload,sectorId);
export const getFileJob = (jobId,sectorId) => request('get_file_job_v1',{p_job_id:jobId},sectorId);
export const stopFileJob = (jobId,sectorId) => request('stop_file_job_v1',{p_job_id:jobId},sectorId);
export const resumeFileJob = (jobId,sectorId) => request('resume_file_job_v1',{p_job_id:jobId},sectorId);
export const listPcpFileJobs = (sectorId,batchId=null) => request('list_pcp_file_jobs_v1',{p_batch_id:batchId,p_limit:20},sectorId);
export const beginPcpFileJob = (batchId,hash,fileBytes,total,metadata,sectorId) => request('begin_pcp_file_job_v1',{
 p_batch_id:batchId,p_file_hash:hash,p_file_bytes:fileBytes,p_rows:total,p_metadata:metadata,
},sectorId);
export const stagePcpFileJobPart = (jobId,kind,part,base64,rows,sectorId) => request('stage_pcp_file_job_part_v1',{
 p_job_id:jobId,p_kind:kind,p_part:part,p_base64:base64,p_rows:rows,
},sectorId);
export const stagePcpFileJobRowsBatch = (jobId, firstPart, parts, sectorId) => request('stage_pcp_file_job_rows_batch_v1', {
 p_job_id: jobId, p_first_part: firstPart, p_parts: parts,
}, sectorId);
export const acceptPcpFileJob = (jobId,sectorId) => request('accept_pcp_file_job_v1',{p_job_id:jobId},sectorId);
export const fileJobPending = job => Boolean(job && ['receiving','queued','validating','processing','waiting_pcp','recoverable'].includes(job.state));
export const fileJobStateLabel = job => job?.kind==='external_preview' && job?.state==='completed' ? 'Prévia pronta para revisão' : ({receiving:'Transferência incompleta',queued:'Na fila',validating:'Validando a composição atual',
 processing:'Processando no servidor',waiting_pcp:'Aguardando conclusão do PCP',recoverable:'Aguardando nova tentativa',completed:'Concluído',
 conflict:'Conflito: revisar composição',stopped:'Interrompido: efeitos confirmados preservados',failed:'Falha: revisão necessária'}[job?.state] || 'Consultando trabalho');

