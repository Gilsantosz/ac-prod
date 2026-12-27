import {auditDateRange} from './auditDateRange.mjs';
import {supabase} from '@/lib/supabaseClient';
import {getWorkspaceContext} from '@/lib/sectorWorkspaceRuntime.mjs';
import {systemLogSearchFilter} from './auditLogPresentation';
export const SYSTEM_LOG_PAGE_SIZE=50;
export const INTEGRITY_LOG_PAGE_SIZE=100;
export const safeAuditSearch=value=>String(value||'').trim().replace(/[,()%]/g,' ').replace(/\s+/g,' ');
export async function readAuditQuery(query,signal) {
  const before=getWorkspaceContext();
  if(!before?.id)throw new Error('Selecione um setor para consultar os logs.');
  if(signal?.aborted)throw new DOMException('Consulta cancelada.','AbortError');
  // The SDK also retries GETs independently of React Query. Keep one attempt
  // per user action and bound an unavailable connection to this screen.
  const controller=new AbortController();let expired=false;
  const onAbort=()=>controller.abort();
  signal?.addEventListener('abort',onAbort,{once:true});
  const timer=setTimeout(()=>{expired=true;controller.abort();},12000);
  let result;
  try { result=await query.retry(false).abortSignal(controller.signal); }
  finally {clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
  const {data,error}=result;
  const after=getWorkspaceContext();
  if(signal?.aborted)throw new DOMException('Consulta cancelada.','AbortError');
  if(expired)throw new Error('A consulta dos logs demorou além do esperado. Tente atualizar ou reduza o período.');
  if(before.id!==after?.id || before.generation!==after?.generation)throw new Error('O setor mudou. Consulte os logs novamente.');
  if(error)throw new Error(error.code==='42501'?'Você não tem permissão para consultar estes logs neste setor.':'Não foi possível carregar os logs. Confira a conexão e tente novamente.');
  return data;
}
export async function readSystemLogsPage({search='',action='',success='',dateFrom='',dateTo='',page=0,ascending=false,signal}={}) {
  let query=supabase.from('system_audit_logs').select('id,created_at,user_id,user_name,user_email,action,entity,entity_label,success')
    .order('created_at',{ascending}).order('id',{ascending}).range(page*SYSTEM_LOG_PAGE_SIZE,(page+1)*SYSTEM_LOG_PAGE_SIZE);
  if(action)query=query.eq('action',action);
  if(success!=='')query=query.eq('success',success==='true');
  const bounds=auditDateRange(dateFrom,dateTo);
  if(bounds.start)query=query.gte('created_at',bounds.start);
  if(bounds.end)query=query.lt('created_at',bounds.end);
  const filter=systemLogSearchFilter(search);
  if(filter)query=query.or(filter);
  const rows=await readAuditQuery(query,signal);
  if(!Array.isArray(rows))throw new Error('O servidor não confirmou a página de logs.');
  return {rows:rows.slice(0,SYSTEM_LOG_PAGE_SIZE),hasMore:rows.length>SYSTEM_LOG_PAGE_SIZE};
}
export async function readSystemLogDetails(id,signal) {
  return readAuditQuery(supabase.from('system_audit_logs').select('id,page,ip_address,device_id,error_message,old_value,new_value,metadata').eq('id',id).maybeSingle(),signal);
}
export async function readIntegrityLogsPage({lot='',piece='',status='all',dateFrom='',dateTo='',page=0,ascending=false,signal}={}) {
  let query=supabase.from('production_collection_events').select('id,processed_at,created_at,date,lot_code,piece_code,raw_value,cell_name,operator_name,shift,result_status,status,reader_type,error_message')
    .order('created_at',{ascending}).order('id',{ascending}).range(page*INTEGRITY_LOG_PAGE_SIZE,(page+1)*INTEGRITY_LOG_PAGE_SIZE);
  if(lot.trim())query=query.ilike('lot_code',`%${lot.trim()}%`);
  const pieceTerm=safeAuditSearch(piece);
  if(pieceTerm)query=query.or(`piece_code.ilike.%${pieceTerm}%,raw_value.ilike.%${pieceTerm}%`);
  if(status!=='all')query=query.eq('result_status',status);
  if(dateFrom)query=query.gte('date',dateFrom);
  if(dateTo)query=query.lte('date',dateTo);
  const rows=await readAuditQuery(query,signal);
  if(!Array.isArray(rows))throw new Error('O servidor não confirmou a página de leituras.');
  return {rows:rows.slice(0,INTEGRITY_LOG_PAGE_SIZE),hasMore:rows.length>INTEGRITY_LOG_PAGE_SIZE};
}
