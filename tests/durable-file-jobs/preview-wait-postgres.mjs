import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {promisify} from 'node:util';
import {FixturePostgresClient} from '../hr/postgres-client.mjs';

const execute=promisify(execFile),clients=[];let directory,started=false,checks=0;
const same=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const scalar=async(db,sql,args=[])=>(Object.values((await db.query(sql,args)).rows[0]||{}))[0];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const client=async()=>{
 const db=new FixturePostgresClient(directory+'/socket');clients.push(db);
 const run=db.run.bind(db);let queue=Promise.resolve();
 db.run=(...args)=>{const operation=queue.then(()=>run(...args));queue=operation.catch(()=>{});return operation;};
 // The existing socket client accepts SQL literals. Preserve the parameter
 // shapes of the PGlite fixture: JSON objects/row arrays, bytea and SQL arrays.
 const parameter=value=>{
  if(Buffer.isBuffer(value))return '\\x'+value.toString('hex');
  if(Array.isArray(value))return value.some(v=>v&&typeof v==='object')?JSON.stringify(value):'{'+value.map(v=>'"'+String(v).replaceAll('\\','\\\\').replaceAll('"','\\"')+'"').join(',')+'}';
  return value&&typeof value==='object'?JSON.stringify(value):value;
 };
 const quote=value=>{value=parameter(value);return value===null?'NULL':typeof value==='boolean'?(value?'true':'false'):typeof value==='number'?String(value):"'"+String(value).replaceAll("'","''")+"'";};
 db.query=async(sql,args=[])=>{
  const text=sql.replace(/\$(\d+)/g,(_,index)=>quote(args[Number(index)-1])).replace(/;\s*$/,'');
  if(!/^\s*(SELECT|WITH|SHOW)/i.test(text)&&!/\bRETURNING\b/i.test(text)){await db.exec(text+';');return {rows:[]};}
  const statement=/^\s*(INSERT|UPDATE|DELETE)/i.test(text)?`WITH fixture_query AS (${text}) SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM fixture_query;`:`SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM (${text}) fixture_query;`;
  try{return await db.run(statement,true);}catch(error){error.message='Fixture query '+sql.slice(0,160)+': '+error.message;throw error;}
 };
 await db.exec('SET SESSION AUTHORIZATION postgres');return db;
};
try{
 // A new owned local cluster/socket only; no host/URL/environment override.
 directory=await mkdtemp('/private/tmp/leoflow-hr-postgres-durable-wait-');
 await mkdir(directory+'/socket',{mode:0o700});
 await execute('initdb',['-D',directory+'/data','-A','trust','--no-locale','--encoding=UTF8','-U','hr_test_owner']);
 await execute('pg_ctl',['-D',directory+'/data','-l',directory+'/postgres.log','-o',`-h "" -k ${directory}/socket -p 55469`,'-w','start']);started=true;
 await execute('psql',['-X','-h',directory+'/socket','-p','55469','-U','hr_test_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c','CREATE ROLE postgres SUPERUSER LOGIN']);
 const db=await client();same(await scalar(db,'SELECT current_user'),'postgres','isolated canonical owner');
 same(await scalar(db,"SELECT current_setting('server_version_num')::int>=170000"),true,'native PostgreSQL17');
 globalThis.__DURABLE_FIXTURE_DATABASE=db;
 globalThis.__DURABLE_AFTER_DATABASE_TESTS=async(owner,{actor,worker,seed,rpc,value,id,ADMIN,OPERATOR})=>{
  const a=await client(),b=await client();
  const profileContext=process.env.LEOFLOW_DURABLE_CONTEXT_PROFILE==='1';
  if(profileContext){
   for(const connection of [owner,a,b])await connection.exec("SET track_functions='all'");
   // This is an owned empty synthetic local cluster, never a remote reset.
   await owner.exec('SELECT pg_stat_reset()');
  }
  const f=await seed(850,0),original=Buffer.from('native PostgreSQL interleaved50-row PCP source');
  const {createHash}=await import('node:crypto');const hash=createHash('sha256').update(original).digest('hex');
  await owner.query("UPDATE public.promob_import_batches SET imported_by=$2,status='pending',file_size=$3,raw_xml_storage_path='synthetic/native-interleave.csv' WHERE id=$1",[f.batch,ADMIN,original.length]);
  await actor();const pcp=await rpc(owner,'begin_pcp_file_job_v1',[f.batch,hash,original.length,100,{order_code:'PCP-850',lot_code:'TEST-850',customer:'SYNTHETIC',project_name:'SYNTHETIC'}]);
  await rpc(owner,'stage_pcp_file_job_part_v1',[pcp.job_id,'original',0,original.toString('base64'),null]);
  const rows=Array.from({length:100},(_,n)=>({row_number:n+1,generalLotCode:'TEST-850',clientLotCode:'PCP-LOT-850',orderCode:'PCP-850',customer:'SYNTHETIC',projectName:'SYNTHETIC',barcode:`000850-${n}`,physicalBarcode:`000850-${n}`,pieceCode:'000123.USI',pieceName:'Lateral',quantity:1,route:'CORTAR-BORDEAR',sourceFormat:'csv',raw_cells:[]}));
  for(let part=0;part<2;part++)await rpc(owner,'stage_pcp_file_job_part_v1',[pcp.job_id,'rows',part,null,rows.slice(part*50,(part+1)*50)]);
  await rpc(owner,'accept_pcp_file_job_v1',[pcp.job_id]);
  await actor(OPERATOR);const csv=await rpc(owner,'queue_external_packaging_preview_v1',[f.batch,'same-batch.csv',Buffer.from('Lote;Pedido;Codigo;Quantidade\nTEST-850;PCP-850;000850-0;1').toString('base64'),{lot:0,order:1,identifier:2,quantity:3,machining:-1}]);
  await owner.exec('RESET ROLE');await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()+interval '1 day' WHERE id=$1",[csv.job_id]);
  const headless=async target=>{await target.exec('RESET ROLE');await target.exec("SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false),set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");return value(target,'SELECT private.process_file_job_v1()');};
  await a.exec('BEGIN');const firstStarted=performance.now(),partial=await headless(a),firstPcpMs=performance.now()-firstStarted;same(partial.job_id,pcp.job_id,'real PCP owns its first checkpoint');same(partial.processed,50,'real canonical50-row commit remains uncommitted on connectionA');
  // The PCP's ordinary batch SHARE/UPDATE locks remain held while B polls.
  await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[csv.job_id]);
  const before=performance.now(),waited=await headless(b);
  same(waited.state,'waiting_pcp','independent preview defers while real PCP holds parent');same(waited.error_code,null,'no55P03 charged for legitimate PCP wait');
  same(performance.now()-before<450,true,'preview returns before the unchanged500ms lock budget');
  await sleep(550);await a.exec('COMMIT');
  for(let n=0;n<7;n++){
   await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[csv.job_id]);
   await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()+interval '1 day' WHERE id=$1",[pcp.job_id]);
   const wait=await headless(b);same(wait.state,'waiting_pcp','benign poll survives beyond retry budget '+n);
  }
  same(await scalar(owner,'SELECT consecutive_failures FROM private.file_jobs_v1 WHERE id=$1',[csv.job_id]),0,'error budget untouched across waiting polls');
  await owner.query('UPDATE public.profiles SET active=false WHERE id=$1',[OPERATOR]);
  await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[csv.job_id]);
  const revoked=await headless(b);same(revoked.state,'stopped','current revocation still checked before benign deferral');same(revoked.error_code,'42501','revocation remains explicit');
  await owner.query('UPDATE public.profiles SET active=true WHERE id=$1',[OPERATOR]);
  await actor(OPERATOR);same((await rpc(owner,'resume_file_job_v1',[csv.job_id])).job_id,csv.job_id,'explicit resume keeps original CSV receipt');
  await owner.exec('RESET ROLE');await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()+interval '1 day' WHERE id=$1",[csv.job_id]);
  await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[pcp.job_id]);
  const secondStarted=performance.now(),complete=await headless(a),secondPcpMs=performance.now()-secondStarted;same(complete.state,'completed','second real PCP checkpoint finalizes');same(complete.processed,100,'no duplicate/lost PCP rows');
  await owner.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[csv.job_id]);
  const prepared=await headless(b);same(prepared.state,'completed','original CSV resumes only after full PCP');same(prepared.processed,0,'preview creates no industrial progress');
  same(await scalar(owner,'SELECT count(*)::int FROM public.production_pieces WHERE pcp_import_batch_id=$1',[f.batch]),100,'one hundred canonical originals');
  same(await scalar(owner,"SELECT count(*)::int FROM private.file_job_events_v1 WHERE job_id=$1 AND event_type='checkpoint_failed' AND error_code='42501'",[csv.job_id]),1,'revocation history survives resumption');
  same(await scalar(owner,"SELECT count(*)::int FROM private.file_job_events_v1 WHERE job_id=$1 AND error_code='55P03'",[csv.job_id]),0,'no waiting contention added to audit');
  same(await scalar(owner,'SELECT count(*)::int FROM public.production_entries'),0,'no operator readings fabricated');
  if(profileContext){
   for(const connection of [a,b,owner])await connection.exec('SELECT pg_stat_force_next_flush()');
   await sleep(1100);await owner.exec('SELECT pg_stat_clear_snapshot()');
   const functions=(await owner.query("SELECT schemaname,funcname,calls,total_time,self_time FROM pg_stat_user_functions WHERE schemaname='private' AND funcname IN('file_job_context_trusted_v1','file_job_actor_v1','file_job_sector_v1','process_file_job_v1','file_job_authorize_v1') ORDER BY funcname")).rows;
   console.log(JSON.stringify({local_headless_context_profile:{first_50_row_pcp_ms:firstPcpMs,second_50_row_pcp_ms:secondPcpMs,functions,scope:'Isolated local native PostgreSQL17 canonical100piecePCP and paired CSV regression; fixture triggers differ from production; no capacity inference.'}}));
  }
  console.log(JSON.stringify({native_preview_wait_concurrency:'PASS',checks,original_pcps:1,paired_csv_receipt_reused:true,unchanged_lock_timeout_ms:500,productionWrites:false}));
 };
 await import('./database.mjs');
 if(process.exitCode)throw new Error('Native durable database fixture failed');
}finally{
 for(const db of clients)await db.close().catch(()=>{});
 if(started)await execute('pg_ctl',['-D',directory+'/data','-m','immediate','-w','stop']).catch(()=>{});
 delete globalThis.__DURABLE_FIXTURE_DATABASE;delete globalThis.__DURABLE_AFTER_DATABASE_TESTS;
}
