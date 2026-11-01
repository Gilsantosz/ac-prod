import {cacheHotPathCandidate,assertInstalledHotPath} from './build-cache-hot-path.mjs';
import {commonHotPathProof} from './hot-path-proof.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {proofPath} from './proof-paths.mjs';
import {FixturePostgresClient} from '../hr/postgres-client.mjs';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
const report={phase:'bootstrap',remote_calls:0,engine:'isolated native PostgreSQL17 with captured read RLS',industrial_write_equivalence:false,capacity_claim:false,races:[]};
const clean=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(clean):Object.fromEntries(Object.entries(x).filter(([k])=>k!=='as_of').map(([k,v])=>[k,clean(v)]));
const scalar=async(db,sql,args=[])=>(Object.values((await db.query(sql,args)).rows[0]||{}))[0];
function secondClient(socket){
 const db=new FixturePostgresClient(socket);const run=db.run.bind(db);let queue=Promise.resolve();db.run=(...args)=>{const next=queue.then(()=>run(...args));queue=next.catch(()=>{});return next;};
 const parameter=v=>Buffer.isBuffer(v)?'\\x'+v.toString('hex'):Array.isArray(v)?v.some(x=>x&&typeof x==='object')?JSON.stringify(v):'{'+v.map(x=>'"'+String(x).replaceAll('\\','\\\\').replaceAll('"','\\"')+'"').join(',')+'}':v&&typeof v==='object'?JSON.stringify(v):v;
 const quote=v=>{v=parameter(v);return v===null?'NULL':typeof v==='boolean'?(v?'true':'false'):typeof v==='number'?String(v):"'"+String(v).replaceAll("'","''")+"'";};
 db.query=async(sql,args=[])=>{const text=sql.replace(/\$(\d+)/g,(_,i)=>quote(args[Number(i)-1])).replace(/;\s*$/,'');if(!/^\s*(SELECT|WITH|SHOW)/i.test(text)&&!/\bRETURNING\b/i.test(text)){await db.exec(text+';');return{rows:[]};}return db.run(`SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM (${text}) fixture_query;`,true);};return db;
}
let c,b,observer;
globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];
try{
 globalThis.__LEOFLOW_REAL_CORE_FACTORY=createNativeRealCore;c=await createRealRlsCoreFixture();delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 c.owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres; RESET ROLE');await c.owner();
 b=secondClient(clusters.at(-1).connection);await b.exec('SET SESSION AUTHORIZATION postgres');
 observer=secondClient(clusters.at(-1).connection);report.observer='hr_test_owner fixture transport, statistics only; tested reader remains authenticator/authenticated and writer postgres NOSUPERUSER';
 const call=(fn,args=[])=>c.value(`SELECT ${fn}(${args.map((_,i)=>'$'+(i+1)).join(',')})`,args);
 const baseline=await c.value("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_scope_keys_v2(jsonb,text)'::regprocedure");assert.equal(baseline,'c030e33ab3223b60e6c187bbdeeee6b8');
 await c.db.exec(await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
 const entry=c.id(301),machine=c.id(302);
 await c.db.query("UPDATE public.production_lots SET current_cell='CELL_B' WHERE id=$1",[c.lot]);
 await c.db.query("INSERT INTO public.production_machines(id,name,cell_name) VALUES($1,'LOCAL-NATIVE','CELL_A')",[machine]);
 await c.db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_machines',$1,$2,'request'),('production_entries',$3,$2,'request')",[machine,c.sector,entry]);
 await c.db.query("INSERT INTO public.production_entries(id,date,shift,cell,hour,production_order_id,machine_id) VALUES($1,'2026-10-30','1º Turno','CELL_A','08:00',$2,$3)",[entry,c.order,machine]);
 const triggers=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8')).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name)&&t.definition.endsWith('EXECUTE FUNCTION private.track_consultation_revision_v2()'));assert.equal(triggers.length,51);
 for(const t of triggers)await c.db.exec(t.definition);
 const templates=triggers.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(templates.length,3);
 for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of templates)await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
 await call('private.start_consultation_projection_v2');await call('private.backfill_consultation_projection_v2',[1000]);await call('private.activate_consultation_paging_v2');
 const hotPathCandidate=await cacheHotPathCandidate();report.candidate_sha256=hotPathCandidate.candidate_sha256;await c.db.exec(hotPathCandidate.sql);report.hot_path=await assertInstalledHotPath(c.db);report.hot_path_fixtures=[report.hot_path];
 const classes=[];for(const [user,sector]of[[c.actor,c.sector],[c.otherActor,c.otherSector]]){await c.scope(user,sector);classes.push(await call('private.consultation_cache_actor_class_v3'));}
 await c.owner();await c.db.query('UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb',[[c.batch,c.otherBatch],JSON.stringify({[c.batch]:c.sector,[c.otherBatch]:c.otherSector}),JSON.stringify(classes)]);
 const original=await c.value("SELECT pg_get_functiondef('private.consultation_cache_canonical_v3(text,text,uuid,jsonb,text)'::regprocedure)");
 const marker='BEGIN\n CASE operation';assert.equal(original.split(marker).length,2);
 const timed=original.replace(marker,"BEGIN\n IF current_setting('test.cache_pause',true)='on' THEN PERFORM pg_advisory_xact_lock(913039108::bigint); END IF;\n CASE operation");
 await c.db.exec(timed);report.hot_path_fixtures.push(await assertInstalledHotPath(c.db));report.hot_path=commonHotPathProof(report.hot_path_fixtures,{expectedHotPathSha:hotPathCandidate.hot_path_sha256});report.instrumented_canonical_body_md5=await c.value("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_cache_canonical_v3(text,text,uuid,jsonb,text)'::regprocedure");report.instrumentation='Only a deterministic advisory pause in the local cache canonical wrapper; captured Auth/RLS/canonical SQL unchanged';
 for(const type of ['order-entry-update','evidence-ownership-update','machine-ownership-update','control-update','control-insert','control-delete','graph-edge-insert','graph-edge-update','graph-edge-delete','relation-insert','relation-update','relation-delete']) for(const operation of ['initial','summary','pieces','missing']){
  const row={type,operation,status:'running'};report.races.push(row);report.phase=type;
  await b.query("UPDATE public.production_entries SET cell='CELL_A' WHERE id=$1",[entry]);
  await b.query("UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name='production_machines' AND resource_id=$1",[machine,c.sector]);
  if(type==='machine-ownership-update'||type.startsWith('graph-edge-'))await b.query("DELETE FROM private.ws_ownership WHERE relation_name='production_entries' AND resource_id=$1",[entry]);
  else await b.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_entries',$1,$2,'request') ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=EXCLUDED.sector_id",[entry,c.sector]);
  await b.exec("INSERT INTO private.sector_access_control(singleton,enforced) VALUES(true,true) ON CONFLICT(singleton) DO UPDATE SET enforced=true;DELETE FROM private.ws_edges WHERE relation_name='production_entries' AND column_name='machine_id';INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES('production_entries','machine_id','production_machines')");
  if(type==='graph-edge-insert'){
   await b.query("UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name='production_machines' AND resource_id=$1",[machine,c.otherSector]);
   await b.exec("DELETE FROM private.ws_edges WHERE relation_name='production_entries' AND column_name='machine_id'");
  }
  await b.exec("INSERT INTO private.ws_relations(relation_name,kind) VALUES('production_entries','r') ON CONFLICT(relation_name) DO UPDATE SET kind='r'");
  if(type==='relation-insert')await b.exec("DELETE FROM private.ws_relations WHERE relation_name='production_entries'");
  if(type==='control-insert')await b.exec('DELETE FROM private.sector_access_control');
  assert.equal(Number(await scalar(b,'SELECT count(*) FROM private.sector_access_control')),type==='control-insert'?0:1,'each control mutation starts from the required real row state');
  await c.owner();await call('private.consultation_cache_activate_v3');await c.scope(c.actor,c.sector);
  assert.deepEqual((await c.db.query('SELECT current_user,session_user')).rows[0],{current_user:'authenticated',session_user:'authenticator'});
  const before=await call('public.get_order_consultation_initial_v2',['general_lot',c.batch]);assert.ok(JSON.stringify(before).includes(c.piece));
  await b.exec('SELECT pg_advisory_lock(913039108::bigint)');
  await c.db.exec("SET application_name='leoflow_real_core_late_fill';SELECT set_config('test.cache_pause','on',false)");
  const request=(cached,revision)=>operation==='initial'?call('public.get_order_consultation_initial'+(cached?'_cached_v3':'_v2'),['general_lot',c.batch]):operation==='summary'?call('public.get_order_consultation_summary'+(cached?'_cached_v3':'_v2'),['general_lot',c.batch]):operation==='pieces'?call('public.list_order_consultation_pieces'+(cached?'_cached_v3':'_v2'),['general_lot',c.batch,revision,null,50,{},true]):call('public.list_order_consultation_missing'+(cached?'_cached_v3':'_v2'),[c.batch,revision,null,3,{},true]);
  const pending=request(true,before.revision).then(value=>({value}),error=>({error}));
  let waiting=false;for(let i=0;i<200;i++){waiting=Number(await scalar(observer,"SELECT count(*) FROM pg_stat_activity WHERE application_name='leoflow_real_core_late_fill' AND wait_event='advisory'"))===1;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(waiting,'fill is paused after observing the old revision');
  await b.exec('BEGIN');
  if(type==='order-entry-update')await b.query("UPDATE public.production_entries SET cell='CELL_B' WHERE id=$1",[entry]);
  else if(type==='evidence-ownership-update')await b.query("UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name='production_entries' AND resource_id=$1",[entry,c.otherSector]);
  else if(type==='machine-ownership-update')await b.query("UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name='production_machines' AND resource_id=$1",[machine,c.otherSector]);
  else if(type==='control-update')await b.exec('UPDATE private.sector_access_control SET enforced=false');
  else if(type==='control-delete')await b.exec('DELETE FROM private.sector_access_control');
  else if(type==='control-insert')await b.exec('INSERT INTO private.sector_access_control(singleton,enforced) VALUES(true,true)');
  else if(type==='relation-insert')await b.exec("INSERT INTO private.ws_relations(relation_name,kind) VALUES('production_entries','r')");
  else if(type==='relation-update')await b.exec("UPDATE private.ws_relations SET kind='v' WHERE relation_name='production_entries'");
  else if(type==='relation-delete')await b.exec("DELETE FROM private.ws_relations WHERE relation_name='production_entries'");
  else if(type==='graph-edge-update')await b.exec("UPDATE private.ws_edges SET parent_relation='production_orders' WHERE relation_name='production_entries' AND column_name='machine_id'");
  else if(type==='graph-edge-delete')await b.exec("DELETE FROM private.ws_edges WHERE relation_name='production_entries' AND column_name='machine_id'");
  else await b.exec("INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES('production_entries','machine_id','production_machines')");
  await b.exec('COMMIT;SELECT pg_advisory_unlock(913039108::bigint)');
  const completed=await pending;await c.db.exec("SELECT set_config('test.cache_pause','off',false)");
  const current=await call('public.get_order_consultation_initial_v2',['general_lot',c.batch]);assert.equal(JSON.stringify(current).includes(c.piece),!['order-entry-update','evidence-ownership-update','machine-ownership-update','graph-edge-insert'].includes(type));assert.notEqual(current.revision,before.revision);
  if(operation==='pieces'||operation==='missing')assert.equal(completed.error?.code,'40001','stale page request fails closed after the writer commits');
  else{if(completed.error)throw completed.error;assert.deepEqual(clean(completed.value),clean(await request(false,current.revision)),'late publication cannot return the stale DTO or token');}
  const raw=(await b.query('SELECT resource_prefix,payload FROM private.consultation_cache_entries_v3 WHERE kind=$1 AND target_id=$2 LIMIT1'.replace('LIMIT1','LIMIT 1'),['general_lot',c.batch])).rows[0];
  if(operation==='pieces'||operation==='missing')assert.equal(raw,undefined,'the40001 abort rolls back the attempted stale cache INSERT atomically');
  else assert.equal(raw.resource_prefix,before.revision.split('.').slice(0,3).join('.'),'the fixture really published a physically obsolete row after the writer committed');
  assert.deepEqual(await call('public.get_order_consultation_revision_cached_v3',['general_lot',c.batch]),await call('public.get_order_consultation_revision_v2',['general_lot',c.batch]));
  await assert.rejects(()=>call('public.list_order_consultation_pieces_cached_v3',['general_lot',c.batch,before.revision,null,50,{},true]),e=>e.code==='40001');
  const next=await request(true,current.revision);assert.deepEqual(clean(next),clean(await request(false,current.revision)));
  assert.equal(await scalar(b,'SELECT private.consultation_cache_proven_v3()'),true,'data invalidation preserves the sealed catalog');
  row.status='pass';row.stale_physical_prefix_observed=Boolean(raw);row.page_abort_rolled_back_cache_insert=operation==='pieces'||operation==='missing';row.stale_payload_contained_piece=raw?JSON.stringify(raw.payload).includes(c.piece):false;row.current_dto_and_token_preserved=true;row.old_token_rejected='40001';console.log(JSON.stringify(row));
 }
 assert.equal(report.races.length,48);assert.equal(globalThis.__LEOFLOW_ROLE_PARITY_RESULTS.length,1);assert.equal(globalThis.__LEOFLOW_ROLE_PARITY_RESULTS[0].parity,true);report.phase='native-real-core-late-fill-extended-pass';
}catch(error){report.failure_phase=report.phase;report.phase='failed';report.error={code:error.code||null,message:error.message,where:error.where||null};process.exitCode=1;}
finally{delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;await b?.close().catch(()=>{});await observer?.close().catch(()=>{});await c?.db.close().catch(()=>{});report.role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;report.clusters=clusters;report.all_clusters_stopped=clusters.every(x=>x.stopped);await writeFile(proofPath('native-late-fill-extended-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});}
console.log(JSON.stringify({phase:report.phase,races:report.races.length,error:report.error}));
