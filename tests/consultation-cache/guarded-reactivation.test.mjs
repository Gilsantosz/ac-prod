import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
import {guardedCandidate} from './build-guarded-candidate.mjs';
import {stagingRelease} from './build-staging-release.mjs';
import {safeupdateUpgrade} from './build-safeupdate-upgrade.mjs';
import {CACHE_CLEAR_SQL} from './build-cache-hot-path.mjs';
import {proofPath} from './proof-paths.mjs';
import {assertInstalledHotPath} from './build-cache-hot-path.mjs';
const report={phase:'starting',remote_calls:0,capacity_claim:false,industrial_write_equivalence:false,checks:[]};
const record=(name,extra={})=>{report.checks.push({case:name,status:'PASS',...extra});console.log(JSON.stringify(report.checks.at(-1)));};
const clean=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(clean):Object.fromEntries(Object.entries(x).filter(([k])=>k!=='as_of').map(([k,v])=>[k,clean(v)]));
// psql normally splits a script before sending each statement. SPI must instead
// parse the entire migration text before the first catalog guard can execute.
const wholeWire=sql=>{assert.ok(!sql.includes('$wire_package$'));return 'DO $wire_command$ BEGIN EXECUTE $wire_package$'+sql+'$wire_package$; END $wire_command$;';};
const withoutFunctionTerminator=(sql,definition)=>{
 const body=definition.trim().replace(/;\s*$/,'');assert.equal(sql.split(body).length,2,'Expected one captured function definition in the complete package');
 const offset=sql.indexOf(body)+body.length,separator=sql.slice(offset).match(/^\s*;/);assert.ok(separator,'Generated package must terminate its captured function definition');
 return sql.slice(0,offset)+separator[0].slice(0,-1)+sql.slice(offset+separator[0].length);
};
const nativeCatalogSnapshot=`SELECT md5(jsonb_build_object(
 'functions',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'relations',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'columns',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.attrelid,a.attnum) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'constraints',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.oid) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'indexes',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace')),
 'triggers',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','private','auth','sector_workspace'))
 )::text)`;
