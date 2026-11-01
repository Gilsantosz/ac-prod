import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { durableFileProcessingRequested, fileJobPending, fileJobStateLabel, listPcpFileJobs, resumeFileJob, stopFileJob } from '@/lib/fileProcessingService';
const ExternalPackagingPanel=lazy(()=>import('../consultation/ExternalPackagingPanel'));
const transientReadCodes=new Set(['57014','55P03','40P01','40001','PGRST000','PGRST001','PGRST002','PGRST003','NETWORK_ERROR','FETCH_ERROR','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EAI_AGAIN']);
const retryableRead=failure=>{
 const code=String(failure?.code||'').toUpperCase(),status=Number(failure?.status);
 if(failure?.name==='AbortError'||['42501','SECTOR_CONTEXT_CHANGED','AUTH_CONTEXT_CHANGED','AUTH_SCOPE_CHANGED','SESSION_CHANGED','LOGGED_OUT','ABORTED','REQUEST_ABORTED'].includes(code)||status===401||status===403)return false;
 return transientReadCodes.has(code)||status===0||status===408||status===429||status>=500&&status<=599||failure?.name==='TypeError'||failure?.name==='TimeoutError';
};

/** Discover accepted work from another device without replaying local uploads. */
export default function PcpServerJobs({scope,busy=false,currentReceipt=null}) {
 const [jobs,setJobs]=useState([]),[error,setError]=useState(''),[version,setVersion]=useState(0),[stopping,setStopping]=useState(null),[writing,setWriting]=useState(false);
 const key=JSON.stringify([scope.accountId,scope.sectorId,scope.generation]);
 const [reviewingBatch,setReviewingBatch]=useState(null);
 const current=useRef(key);current.current=key;
 const enabled=durableFileProcessingRequested() && scope.sectorId!=='legacy' && Boolean(scope.accountId && scope.sectorId);
 useEffect(()=>{
  setJobs([]);setError('');setStopping(null);setReviewingBatch(null);
  if(!enabled || busy)return;
  let cancelled=false,timer,failures=0;
  const load=async()=>{
   try {
    const result=await listPcpFileJobs(scope.sectorId);
    if(cancelled || current.current!==key)return;
    if(!Array.isArray(result.jobs))throw new Error('O servidor não confirmou a relação de trabalhos.');
    failures=0;setJobs(result.jobs);setError('');
    if(result.jobs.some(fileJobPending))timer=setTimeout(load,2000+Math.floor(Math.random()*1000));
   } catch(failure) {
    if(cancelled||current.current!==key)return;
    failures+=1;const retry=retryableRead(failure)&&failures<=4;
    setError(`${failure.message}${retry?' Nova tentativa de consulta em breve.':''}`);
    if(retry)timer=setTimeout(load,Math.min(8000,1000*2**(failures-1))+Math.floor(Math.random()*250));
   }
  };
  void load();return()=>{cancelled=true;clearTimeout(timer);};
 },[enabled,busy,key,scope.sectorId,version]);
 const act=async(job,stop=false)=>{
  if(writing)return;
  const operationScope=key;setWriting(true);setError('');
  try {
   const receipt=await (stop?stopFileJob:resumeFileJob)(job.job_id,scope.sectorId);
   if(current.current!==operationScope)return;
   setJobs(previous=>previous.map(item=>item.job_id===receipt.job_id?receipt:item));setStopping(null);setVersion(value=>value+1);
  } catch(failure) {if(current.current===operationScope)setError(failure.message);}
  finally {if(current.current===operationScope)setWriting(false);}
 };
 const visibleJobs=busy&&currentReceipt?.sector_id===scope.sectorId?[currentReceipt]:jobs;
 if(!enabled || !visibleJobs.length && !error)return null;
 return <section aria-label="Trabalhos PCP no servidor" className="space-y-3 rounded-2xl border border-border bg-card p-4">
  <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">Trabalhos PCP no servidor</h4><Button size="sm" variant="outline" disabled={writing} onClick={()=>setVersion(value=>value+1)}>Atualizar trabalhos</Button></div>
  <p className="text-xs text-muted-foreground">Os trabalhos aceitos continuam após fechar a página. Imagens ainda locais precisam do aparelho que iniciou o envio.</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <ul className="space-y-2">{visibleJobs.map(job=><li key={job.job_id} data-file-job-id={job.job_id} data-file-job-state={job.state} data-file-job-processed={job.processed} data-file-job-total={job.total} data-file-job-accepted-at={job.accepted_at ?? undefined} data-file-job-phase={job.phase} data-file-job-execution-token={job.execution_token} data-file-job-updated-at={job.updated_at ?? undefined} data-file-job-completed-at={job.completed_at ?? undefined} className="space-y-2 rounded-xl border border-border p-3 text-sm">
   <div className="flex flex-wrap items-center justify-between gap-2"><strong className="break-all">{job.file_name}{job.lot_code?` · lote ${job.lot_code}`:''}</strong><span>{fileJobStateLabel(job)}</span></div>
   <p role="status">{Number(job.processed||0).toLocaleString('pt-BR')} / {Number(job.total||0).toLocaleString('pt-BR')} peças confirmadas.{!job.durable&&' Transferência incompleta: retome com o mesmo arquivo original.'}</p>
   {job.error&&<p className="text-sm text-muted-foreground">{job.error}</p>}
   <div className="flex flex-wrap gap-2">{(job.state==='failed'&&['55P03','40P01','57014'].includes(job.error_code)||job.state==='stopped'&&job.error_code==='42501')&&<Button size="sm" variant="outline" disabled={writing} onClick={()=>act(job)}>Retomar no servidor</Button>}
   <Button size="sm" variant="outline" disabled={writing} onClick={()=>setReviewingBatch(previous=>previous===job.batch_id?null:job.batch_id)}>Enviar relatório de faltantes</Button>
   {!['completed','stopped'].includes(job.state)&&<Button size="sm" variant="outline" disabled={writing} onClick={()=>setStopping(job)}>Interromper restante</Button>}</div>
  </li>)}</ul>
  {reviewingBatch&&<Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Carregando conciliação de faltantes…</p>}><ExternalPackagingPanel batchId={reviewingBatch} sectorId={scope.sectorId} lightweight /></Suspense>}
  <Dialog open={Boolean(stopping)} onOpenChange={open=>{if(!writing&&!open)setStopping(null);}}><DialogContent><DialogHeader>
   <DialogTitle>Interromper o restante deste arquivo?</DialogTitle><DialogDescription>{stopping?.file_name} · {stopping?.processed||0} / {stopping?.total||0} peças confirmadas. Os efeitos confirmados, o original e o histórico serão preservados. A interrupção impede os próximos blocos.</DialogDescription>
  </DialogHeader><DialogFooter><Button variant="outline" disabled={writing} onClick={()=>setStopping(null)}>Continuar processamento</Button><Button disabled={writing} onClick={()=>act(stopping,true)}>Confirmar interrupção</Button></DialogFooter></DialogContent></Dialog>
 </section>;
}
