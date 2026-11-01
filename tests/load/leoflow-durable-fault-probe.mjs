import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {CAPACITY_PROJECT_REF,assertCapacityFixtureTarget} from './leoflow-capacity-auth-fixture.mjs';
import {createSession} from './leoflow-load-core.mjs';
import {makeSyntheticFiles} from './leoflow-synthetic-files.mjs';

// Tiny, isolated staging corpus. It exercises only real Auth/Storage/public
// RPCs. Owner-side fault injection is separately reviewed SQL; this client has
// no admin key and never writes physical pieces or fabricated JWT claims.
const {values}=parseArgs({options:{directory:{type:'string'},'public-key-file':{type:'string'},output:{type:'string'},action:{type:'string'},case:{type:'string'},'second-author':{type:'boolean',default:false}}});
assertCapacityFixtureTarget(process.env.LEOFLOW_CAPACITY_FAULT_TARGET);
const directory=resolve(values.directory||''),output=resolve(values.output||'');
if(!directory.startsWith('/private/tmp/')||!output.startsWith('/private/tmp/'))throw new Error('Private staging paths required.');
if(!['provision','inspect','preview','confirm','resume','stop','cross-sector','legacy-denied','read-mes','permission-denied','confirm-drop-ack','discover'].includes(values.action)||!['nominal','revocation','lease'].includes(values.case))throw new Error('Explicit fault case/action required.');
const app=JSON.parse(await readFile(join(directory,'app-manifest.json'),'utf8'));
assertCapacityFixtureTarget(app.project_ref);
const accountFile=join(directory,'accounts.private.json');if((await stat(accountFile)).mode&0o077)throw new Error('Unsafe account permissions.');
const accounts=JSON.parse(await readFile(accountFile,'utf8')),key=JSON.parse(await readFile(values['public-key-file'],'utf8'));
if(key.project_ref!==CAPACITY_PROJECT_REF||!key.publishable_key?.startsWith('sb_publishable_'))throw new Error('Staging public key identity mismatch.');
const previous=values.action==='provision'?null:JSON.parse(await readFile(join(output,values.case+'.json'),'utf8'));
const alias=values.action==='provision'||values.action==='discover'||['inspect','resume'].includes(values.action)&&!previous.external_job_id?'pcp-4':values['second-author']?'csv-3':'csv-4';
const actor=app.actors.find(item=>item.alias===alias);
if(!actor||actor.sectorId!==app.sectors.find(item=>item.letter==='B')?.id)throw new Error('Reserved synthetic actor scope mismatch.');
const origin=`https://${CAPACITY_PROJECT_REF}.supabase.co`;
const session=await createSession({origin,key:key.publishable_key,credential:accounts[alias],sectorId:actor.sectorId});
const operations=[];
const request=async(path,body,{raw=false,sectorId=actor.sectorId,expected=200,method='POST',discardBody=false}={})=>{
 const started=performance.now();const response=await fetch(origin+path,{method,redirect:'error',signal:AbortSignal.timeout(25000),headers:{apikey:key.publishable_key,Authorization:`Bearer ${session.accessToken}`,'x-client-info':`acprod-workspace/1/${sectorId}`,'Content-Type':raw?'text/tab-separated-values':'application/json'},...(method==='GET'?{}:{body:raw?body:JSON.stringify(body)})});
 const data=discardBody&&response.ok?(await response.body?.cancel(),{discarded:true}):await response.json();operations.push({path,status:response.status,elapsed_ms:Math.round(performance.now()-started),error_code:response.ok?null:data.code??null,...(discardBody?{receipt_body_discarded:true}:{})});
 if(expected==='failure'?response.ok:response.status!==expected)throw Object.assign(new Error('Staging fault probe request rejected'),{status:response.status,code:data.code??null,operations});
 return data;
};
const rpc=(name,body,extra)=>request('/rest/v1/rpc/'+name,body,extra);
let state;
try{
 if(values.action==='provision'){
  await mkdir(output,{recursive:true,mode:0o700});
  const runTag=`${app.run_tag}-fault-${values.case}`;
  const generated=makeSyntheticFiles({runTag,volume:1000,version:10});
  const bytes=Buffer.from(generated.pcp.toString().split('\r\n').slice(0,6).join('\r\n')+'\r\n');
  const rows=generated.normalized.slice(0,6),hash=createHash('sha256').update(bytes).digest('hex'),requestId=randomUUID();
  const filePath=`${app.run_tag}/fault-${values.case}/${requestId}/composition.tsv`;
  const statePath=join(output,values.case+'.json');
  state={format:'leoflow-durable-fault-probe-v1',project_ref:CAPACITY_PROJECT_REF,run_tag:app.run_tag,case:values.case,sector_id:actor.sectorId,pcp_actor:actor.id,csv_actor:app.actors.find(item=>item.alias==='csv-4').id,original_sha256:hash,original_bytes:bytes.length,lot_code:generated.generalLotCode,order_code:generated.orderCode,volume:6,original_path:filePath,operations:[],production_writes:false};
  await writeFile(statePath,JSON.stringify(state,null,2)+'\n',{mode:0o600,flag:'wx'});
  await request('/storage/v1/object/productive-backups/'+filePath,bytes,{raw:true});
  const batch=await rpc('create_pcp_import_batch',{p_file:{file_name:`durable-fault-${values.case}.tsv`,general_lot_code:generated.generalLotCode,file_size:bytes.length,source_format:'tsv',total_lines:6,valid_lines:6,raw_xml_storage_path:filePath}});state.batch_id=batch.id;
  await writeFile(statePath,JSON.stringify(state,null,2)+'\n',{mode:0o600});
  const job=await rpc('begin_pcp_file_job_v1',{p_batch_id:batch.id,p_file_hash:hash,p_file_bytes:bytes.length,p_rows:6,p_metadata:{order_code:generated.orderCode,lot_code:generated.generalLotCode,customer:'ST',project_name:'S'}});state.pcp_job_id=job.job_id;
  await rpc('stage_pcp_file_job_part_v1',{p_job_id:job.job_id,p_kind:'original',p_part:0,p_base64:bytes.toString('base64'),p_rows:null});
  await rpc('stage_pcp_file_job_part_v1',{p_job_id:job.job_id,p_kind:'rows',p_part:0,p_base64:null,p_rows:rows});
  state.accept_receipt=await rpc('accept_pcp_file_job_v1',{p_job_id:job.job_id});
  if(state.accept_receipt.durable!==true||state.accept_receipt.processed!==0)throw new Error('Original/staging not accepted before consumer effect.');
  const source=Buffer.from(generated.csvs.all_missing.bytes.toString().split('\r\n').slice(0,2).join('\r\n')+'\r\n');
  state.csv={file_name:`durable-fault-${values.case}.csv`,base64:source.toString('base64'),mapping:generated.csvs.all_missing.mapping,file_hash:createHash('sha256').update(source).digest('hex'),expected_missing:1};
  state.client_exit_at=new Date().toISOString();
 }else{
  state=JSON.parse(await readFile(join(output,values.case+'.json'),'utf8'));
  if(state.project_ref!==CAPACITY_PROJECT_REF||state.run_tag!==app.run_tag||state.sector_id!==actor.sectorId)throw new Error('Saved fault scope mismatch.');
  if(values.action==='discover'){
   const discovered=await rpc('list_pcp_file_jobs_v1',{p_batch_id:null,p_limit:20});
   if(!Array.isArray(discovered.jobs)||!discovered.jobs.some(job=>job.job_id===state.pcp_job_id)||discovered.jobs.some(job=>Object.hasOwn(job,'original_bytes')))throw new Error('Another-device discovery did not preserve account scope/metadata-only contract.');
   state.other_session_discovery={known_job_present:true,metadata_only:true,returned_jobs:discovered.jobs.length};
  }else if(values.action==='inspect'){
   // Observer is a newly authenticated process, not the original uploading tab.
   if(state.external_job_id)state.external_status=await rpc('get_file_job_v1',{p_job_id:state.external_job_id});
   else state.pcp_status=await rpc('get_file_job_v1',{p_job_id:state.pcp_job_id});
  }else if(values.action==='preview'){
   const preview=await rpc('preview_external_packaging_v1',{p_batch_id:state.batch_id,p_file_name:state.csv.file_name,p_file_base64:state.csv.base64,p_mapping:state.csv.mapping});
   if(preview.can_apply!==true)throw Object.assign(new Error('Canonical preview is not applicable'),{status:preview.state,code:preview.validation?.code});
   state.preview_id=preview.id;state.preview_fingerprint=preview.fingerprint;
  }else if(values.action==='confirm-drop-ack'){
   await rpc('queue_external_packaging_v1',{p_import_id:state.preview_id,p_confirmation:state.lot_code},{discardBody:true});
   const metadata=await rpc('get_external_packaging_status_v2',{p_batch_id:state.batch_id,p_offset:0});
   const receipt=metadata.latest?.id===state.preview_id?metadata.latest.execution:null;
   if(!receipt?.job_id||receipt.durable!==true||receipt.kind!=='external')throw new Error('Lost receipt could not be reconciled from batch status.');
   const repeated=await rpc('queue_external_packaging_v1',{p_import_id:state.preview_id,p_confirmation:state.lot_code});
   if(repeated.job_id!==receipt.job_id)throw new Error('Reconciled lost receipt produced another canonical job.');
   state.external_job_id=receipt.job_id;state.confirm_receipt=repeated;state.external_status=repeated;
   state.ack_loss_injection='discard_response_body_after_HTTP_success_before_receipt_parsing';
   state.receipt_reconciled_by_batch_status=true;state.repeated_confirmation_same_job=true;
  }else if(values.action==='confirm'){
   const receipt=await rpc('queue_external_packaging_v1',{p_import_id:state.preview_id,p_confirmation:state.lot_code});
   if(state.external_job_id&&state.external_job_id!==receipt.job_id)throw new Error('Lost ACK produced another job.');
   state.external_job_id=receipt.job_id;state.confirm_receipt=receipt;
   const repeated=await rpc('queue_external_packaging_v1',{p_import_id:state.preview_id,p_confirmation:state.lot_code});
   if(repeated.job_id!==receipt.job_id)throw new Error('Repeated confirmation did not preserve canonical job.');
   state.repeated_confirmation_same_job=true;
  }else if(values.action==='resume'){
   state.resume_receipt=await rpc('resume_file_job_v1',{p_job_id:state.external_job_id||state.pcp_job_id});
   if(state.external_job_id)state.external_status=state.resume_receipt;else state.pcp_status=state.resume_receipt;
  }
  else if(values.action==='stop')state.stop_receipt=await rpc('stop_file_job_v1',{p_job_id:state.external_job_id});
  else if(values.action==='permission-denied'){
   const denied=await rpc('get_file_job_v1',{p_job_id:state.external_job_id},{expected:'failure'});
   if(denied.code!=='42501')throw new Error('Revoked CSV authority was not revalidated.');state.revoked_permission_denied=true;
  }else if(values.action==='legacy-denied'){
   const denied=await rpc('apply_external_packaging_chunk_v1',{p_import_id:state.preview_id},{expected:'failure'});
   if(denied.code!=='55000')throw new Error('Canonical legacy runner did not report durable ownership.');state.legacy_runner_denied=true;
  }else if(values.action==='read-mes'){
   const physical=await request('/rest/v1/production_pieces?pcp_import_batch_id=eq.'+state.batch_id+'&select=id',null,{method:'GET'});
   if(!Array.isArray(physical)||physical.length!==state.volume)throw new Error('Real Auth MES physical scope mismatch.');
   const statuses=await rpc('get_collection_piece_statuses_v1',{p_piece_ids:physical.map(row=>row.id)});
   const detail=await rpc('get_collection_piece_details_v1',{p_piece_id:physical[0].id});
   if(statuses.length!==state.volume||!detail||detail.id!==physical[0].id||statuses.some(row=>row.completed_steps?.includes('shipping')))throw new Error('MES payload changed or inferred shipping.');
   const completed=statuses.filter(row=>row.completed_steps?.includes('packaging')).length;
   state.mes_oracle={original_pieces:statuses.length,completed_prefix:completed,declared_missing:statuses.length-completed,shipping_inferred:false,current_actor:actor.id};
   if(completed!==5||statuses.length-completed!==1)throw new Error('MES does not preserve the declared missing physical piece.');
  }else if(values.action==='cross-sector'){
   const foreign=app.sectors.find(item=>item.letter==='A');
   await rpc('get_file_job_v1',{p_job_id:state.external_job_id||state.pcp_job_id},{sectorId:foreign.id,expected:403});
   state.cross_sector_denied=true;
  }
 }
 state.operations.push(...operations);state.last_action=values.action;state.last_action_at=new Date().toISOString();
 await writeFile(join(output,values.case+'.json'),JSON.stringify(state,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify({project_ref:state.project_ref,case:state.case,action:values.action,batch_id:state.batch_id,pcp_job_id:state.pcp_job_id,preview_id:state.preview_id??null,external_job_id:state.external_job_id??null,pcp_state:values.action==='resume'&&!state.external_job_id?state.resume_receipt?.state:state.pcp_status?.state??state.accept_receipt?.state,external_state:state.external_status?.state??state.confirm_receipt?.state??null,operations,production_writes:false,credentials_disclosed:false}));
}catch(error){console.error(JSON.stringify({message:error.message,status:error.status??null,code:error.code??null,operations:error.operations??operations,credentials_disclosed:false}));process.exitCode=1;}