let c;
try{
 globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=createNativeRealCore;c=await createRealRlsCoreFixture();delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 const owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');await owner();
 const call=(name,args=[])=>c.value('SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+')',args);
 // This active member keeps legitimate workspace access but lacks consultation
 // permission. Prepare it before warming cache so revocation cannot flush rows.
 await c.db.query("UPDATE public.profiles SET permissions=jsonb_set(coalesce(permissions,'{}'::jsonb),'{view_order_consultation}','false'::jsonb) WHERE id=$1",[c.cohortActor]);
 const release=await stagingRelease(),captured=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-functions-with-policies.json',import.meta.url),'utf8')).functions;
 const originalScope=captured.find(f=>f.name==='consultation_scope_keys_v2');assert.ok(originalScope);
 const legacyInstall=withoutFunctionTerminator(release.install,await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
 const legacyRollback=withoutFunctionTerminator(release.rollback,originalScope.definition);
 const beforeWire=await c.value(nativeCatalogSnapshot);
 const wireFailure=async(name,sql,expectedCode,expectedGuard)=>{
  // run() sends exactly the DO command; exec() appends an empty command that
  // can replace psql's final SQLSTATE after the server has rejected the batch.
  let failure;await c.db.exec('BEGIN');try{try{await c.db.run(wholeWire(sql));}catch(error){failure=error;}}finally{await c.db.exec('ROLLBACK');await owner();}
  assert.ok(failure,name+' must fail without applying the package');assert.equal(failure.code,expectedCode,name+' must expose the actual PostgreSQL SQLSTATE');
  if(expectedGuard)assert.ok(failure.message.includes(expectedGuard),name+' must reach the unchanged full-schema guard');
  assert.equal(await c.value(nativeCatalogSnapshot),beforeWire,name+' must preserve the complete native object catalogs');
  assert.equal(await c.value("SELECT to_regclass('private.consultation_cache_entries_v3')"),null);
  record(name,{transport:'single server command / SPI whole package',package_sha256:createHash('sha256').update(sql).digest('hex'),sqlstate:failure.code,expected_guard:expectedGuard||null,catalog_unchanged:true});
 };
 await wireFailure('legacy-unterminated-install-fails-whole-wire-parse',legacyInstall,'42601');
 await wireFailure('legacy-unterminated-rollback-fails-whole-wire-parse',legacyRollback,'42601');
 await wireFailure('legacy-unterminated-roundtrip-fails-whole-wire-parse',legacyInstall+'\n'+legacyRollback,'42601');
 await wireFailure('complete-installer-rejects-partial-native-schema-before-DDL',release.install,'55000','CONSULTATION_CACHE_RELATION_BASELINE_DRIFT');
 await wireFailure('complete-rollback-parses-before-full-schema-guard',release.rollback,'55000','CONSULTATION_CACHE_POST_RELATION_DRIFT');
 await wireFailure('complete-roundtrip-parses-before-full-schema-guard',release.install+'\n'+release.rollback,'55000','CONSULTATION_CACHE_RELATION_BASELINE_DRIFT');
 await c.db.exec(await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
 const ts=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8')).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name));assert.equal(ts.length,51);for(const t of ts)await c.db.exec(t.definition);
 const templates=ts.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(templates.length,3);for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of templates)await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
 await call('private.start_consultation_projection_v2');await call('private.backfill_consultation_projection_v2',[1000]);await call('private.activate_consultation_paging_v2');
 const source=await guardedCandidate();report.guarded_candidate_sha256=createHash('sha256').update(source).digest('hex');await c.db.exec(source);report.hot_path=await assertInstalledHotPath(c.db);await c.db.exec((await stagingRelease()).new_function_guard);record('compiled27-functions-match-full-manifest');await c.db.exec(release.cache_trigger_guard);record('all84-invalidation-and2-entry-triggers-match-manifest');
 assert.deepEqual(await c.value('SELECT jsonb_build_array(enabled,capture_enabled) FROM private.consultation_cache_settings_v3'),[false,false]);assert.equal(await call('private.consultation_cache_proven_v3'),true);record('installation-is-sealed-with-flags-off');
 await c.db.exec('BEGIN');try{
  for(const name of ['consultation_cache_invalidate_v3','consultation_cache_activate_v3']){
   const fn=source.match(new RegExp('CREATE FUNCTION private\\.'+name+'\\(\\)[\\s\\S]*?\\$f\\$;','g'));assert.equal(fn?.length,1);
   await c.db.exec(fn[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION').replaceAll(CACHE_CLEAR_SQL,'DELETE FROM private.consultation_cache_entries_v3;'));
  }
  await c.db.exec('UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton');
  await c.db.exec(await safeupdateUpgrade());await c.db.exec(release.new_function_guard);
  assert.equal(await call('private.consultation_cache_proven_v3'),true);
 }finally{await c.db.exec('ROLLBACK');}
 record('safeupdate-upgrade-changes-only-two-approved-bodies-and-preserves-complete-sealed-catalog');
 const actors=[[c.actor,c.sector,c.batch],[c.otherActor,c.otherSector,c.otherBatch]],classes=[];for(const [actor,sector]of actors){await c.scope(actor,sector);classes.push(await call('private.consultation_cache_actor_class_v3'));}
 await owner();await c.db.query('UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb',[[c.batch,c.otherBatch],JSON.stringify({[c.batch]:c.sector,[c.otherBatch]:c.otherSector}),JSON.stringify(classes)]);await call('private.consultation_cache_activate_v3');
 const equalAll=async()=>{for(const [actor,sector,batch]of actors){await c.scope(actor,sector);const initial=await call('public.get_order_consultation_initial_v2',['general_lot',batch]);for(const [name,args]of [['get_order_consultation_initial',['general_lot',batch]],['get_order_consultation_summary',['general_lot',batch]],['list_order_consultation_pieces',['general_lot',batch,initial.revision,null,50,{},true]],['list_order_consultation_missing',[batch,initial.revision,null,3,{},true]]])assert.deepEqual(clean(await call('public.'+name+'_cached_v3',args)),clean(await call('public.'+name+'_v2',args)));}await owner();};
 report.revision_hot_path_checks=[];
 for(const [actor,sector,batch]of actors){await c.scope(actor,sector);assert.deepEqual(await call('public.get_order_consultation_revision_cached_v3',['general_lot',batch]),await call('public.get_order_consultation_revision_v2',['general_lot',batch]));}await owner();assert.equal(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'),0);
 report.revision_hot_path_checks.push('cold revisions equal canonical for both actors without populating derived cache');
 await equalAll();assert.equal(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'),8);
 for(const [actor,sector,batch]of actors){await c.scope(actor,sector);assert.deepEqual(await call('public.get_order_consultation_revision_cached_v3',['general_lot',batch]),await call('public.get_order_consultation_revision_v2',['general_lot',batch]));await assert.rejects(call('public.list_order_consultation_pieces_cached_v3',['general_lot',batch,'obsolete',null,50,{},true]),e=>e.code==='40001');}
 report.revision_hot_path_checks.push('warm revisions equal canonical and cached page hits reject obsolete tokens for both actors');
 const failedRpc=async(name,args)=>{await c.db.exec('SAVEPOINT hot_path_rpc');try{await call(name,args);throw new Error('Expected RPC failure: '+name);}catch(error){assert.notEqual(error.message,'Expected RPC failure: '+name);return error.code;}finally{await c.db.exec('ROLLBACK TO SAVEPOINT hot_path_rpc;RELEASE SAVEPOINT hot_path_rpc');}};
 await owner();await c.db.exec('BEGIN');try{await c.scope(c.actor,c.sector);const old=await call('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]);await owner();await call('private.bump_consultation_revision_v2',['general_lot',c.batch]);await c.scope(c.actor,c.sector);const fresh=await call('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]);assert.notEqual(fresh.revision,old.revision);assert.deepEqual(fresh,await call('public.get_order_consultation_revision_v2',['general_lot',c.batch]));assert.equal(await failedRpc('public.list_order_consultation_pieces_cached_v3',['general_lot',c.batch,old.revision,null,50,{},true]),'40001');}finally{await c.db.exec('ROLLBACK');await owner();}
 report.revision_hot_path_checks.push('resource revision change rejects old token and returns current canonical revision');
 await c.db.exec('BEGIN');try{await c.db.query("UPDATE public.profiles SET permissions=jsonb_set(coalesce(permissions,'{}'::jsonb),'{view_order_consultation}','false'::jsonb) WHERE id=$1",[c.actor]);await c.scope(c.actor,c.sector);assert.equal(await failedRpc('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]),'42501');assert.equal(await failedRpc('public.get_order_consultation_revision_v2',['general_lot',c.batch]),'42501');}finally{await c.db.exec('ROLLBACK');await owner();}
 report.revision_hot_path_checks.push('permission loss denies cached and canonical revision identically');
 await c.db.exec('BEGIN');try{await c.db.query("DELETE FROM private.consultation_cache_entries_v3 WHERE kind='general_lot' AND target_id=$1",[c.batch]);await c.db.query("DELETE FROM private.consultation_resource_revisions_v2 WHERE kind='general_lot' AND target_id=$1",[c.batch]);await c.scope(c.actor,c.sector);const initial=await call('public.get_order_consultation_initial_v2',['general_lot',c.batch]);assert.equal(initial.revision.split('.')[0],'0');const cold=await call('public.get_order_consultation_initial_cached_v3',['general_lot',c.batch]);assert.deepEqual(clean(cold),clean(initial));const warm=await call('public.get_order_consultation_initial_cached_v3',['general_lot',c.batch]);assert.deepEqual(warm,cold);assert.deepEqual(await call('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]),await call('public.get_order_consultation_revision_v2',['general_lot',c.batch]));await owner();assert.equal(await c.value("SELECT count(*) FROM private.consultation_cache_entries_v3 WHERE kind='general_lot' AND target_id=$1 AND split_part(resource_prefix,'.',1)='0'",[c.batch]),1);}finally{await c.db.exec('ROLLBACK');await owner();}
 report.revision_hot_path_checks.push('absent resource revision admits canonical zero stamp and warm cached DTO under INVOKER RLS');
 await c.db.exec('BEGIN');try{await c.scope(c.actor,c.sector);const old=await call('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]);await owner();await c.db.exec('CREATE POLICY hot_path_revision_restrictive ON private.consultation_resource_revisions_v2 AS RESTRICTIVE FOR SELECT TO authenticated USING(false)');assert.equal(await call('private.consultation_cache_proven_v3'),false);await c.scope(c.actor,c.sector);assert.equal(await call('private.consultation_cache_scope_v3'),null);assert.deepEqual(clean(await call('public.get_order_consultation_initial_cached_v3',['general_lot',c.batch])),clean(await call('public.get_order_consultation_initial_v2',['general_lot',c.batch])));assert.deepEqual(await call('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]),await call('public.get_order_consultation_revision_v2',['general_lot',c.batch]));assert.equal(await failedRpc('public.list_order_consultation_pieces_cached_v3',['general_lot',c.batch,old.revision,null,50,{},true]),'40001');}finally{await c.db.exec('ROLLBACK');await owner();}
 report.revision_hot_path_checks.push('restrictive revision policy drift blocks cache scope and preserves canonical fallback and stale-token rejection');
 report.cache_surface_drift_checks=[];
 await equalAll();assert.equal(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'),8);
 await c.scope(c.actor,c.sector);const deniedActorToken=(await call('public.get_order_consultation_revision_v2',['general_lot',c.batch])).revision;await owner();
 const deniedReads=[['get_order_consultation_initial',['general_lot',c.batch]],['get_order_consultation_summary',['general_lot',c.batch]],['list_order_consultation_pieces',['general_lot',c.batch,deniedActorToken,null,50,{},true]],['list_order_consultation_missing',[c.batch,deniedActorToken,null,3,{},true]],['get_order_consultation_revision',['general_lot',c.batch]]];
 const deniedConsultation=async()=>{
  await c.scope(c.cohortActor,c.sector);assert.equal(await call('private.ws_requested_sector'),c.sector);assert.equal(await call('private.sector_can_read',[c.sector]),true);assert.equal(await call('public.can_view_order_consultation'),false);
  for(const [name,args]of deniedReads){assert.equal(await failedRpc('public.'+name+'_v2',args),'42501','Canonical consultation must deny this active workspace member');assert.equal(await failedRpc('public.'+name+'_cached_v3',args),'42501','Cached RPC must not bypass denial even when its own policy is open');}
 };
 await c.db.exec('BEGIN');try{await deniedConsultation();}finally{await c.db.exec('ROLLBACK');await owner();}
 for(const [name,change]of [['cache-select-policy-open','ALTER POLICY consultation_cache_read_v3 ON private.consultation_cache_entries_v3 USING(true)'],['cache-rls-disabled','ALTER TABLE private.consultation_cache_entries_v3 DISABLE ROW LEVEL SECURITY']]){
  await c.db.exec('BEGIN');try{await c.db.exec(change);assert.equal(await call('private.consultation_cache_proven_v3'),false);await deniedConsultation();assert.equal(await call('private.consultation_cache_scope_v3'),null);await equalAll();assert.equal(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'),8,'Denied/fallback RPCs must preserve the warmed derived rows');}finally{await c.db.exec('ROLLBACK');await owner();}
  assert.equal(await call('private.consultation_cache_proven_v3'),true);assert.equal(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'),8);report.cache_surface_drift_checks.push(name+' denies all4 cached DTO APIs and revision for an active workspace member without consultation permission; authorized fallback remains canonical');
 }
 await equalAll();record('sealed-cold-warm-all4-dtos-2actors-equal',{revision_hot_path_checks:report.revision_hot_path_checks.length,cache_surface_drift_checks:report.cache_surface_drift_checks.length});
 const definitions=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-functions-with-policies.json',import.meta.url),'utf8')).functions;
 const scope=definitions.find(f=>f.name==='consultation_scope_keys_v2');assert.ok(scope);const altered=scope.definition.replace('BEGIN\n','BEGIN\n PERFORM 1;\n');assert.notEqual(altered,scope.definition);
 const semantic=await c.value("SELECT pg_get_functiondef('private.consultation_cache_semantic_v3(jsonb)'::regprocedure)");
 const changes=[['authorization-function-body',altered],['function-search-path','ALTER FUNCTION private.consultation_scope_keys_v2(jsonb,text) SET search_path=public,pg_catalog'],['production-rls-off','ALTER TABLE public.production_pieces DISABLE ROW LEVEL SECURITY'],['payload-update-grant','GRANT UPDATE ON private.consultation_cache_entries_v3 TO authenticated'],['cache-trigger-disabled','ALTER TABLE public.production_pieces DISABLE TRIGGER zzz_consultation_cache_update_v3'],['unexpected-trigger',"CREATE FUNCTION private.cache_test_noop() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NULL;END$$;CREATE TRIGGER zzz_unknown AFTER INSERT ON private.consultation_cache_entries_v3 FOR EACH STATEMENT EXECUTE FUNCTION private.cache_test_noop()"],['semantic-helper-replaced',semantic.replace(/AS \$function\$[\s\S]*?\$function\$/,"AS $function$BEGIN RETURN '{}'::jsonb;END$function$")],['missing-trusted-seal','UPDATE private.consultation_cache_contract_v3 SET expected=NULL WHERE singleton']];
 for(const [name,change]of changes){await owner();await c.db.exec('BEGIN');try{await c.db.exec(change);await assert.rejects(call('private.consultation_cache_activate_v3'),e=>e.message.includes('CONSULTATION_CACHE_DEPLOYMENT_DRIFT'));}finally{await c.db.exec('ROLLBACK');await owner();}assert.equal(await call('private.consultation_cache_proven_v3'),true);await equalAll();record(name+'-rejects-owner-rearm-and-rolls-back');}
 // Recreating a function with identical code changes xmin, not the trusted semantics.
 await owner();const before=await c.value("SELECT pg_get_functiondef('private.consultation_cache_args_v3(text,jsonb)'::regprocedure)");await c.db.exec(before);assert.equal(await call('private.consultation_cache_proven_v3'),false);await call('private.consultation_cache_activate_v3');assert.equal(await call('private.consultation_cache_proven_v3'),true);assert.equal(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'),0);await equalAll();record('identical-function-recreate-rearms-only-same-semantics');
 await owner();await c.db.exec('ALTER TABLE public.production_pieces DISABLE TRIGGER zzz_consultation_cache_update_v3;ALTER TABLE public.production_pieces ENABLE TRIGGER zzz_consultation_cache_update_v3');assert.equal(await call('private.consultation_cache_proven_v3'),false);await call('private.consultation_cache_activate_v3');assert.equal(await call('private.consultation_cache_proven_v3'),true);await equalAll();record('identical-trigger-restore-rearms-only-same-semantics');
 for(const op of ['ANALYZE private.consultation_cache_entries_v3','VACUUM private.consultation_cache_entries_v3']){await owner();await c.db.exec(op);assert.equal(await call('private.consultation_cache_proven_v3'),true);await equalAll();record(op);}
 report.role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;assert.ok(report.role_parity.every(r=>r.membership_options_parity&&r.membership_count===28));assert.equal(report.checks.length,23);report.phase='PASS';
}catch(e){report.phase='FAIL';report.error={code:e.code,message:e.message};process.exitCode=1;}
finally{delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;await c?.db.close().catch(e=>{report.phase='FAIL';report.close_error=e.message;process.exitCode=1;});report.clusters=clusters;report.all_clusters_stopped=clusters.every(c=>c.stopped);await writeFile(proofPath('guarded-reactivation-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});}
console.log(JSON.stringify({phase:report.phase,checks:report.checks.length,all_clusters_stopped:report.all_clusters_stopped,error:report.error}));
