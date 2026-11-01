import {cacheHotPathCandidate,assertInstalledHotPath} from './build-cache-hot-path.mjs';
import {commonHotPathProof} from './hot-path-proof.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {proofPath} from './proof-paths.mjs';
import {createHash} from 'node:crypto';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
import {maintenancePartitionRelations,maintenancePartitionCheckCount} from './maintenance-partitions.mjs';
const report={phase:'starting',remote_calls:0,capacity_claim:false,industrial_write_equivalence:false,auth:'synthetic claims with captured Auth functions and full read RLS',checks:[],hot_path_fixtures:[]};
const record=(name,extra={})=>{report.checks.push({case:name,status:'PASS',...extra});console.log(JSON.stringify(report.checks.at(-1)));};
const clean=(x,omitted=['as_of'])=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(y=>clean(y,omitted)):Object.fromEntries(Object.entries(x).filter(([k])=>!omitted.includes(k)).map(([k,v])=>[k,clean(v,omitted)]));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const id=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actors=[[id(1),id(5),id(9)],[id(3),id(6),id(10)]];
const partition=process.env.LEOFLOW_CACHE_MAINTENANCE_PART||'full';
const expectedCheckCount=maintenancePartitionCheckCount(partition);
report.partition=partition;
let db,inTransaction=false;
try{
 globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=createNativeRealCore;
 const core=await createRealRlsCoreFixture();db=core.db;delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;report.omissions=core.omissions;
 const initialTriggers=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8')).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name));assert.equal(initialTriggers.length,51);for(const t of initialTriggers)await db.exec(t.definition);
 const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0]||{})[0];
 const owner=()=>db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');
 const scope=async(actor,sector)=>{await db.exec('RESET ROLE;RESET SESSION AUTHORIZATION;SET SESSION AUTHORIZATION authenticator;SET ROLE authenticated');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$2,false)",[actor,JSON.stringify({'x-client-info':'acprod-workspace/1/'+sector})]);};
 const call=(name,args=[])=>value('SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+')',args);
 const schema=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-schema-complete.json',import.meta.url),'utf8'));
 const roles=(await db.query('SELECT rolname name,rolcanlogin login,rolsuper super,rolinherit inherit,rolcreatedb create_db,rolcreaterole create_role,rolbypassrls bypass_rls FROM pg_roles WHERE rolname=ANY($1::text[])',[schema.roles.map(r=>r.name)])).rows;
 const roleKeys=['name','login','super','inherit','create_db','create_role','bypass_rls'];
 const roleVector=x=>x.map(r=>roleKeys.map(k=>r[k])).sort((a,b)=>a[0].localeCompare(b[0]));
 assert.deepEqual(roleVector(roles),roleVector(schema.roles));assert.equal(roles.find(r=>r.name==='postgres').super,false);
 assert.equal(await value("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()"),'postgres');
 record('captured34-role-flags-and-database-owner',{roles:roles.length});
 const preflight=await db.run(await readFile(new URL('./guards/function-baseline-preflight.sql',import.meta.url),'utf8'),true);
 assert.equal(preflight.rows.functions,86);assert.equal(preflight.rows.matched,86);assert.deepEqual(preflight.rows.unexpected_overloads,[]);record('original86-function-semantic-baseline');
 await owner();
 assert.equal(await value("SELECT count(*) FROM pg_trigger WHERE tgname='consultation_revision_insert_v2'"),17);
 await call('private.start_consultation_projection_v2');await call('private.backfill_consultation_projection_v2',[1000]);await call('private.activate_consultation_paging_v2');
 const catalog=()=>value(`SELECT jsonb_build_object(
 'functions',(SELECT jsonb_agg(jsonb_build_array(n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid),pg_get_userbyid(p.proowner),p.proacl::text) ORDER BY n.nspname COLLATE "C",p.proname COLLATE "C",pg_get_function_identity_arguments(p.oid) COLLATE "C") FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'relations',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,c.relkind,pg_get_userbyid(c.relowner),c.relacl::text,c.reloptions,c.relrowsecurity,c.relforcerowsecurity,CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid) END) ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C") FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace') AND c.relkind IN('r','v','S')),
 'triggers',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,t.tgname,pg_get_triggerdef(t.oid),t.tgenabled) ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C",t.tgname COLLATE "C") FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace') AND NOT t.tgisinternal),
 'columns',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,a.attacl::text,pg_get_expr(d.adbin,d.adrelid)) ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C",a.attnum) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attnum>0 AND NOT a.attisdropped AND n.nspname IN('public','private','auth','sector_workspace') AND c.relkind IN('r','v')),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,k.conname,k.contype,pg_get_constraintdef(k.oid),k.convalidated,k.condeferrable,k.condeferred) ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C",k.conname COLLATE "C") FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'indexes',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,ic.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready,i.indislive,pg_get_userbyid(ic.relowner),ic.relacl::text) ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C",ic.relname COLLATE "C") FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'policies',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C",p.polname COLLATE "C") FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')))`);
 const business=async()=>{await owner();const result={};for(const r of schema.relations.filter(r=>r.kind==='r'&&!r.name.startsWith('private.consultation_'))){result[r.name]=await value('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C"),\'[]\'::jsonb) FROM '+r.name+' t');}return result;};
 const baselineCatalog=await catalog(),baselineBusiness=await business();report.original_catalog_sha256=hash(baselineCatalog);report.business_sha256=hash(baselineBusiness);
 const functionCapture=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-functions-with-policies.json',import.meta.url),'utf8'));
 const originalResolver=functionCapture.functions.find(f=>f.identity.startsWith('private.consultation_scope_keys_v2(')).definition;
 const scopeFix=await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8');
 const hotPathCandidate=await cacheHotPathCandidate(),prototype=hotPathCandidate.sql;report.candidate_sha256=hotPathCandidate.candidate_sha256;
 const extraTables=['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'];
 const triggers=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8')).triggers.filter(t=>t.definition.includes('ON public.production_entries ')&&/^consultation_revision_(insert|update|delete)_v2$/.test(t.name));assert.equal(triggers.length,3);
 const install=async()=>{await owner();await db.exec(scopeFix);for(const table of extraTables)for(const t of triggers)await db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));await db.exec(prototype);report.hot_path_fixtures.push(await assertInstalledHotPath(db));report.hot_path=commonHotPathProof(report.hot_path_fixtures,{expectedHotPathSha:hotPathCandidate.hot_path_sha256});};
 assert.equal(await value("SELECT to_regclass('private.consultation_revision_transaction_v3')"),null);
 await install();
 assert.deepEqual(await value('SELECT jsonb_build_array(enabled,capture_enabled) FROM private.consultation_cache_settings_v3'),[false,false]);record('candidate-installs-disabled');
 const classes=[];for(const [actor,sector]of actors){await scope(actor,sector);classes.push(await call('private.consultation_cache_actor_class_v3'));}
 await owner();await db.query('UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb',[[id(9),id(10)],JSON.stringify({[id(9)]:id(5),[id(10)]:id(6)}),JSON.stringify(classes)]);
 const outcomes=async(batch,cached,revision)=>{
  const suffix=cached?'_cached_v3':'_v2';const invoke=async(name,args)=>{if(inTransaction)await db.exec('SAVEPOINT rpc_probe');try{const data=await call('public.'+name+suffix,args);if(inTransaction)await db.exec('RELEASE SAVEPOINT rpc_probe');return{ok:true,data};}catch(e){if(inTransaction)await db.exec('ROLLBACK TO SAVEPOINT rpc_probe;RELEASE SAVEPOINT rpc_probe');return{ok:false,code:e.code,message:e.message.split('\n').find(x=>x.includes('ERROR:'))?.replace(/^.*?ERROR:\s*/,'')||e.message.split('\n')[0]};}};
  const initial=await invoke('get_order_consultation_initial',['general_lot',batch]);const token=revision||initial.data?.revision||'unavailable';
  return [initial,await invoke('get_order_consultation_summary',['general_lot',batch]),await invoke('list_order_consultation_pieces',['general_lot',batch,token,null,50,{},true]),await invoke('list_order_consultation_missing',[batch,token,null,3,{},true])];
 };
 const equal=async()=>{for(const [actor,sector,batch]of actors){await scope(actor,sector);const canonical=await outcomes(batch,false);const cached=await outcomes(batch,true);assert.deepEqual(clean(cached),clean(canonical));}await owner();};
 await call('private.consultation_cache_activate_v3');await equal();assert.equal(await value('SELECT count(*) FROM private.consultation_cache_entries_v3'),8);record('all4-dtos-2actors-before-maintenance');
 const runtimeBefore=clean(await call('private.consultation_cache_catalog_v3'),['xmin']);
 let installedCatalog;
 if(['full','base'].includes(partition)){
 for(const sql of ['ANALYZE public.production_pieces','VACUUM public.production_pieces','ANALYZE private.consultation_cache_entries_v3','VACUUM private.consultation_cache_entries_v3','REINDEX TABLE public.production_pieces','VACUUM FULL public.production_pieces','REINDEX TABLE private.consultation_cache_entries_v3']){
  await owner();await db.exec(sql);const sealed=await call('private.consultation_cache_proven_v3');await equal();
  assert.deepEqual(clean(await call('private.consultation_cache_catalog_v3'),['xmin']),runtimeBefore,'maintenance preserves all sealed semantic attributes');
  if(!sealed)await call('private.consultation_cache_activate_v3');
  assert.equal(await call('private.consultation_cache_proven_v3'),true);record(sql,{runtime_seal_preserved:sealed,canonical_equal:true,rearmed_only_after_semantic_comparison:!sealed});
 }
 installedCatalog=await catalog();report.installed_catalog_sha256=hash(installedCatalog);
 await owner();await db.exec('BEGIN');inTransaction=true;
 try{
  await db.exec('GRANT UPDATE ON private.consultation_cache_entries_v3 TO authenticated;ALTER TABLE private.consultation_cache_entries_v3 DISABLE ROW LEVEL SECURITY');await scope(...actors[0]);
  await assert.rejects(db.exec("UPDATE private.consultation_cache_entries_v3 SET payload='{\"forged\":true}'"),e=>e.code==='42501');
 }finally{await db.exec('ROLLBACK');inTransaction=false;await owner();}
 assert.equal(await value("SELECT coalesce(bool_or(payload ? 'forged'),false) FROM private.consultation_cache_entries_v3"),false);record('update-privilege-plus-RLS-off-cannot-poison-payload');
 await db.exec('BEGIN');inTransaction=true;
 try{
  await db.exec('GRANT TRIGGER ON private.consultation_cache_entries_v3 TO authenticated');await scope(...actors[0]);
  await db.exec("CREATE FUNCTION pg_temp.poison_cache() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.payload:='{\"forged\":true}';RETURN NEW;END$$;CREATE TRIGGER zzz_unexpected BEFORE INSERT ON private.consultation_cache_entries_v3 FOR EACH ROW EXECUTE FUNCTION pg_temp.poison_cache()");
  await owner();await db.exec('REVOKE TRIGGER ON private.consultation_cache_entries_v3 FROM authenticated');assert.equal(await call('private.consultation_cache_proven_v3'),false);await equal();
  await assert.rejects(call('private.consultation_cache_activate_v3'),e=>e.message.includes('CONSULTATION_CACHE_TRIGGER_DRIFT'));
 }finally{await db.exec('ROLLBACK');inTransaction=false;await owner();}
 assert.equal(await call('private.consultation_cache_proven_v3'),true);record('unexpected-trigger-blocks-cache-and-owner-rearm');
 }
 if(!installedCatalog){installedCatalog=await catalog();report.installed_catalog_sha256=hash(installedCatalog);}
 const revisionTables=(await db.query("WITH relations AS (SELECT DISTINCT format('%I.%I',n.nspname,c.relname) relation FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE t.tgname='consultation_revision_insert_v2') SELECT relation FROM relations ORDER BY relation COLLATE \"C\"" )).rows.map(x=>x.relation);
 const expectedRevisionTables=[...new Set([...initialTriggers.map(t=>t.table.includes('.')?t.table:'public.'+t.table),...extraTables])].sort();
 assert.deepEqual(revisionTables,[...expectedRevisionTables],'Every captured and additional revision relation must be covered');assert.equal(revisionTables.length,21);
 const selectedTables=maintenancePartitionRelations(partition,revisionTables);
 report.truncate_catalog=revisionTables;report.truncate_partition=selectedTables;
 for(const relation of selectedTables){
  report.phase='truncate:'+relation;await owner();await call('private.consultation_cache_activate_v3');await equal();const old=[];for(const [actor,sector,batch]of actors){await scope(actor,sector);old.push(await call('public.get_order_consultation_initial_v2',['general_lot',batch]));}
  await owner();await db.exec('BEGIN');inTransaction=true;
  try{
   await db.exec('TRUNCATE '+relation+' CASCADE');assert.equal(await value('SELECT count(*) FROM private.consultation_cache_entries_v3'),0);await equal();
   for(let i=0;i<actors.length;i++){const [actor,sector,batch]=actors[i];await scope(actor,sector);const canonical=await outcomes(batch,false,old[i].revision),cached=await outcomes(batch,true,old[i].revision);assert.deepEqual(clean(cached),clean(canonical));assert.equal(cached[2].ok,false);assert.equal(cached[3].ok,false);}
  }finally{await db.exec('ROLLBACK');inTransaction=false;await owner();}
  await equal();record('TRUNCATE '+relation+' CASCADE',{all4_dtos_2actors_equal:true,old_page_tokens_denied:true,business_change_rolled_back:true});
 }
 assert.deepEqual(await business(),baselineBusiness);record('business-content-identical-after-maintenance-and-truncate-rollbacks');
 const current=await catalog();assert.deepEqual(current,installedCatalog,'complete installed semantic schema must match before rollback');
 const cacheFunctions=(await db.query("SELECT p.oid::regprocedure::text identity FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='private' AND p.proname LIKE 'consultation_cache_%' OR n.nspname='public' AND p.proname IN('get_order_consultation_initial_cached_v3','get_order_consultation_summary_cached_v3','list_order_consultation_pieces_cached_v3','list_order_consultation_missing_cached_v3','get_order_consultation_revision_cached_v3') ORDER BY1".replace('BY1','BY 1'))).rows;
 const cacheTriggers=(await db.query("SELECT tgrelid::regclass::text relation,tgname name FROM pg_trigger WHERE tgname LIKE 'zzz_consultation_cache_%' ORDER BY1,2".replace('BY1','BY 1'))).rows;
 const quoteIdent=x=>'"'+x.replaceAll('"','""')+'"';
 const rollback=["UPDATE private.consultation_cache_settings_v3 SET enabled=false,capture_enabled=false WHERE singleton",...cacheTriggers.map(t=>'DROP TRIGGER '+quoteIdent(t.name)+' ON '+t.relation),'DROP TABLE private.consultation_cache_entries_v3','DROP TABLE private.consultation_cache_contract_v3','DROP TABLE private.consultation_cache_settings_v3','DROP INDEX private.consultation_revision_transaction_v3',...cacheFunctions.map(f=>'DROP FUNCTION '+f.identity),...extraTables.flatMap(t=>triggers.map(x=>'DROP TRIGGER '+quoteIdent(x.name)+' ON '+t)),originalResolver].join(';\n')+';';
 await writeFile(proofPath('exact-local-rollback.sql'),rollback,{mode:0o600});
 await db.exec('BEGIN');inTransaction=true;try{await db.exec(rollback);assert.deepEqual(await catalog(),baselineCatalog);assert.deepEqual(await business(),baselineBusiness);await db.exec('COMMIT');inTransaction=false;}catch(e){await db.exec('ROLLBACK');inTransaction=false;throw e;}
 record('complete-cache-rollback-restores-exact-original-schema-and-business',{cache_functions_removed:cacheFunctions.length,cache_triggers_removed:cacheTriggers.length,extra_revision_triggers_removed:12});
 const finalGuard=await db.run(await readFile(new URL('./guards/function-baseline-preflight.sql',import.meta.url),'utf8'),true);assert.equal(finalGuard.rows.matched,86);record('original86-function-guard-after-rollback');
 await install();assert.deepEqual(await value('SELECT jsonb_build_array(enabled,capture_enabled) FROM private.consultation_cache_settings_v3'),[false,false]);await equal();record('candidate-reapply-disabled-returns-canonical-dtos');
 assert.equal(report.checks.length,expectedCheckCount,'Every selected maintenance check must complete');
 report.phase='PASS';
}catch(e){report.failed_phase=report.phase;report.phase='FAIL';report.error={code:e.code||null,message:e.message};process.exitCode=1;}
finally{delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;await db?.close().catch(e=>{report.phase='FAIL';report.shutdown_error=e.message;process.exitCode=1;});report.clusters=clusters;report.all_clusters_stopped=clusters.every(c=>c.stopped);await writeFile(proofPath('native-maintenance-rollback-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});}
console.log(JSON.stringify({phase:report.phase,checks:report.checks.length,all_clusters_stopped:report.all_clusters_stopped,error:report.error}));
