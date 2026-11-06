import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createNativeRealCore} from '../consultation-cache/native-real-core-factory.mjs';
const read=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');
const db=await createNativeRealCore();let checks=0;const results={engine:'PostgreSQL17',remote_calls:0,production_writes:false,cases:[],passed:false};
const same=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
for(const [k,v]of Object.entries({LEOFLOW_READABLE_PLAN_MIGRATION:'supabase/migrations/20261030134618_consultation_readable_lots_plan_v2.sql',LEOFLOW_READABLE_PLAN_ROLLBACK:'supabase/rollbacks/20261030134618_consultation_readable_lots_plan_v2.sql',LEOFLOW_READABLE_ORDERS_MIGRATION:'supabase/migrations/20261030141636_consultation_readable_orders_plan_v2.sql',LEOFLOW_READABLE_ORDERS_ROLLBACK:'supabase/rollbacks/20261030141636_consultation_readable_orders_plan_v2.sql',LEOFLOW_ACTOR_EARLY_IF_MIGRATION:'supabase/migrations/20261030151951_actor_early_if_capacity_v3.sql',LEOFLOW_ACTOR_EARLY_IF_ROLLBACK:'supabase/rollbacks/20261030151951_actor_early_if_capacity_v3.sql'}))process.env[k]=v;
globalThis.__DURABLE_FIXTURE_DATABASE=db;
globalThis.__DURABLE_AFTER_DATABASE_TESTS=async(db,{owner,seed,value,rpc,id,SECTOR,OPERATOR,ADMIN})=>{
 const baseline=JSON.parse(await read('tests/release-health/fixtures/public-marker-before.json')),workspace=JSON.parse(await read('tests/release-health/fixtures/workspace-tags-before.json'));
 const migration=await read('supabase/migrations/20261102014000_public_release_marker_anonymous_initplan_v1.sql'),rollback=await read('supabase/rollbacks/20261102014000_public_release_marker_anonymous_initplan_v1.sql');
 const candidatesMigration=await read('supabase/migrations/20261106190000_public_release_marker_tag_candidates_v1.sql'),candidatesRollback=await read('supabase/rollbacks/20261106190000_public_release_marker_tag_candidates_v1.sql');
 await owner(db);await db.exec("SET search_path=pg_catalog,public,pg_temp;SET track_functions='all'");
 await db.exec('CREATE TABLE IF NOT EXISTS public.replacement_action_audit_logs(id uuid PRIMARY KEY)');
 await db.exec('CREATE OR REPLACE VIEW sector_workspace.production_tags WITH(security_barrier=true,security_invoker=true) AS '+workspace.view+';GRANT SELECT ON sector_workspace.production_tags TO authenticated,service_role');
 await db.exec(baseline.definition);await db.exec('REVOKE ALL ON FUNCTION public.get_public_collection_release() FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION public.get_public_collection_release() TO service_role;GRANT EXECUTE ON FUNCTION public.get_public_collection_release() TO anon;GRANT EXECUTE ON FUNCTION public.get_public_collection_release() TO authenticated');
 await db.exec(baseline.definition.replace('public.get_public_collection_release()','public.get_public_collection_release_reference_test()'));
 await db.exec('REVOKE ALL ON FUNCTION public.get_public_collection_release_reference_test() FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.get_public_collection_release_reference_test() TO anon,authenticated,service_role');
 same(await value(db,"SELECT md5(pg_get_functiondef('public.get_public_collection_release()'::regprocedure))"),baseline.definition_md5,'exact real marker baseline');
 const dependencies=(await db.query("SELECT p.oid::regprocedure::text identity,md5(p.prosrc) source FROM pg_proc p WHERE oid IN('private.file_job_actor_v1()'::regprocedure,'private.ws_matches_in_sector(uuid,text,jsonb)'::regprocedure,'private.ws_requested_sector()'::regprocedure,'auth.role()'::regprocedure) ORDER BY identity")).rows;results.dependencies=dependencies;
 same(await value(db,"SELECT md5(pg_get_viewdef('sector_workspace.production_tags'::regclass,true))"),'c55e68f9fd26e0a32ead01a4e20d4f78','exact real protected tag view');
 const beforeMetadata=await value(db,"SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='public.get_public_collection_release()'::regprocedure");
 await db.exec(migration);await db.exec(migration);same(await value(db,"SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='public.get_public_collection_release()'::regprocedure"),beforeMetadata,'all owner ACL options and function attributes preserved');
 await db.exec(candidatesMigration);await db.exec(candidatesMigration);same(await value(db,"SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='public.get_public_collection_release()'::regprocedure"),beforeMetadata,'tag candidates keep owner ACL options and attributes');same(await value(db,"SELECT position('probe.active IS TRUE' in pg_get_functiondef('public.get_public_collection_release()'::regprocedure))>0"),true,'tag candidate prefilter active for every case below');
 const f=await seed(881,0);await owner(db);await db.exec('BEGIN');let transactionOpen=true;
 try{
  await db.exec('DELETE FROM public.production_tags');
  const tag=id(881001);await db.query("INSERT INTO public.production_tags(id,lot_id,tag_value,tag_type,tag_format,active) VALUES($1,$2,'12345678','barcode','standard',true)",[tag,f.lot]);
  await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('production_tags',$1,$2) ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id",[tag,SECTOR]);
  const claims=async(uid,role,headers={})=>{await owner(db);await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.jwt.claims',$3,false),set_config('request.headers',$4,false)",[uid||'',role||'',JSON.stringify(role?{role}:{}),JSON.stringify(headers)]);if(role)await db.exec('SET ROLE '+role);};
  const compare=async(name,expected)=>{const a=await value(db,'SELECT public.get_public_collection_release_reference_test()'),b=await value(db,'SELECT public.get_public_collection_release()');same(b,a,name+' full JSON identical');if(expected!==undefined)same(b.schema_flags.collection_active_tags_8_digits,expected,name+' independent tag flag');results.cases.push({name,equal:true,tag_flag:b.schema_flags.collection_active_tags_8_digits});};
  await claims(null,'anon');await compare('anonymous no context valid tags',true);
  await owner(db);await db.query("UPDATE public.production_tags SET tag_value='INVALID' WHERE id=$1",[tag]);
  await claims(null,null);await compare('headerless maintenance sees invalid tag',false);
  await claims(null,'service_role');await compare('service sees invalid tag',false);
  await claims(ADMIN,'authenticated');await compare('admin sees invalid tag',false);
  await claims(OPERATOR,'authenticated',{'x-client-info':'acprod-workspace/1/'+SECTOR});await compare('selected operator sees invalid tag',false);
  await owner(db);await db.query('UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name=\'production_tags\' AND resource_id=$1',[tag,id(2)]);
  await claims(OPERATOR,'authenticated',{'x-client-info':'acprod-workspace/1/'+SECTOR});await compare('foreign invalid tag stays outside selected scope',true);
  await claims(null,'anon');await compare('anonymous no actor retains empty authorized scope',true);
  await claims(null,'anon',{'x-client-info':'supabase-js-web/2'});await compare('ordinary anonymous client header',true);
  await claims(null,'anon',{'x-client-info':'acprod-workspace/bad'});
  for(const name of ['get_public_collection_release_reference_test','get_public_collection_release']){await db.exec('SAVEPOINT invalid_header');await assert.rejects(()=>value(db,'SELECT public.'+name+'()'),/WORKSPACE_INVALID_CONTEXT/);checks++;await db.exec('ROLLBACK TO SAVEPOINT invalid_header;RELEASE SAVEPOINT invalid_header');}
  await owner(db);await db.query('UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name=\'production_tags\' AND resource_id=$1',[tag,SECTOR]);
  await claims(OPERATOR,'authenticated',{'x-client-info':'acprod-workspace/1/'+SECTOR});await compare('fresh active profile',false);await owner(db);await db.query('UPDATE public.profiles SET active=false WHERE id=$1',[OPERATOR]);await claims(OPERATOR,'authenticated',{'x-client-info':'acprod-workspace/1/'+SECTOR});
  for(const name of ['get_public_collection_release_reference_test','get_public_collection_release']){await db.exec('SAVEPOINT revoked');await assert.rejects(()=>value(db,'SELECT public.'+name+'()'),/WORKSPACE_ACCESS_DENIED/);checks++;await db.exec('ROLLBACK TO SAVEPOINT revoked;RELEASE SAVEPOINT revoked');}
  await owner(db);await db.query('UPDATE public.profiles SET active=true WHERE id=$1',[OPERATOR]);
  await claims(ADMIN,'authenticated',{'x-client-info':'acprod-workspace/1/'+SECTOR});await owner(db);const h=await seed(882,0);
  await db.query("UPDATE public.promob_import_batches SET imported_by=$2,status='pending',file_size=3,raw_xml_storage_path='synthetic/marker-headless.csv' WHERE id=$1",[h.batch,ADMIN]);
  await claims(ADMIN,'authenticated',{'x-client-info':'acprod-workspace/1/'+SECTOR});const job=await rpc(db,'begin_pcp_file_job_v1',[h.batch,'a'.repeat(64),3,1,{order_code:'ORDER-882',lot_code:'TEST-882'}]);await owner(db);
  await db.query("UPDATE private.file_jobs_v1 SET state='processing',phase='commit',execution_token=1,accepted_at=clock_timestamp(),lease_until=clock_timestamp()+interval '5 minutes' WHERE id=$1",[job.job_id]);
  await db.query('INSERT INTO private.file_job_context_v1(txid,job_id,execution_token) VALUES(txid_current(),$1,1)',[job.job_id]);
  await claims(null,'anon');await db.exec('SAVEPOINT private_boundary');await assert.rejects(()=>value(db,'SELECT private.file_job_actor_v1()'),/permission denied/);checks++;await db.exec('ROLLBACK TO SAVEPOINT private_boundary;RELEASE SAVEPOINT private_boundary');await compare('protected headless principal retains full probe',false);
  await owner(db);await db.query("SELECT set_config('request.headers','not-json',false)");await db.exec('SET ROLE anon');await compare('headless scope still precedes malformed header parsing',false);
  await owner(db);await db.exec('DELETE FROM private.file_job_context_v1 WHERE txid=txid_current()');await db.query("UPDATE private.file_jobs_v1 SET state='stopped',lease_until=NULL,last_error_code='USER_STOPPED' WHERE id=$1",[job.job_id]);
  // A view or matcher mutation must fall back to the SAME original probe,
  // never mask an invalid visible tag with the anonymous shortcut.
  for(const [name,change]of [
   ['view drift',`CREATE OR REPLACE VIEW sector_workspace.production_tags WITH(security_barrier=true,security_invoker=true) AS ${workspace.view.replace(/WHERE[\s\S]*$/,'WHERE true')}`],
   ['matcher drift',"CREATE OR REPLACE FUNCTION private.ws_matches_in_sector(selected uuid,p_relation text,p_row jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RETURN true;END$$"]
  ]){await owner(db);await db.exec('SAVEPOINT drift');await db.exec(change);await claims(null,'anon');await compare(name+' preserves invalid flag',false);await owner(db);await db.exec('ROLLBACK TO SAVEPOINT drift;RELEASE SAVEPOINT drift');}
  await owner(db);await db.query("UPDATE public.production_tags SET active=false WHERE id=$1",[tag]);await claims(null,null);await compare('inactive invalid tag is excluded',true);
  await owner(db);await db.query("INSERT INTO public.production_tags(id,lot_id,tag_value,tag_type,tag_format,active) SELECT md5('public-marker-native-'||n)::uuid,$1,'INVALID-'||n::text,'barcode','standard',true FROM generate_series(1,5000)n",[f.lot]);
  await owner(db);await db.exec('COMMIT');transactionOpen=false;
  await claims(null,'anon');await owner(db);await db.exec('SELECT pg_stat_reset()');await claims(null,'anon');const oldAt=performance.now(),expected=await value(db,'SELECT public.get_public_collection_release_reference_test()'),oldMs=performance.now()-oldAt;await owner(db);await db.exec('SELECT pg_stat_force_next_flush();SELECT pg_stat_clear_snapshot()');const oldCalls=await value(db,"SELECT calls FROM pg_stat_user_functions WHERE funcid='private.file_job_actor_v1()'::regprocedure");
  await db.exec('SELECT pg_stat_reset();SET statement_timeout=\'3s\'');await claims(null,'anon');const newAt=performance.now(),actual=await value(db,'SELECT public.get_public_collection_release()'),newMs=performance.now()-newAt;await owner(db);await db.exec('SET statement_timeout=0;SELECT pg_stat_force_next_flush();SELECT pg_stat_clear_snapshot()');const newCalls=await value(db,"SELECT calls FROM pg_stat_user_functions WHERE funcid='private.file_job_actor_v1()'::regprocedure");results.scale={tags:5000,old_ms:oldMs,new_ms:newMs,old_actor_calls:Number(oldCalls),new_actor_calls:Number(newCalls),timeout_ms:3000};console.log(JSON.stringify({marker_scale:results.scale}));same(actual,expected,'large anonymous probe retains full JSON');same(newMs<3000,true,'real original anonymous timeout retained');same(Number(newCalls)<=2,true,'principal is checked once per marker statement');same(Number(oldCalls)>1000,true,'reference exercised real per-tag principal path');results.scale={tags:5000,old_ms:oldMs,new_ms:newMs,old_actor_calls:Number(oldCalls),new_actor_calls:Number(newCalls),timeout_ms:3000};
 }finally{if(transactionOpen)await db.exec('ROLLBACK');await owner(db);await db.exec('SET search_path=pg_catalog,public,pg_temp');}
 await db.exec(candidatesRollback);await db.exec(candidatesRollback);same(await value(db,"SELECT position('probe.active IS TRUE' in pg_get_functiondef('public.get_public_collection_release()'::regprocedure))"),0,'tag candidates rollback is exact and idempotent');
 await db.exec(rollback);await db.exec(rollback);same(await value(db,"SELECT pg_get_functiondef('public.get_public_collection_release()'::regprocedure)"),baseline.definition,'exact rollback and idempotence');await db.exec(migration);await db.exec(candidatesMigration);
 results.passed=true;results.checks=checks;console.log(JSON.stringify({public_release_marker_native:'PASS',...results}));
};
try{await import('../durable-file-jobs/database.mjs');}finally{if(process.env.LEOFLOW_MARKER_PROOF_OUTPUT){await mkdir(process.env.LEOFLOW_MARKER_PROOF_OUTPUT,{recursive:true});await writeFile(process.env.LEOFLOW_MARKER_PROOF_OUTPUT+'/public-marker-result.json',JSON.stringify(results,null,2)+'\n');}delete globalThis.__DURABLE_FIXTURE_DATABASE;delete globalThis.__DURABLE_AFTER_DATABASE_TESTS;}
