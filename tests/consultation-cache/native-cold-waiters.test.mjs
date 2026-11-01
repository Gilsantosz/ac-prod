import assert from 'node:assert/strict';
import {readFile,writeFile,chmod} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {proofDirectory} from './proof-paths.mjs';
import {FixturePostgresClient} from '../hr/postgres-client.mjs';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
import {guardedCandidate} from './build-guarded-candidate.mjs';
import {assertHotPathSql,assertInstalledHotPath} from './build-cache-hot-path.mjs';
import {checkCatalog} from './check-catalog.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const out=proofDirectory;
const expectedSha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const digest=x=>createHash('sha256').update(x).digest('hex');
const clean=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(clean):Object.fromEntries(Object.entries(x).filter(([k])=>k!=='as_of').map(([k,v])=>[k,clean(v)]));
const report={phase:'starting',source_sha:expectedSha,remote_calls:0,production_mutations:false,capacity_claim:false,slo_claim:false,independent_machine_claim:false,technical_reader_connections:10,distinct_reader_actor_ids:1,checks:[],scope_reuse_window_checks:[],observations:[],instrumentation:[],limitations:['Ten local technical connections use the same synthetic actor; this is not ten independent machines.','Deterministic lock gates alter wall-clock timing; there is no SLO or capacity claim.','Only lookup/canonical/scope helpers are instrumented locally. The four hot-path fragments remain exact.','This is one native synthetic read fixture; complete industrial write parity is not claimed.']};
let c,observer,workers=[];const heldGates=new Set();
const quote=v=>v===null?'NULL':typeof v==='boolean'?(v?'true':'false'):typeof v==='number'?String(v):"'"+(v&&typeof v==='object'?JSON.stringify(v):String(v)).replaceAll("'","''")+"'";
function connect(socket){
 const db=new FixturePostgresClient(socket);const run=db.run.bind(db);let queue=Promise.resolve();db.run=(...args)=>{const next=queue.then(()=>run(...args));queue=next.catch(()=>{});return next;};
 db.query=async(sql,args=[])=>{const text=sql.replace(/\$(\d+)/g,(_,n)=>quote(args[Number(n)-1])).replace(/;\s*$/,'');return db.run(`SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM (${text}) fixture_query;`,true);};return db;
}
const scalar=async(db,sql,args=[])=>(Object.values((await db.query(sql,args)).rows[0]||{}))[0];
const save=async()=>{await writeFile(out+'/native-cold-waiters-result.json',JSON.stringify(report,null,2)+'\n',{mode:0o600});};
const record=(id,details={})=>{report.checks.push({id,passed:true,...details});console.log(JSON.stringify(report.checks.at(-1)));};
const recordScopeWindow=(id,details={})=>{report.scope_reuse_window_checks.push({id,passed:true,...details});console.log(JSON.stringify(report.scope_reuse_window_checks.at(-1)));};
const sqlFunction=(source,name)=>{const pattern=new RegExp('CREATE FUNCTION private\\.'+name+'\\([\\s\\S]*?\\$f\\$;','g');const matches=source.match(pattern)||[];assert.equal(matches.length,1,'one instrumented helper '+name);return matches[0];};
const waitState=async(label,read,predicate)=>{
 const deadline=performance.now()+20000;let state;let observations=0;
 do{state=await read();observations++;if(predicate(state)){report.observations.push({phase:label,polls:observations,state});await save();return state;}}while(performance.now()<deadline);
 throw new Error('Observed lock-state deadline: '+label+' last='+JSON.stringify(state));
};
try{
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),expectedSha);
 report.worktree_dirty=Boolean(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim());
 report.builder_sha256=digest(await readFile(root+'/tests/consultation-cache/build-cache-hot-path.mjs'));
 report.remote=execFileSync('git',['remote','get-url','origin'],{cwd:root,encoding:'utf8'}).trim();assert.match(report.remote,/^(?:https:\/\/github\.com\/|git@github\.com:)Gilsantosz\/ac-prod(?:\.git)?$/i);
 const inputs=await checkCatalog();report.source_input_manifest_sha256=inputs.input_manifest_sha256;
 await writeFile(out+'/inputs.json',JSON.stringify(inputs,null,2)+'\n',{mode:0o600});
 globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=createNativeRealCore;
 c=await createRealRlsCoreFixture();delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 const owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');await owner();
 const call=(name,args=[])=>scalar(c.db,'SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+')',args);
 await c.db.exec(await readFile(root+'/tests/consultation-cache/complete-scope-fix.sql','utf8'));
 const triggers=JSON.parse(await readFile(root+'/tests/consultation-cache/catalog/revision-trigger-catalog.json','utf8')).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name));assert.equal(triggers.length,51);
 for(const t of triggers)await c.db.exec(t.definition);
 const templates=triggers.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(templates.length,3);
 for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of templates)await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
 await call('private.start_consultation_projection_v2');await call('private.backfill_consultation_projection_v2',[1000]);await call('private.activate_consultation_paging_v2');
 const targetKey=await scalar(c.db,"SELECT hashtextextended('consultation-cache-v3/general_lot/'||$1,0)::text",[c.batch]);
 const high=((BigInt(targetKey)>>32n)&4294967295n).toString(),low=(BigInt(targetKey)&4294967295n).toString();
 const publisherGate='913040101',waiterGates=Array.from({length:9},(_,i)=>String(913040201+i)),followerGate='913040301',scopeGate='913040401';
 assert.ok(![publisherGate,...waiterGates].includes(targetKey));report.target_lock={key:targetKey,classid:high,objid:low,objsubid:1};
 const source=await guardedCandidate();let instrumented=source;
 const canonical=sqlFunction(source,'consultation_cache_canonical_v3');
 const marker='BEGIN\n CASE operation';assert.equal(canonical.split(marker).length,2);
 const pausedCanonical=canonical.replace(marker,`BEGIN
 IF current_setting('test.cold_lock.raise_helper',true)='canonical' THEN RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='CONSULTATION_CACHE_WAIT_BARRIER_RELEASE',DETAIL='consultation-cache-v3/subtransaction-wait/v1';END IF;
 IF coalesce(current_setting('test.cold_lock.canonical_gate',true),'')<>'' THEN
  IF NOT EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND mode='ExclusiveLock' AND granted AND classid::bigint=${high} AND objid::bigint=${low} AND objsubid=1) THEN RAISE EXCEPTION 'NATIVE_CANONICAL_FILL_WITHOUT_TARGET_LOCK';END IF;
  PERFORM pg_advisory_xact_lock(current_setting('test.cold_lock.canonical_gate')::bigint);
 END IF;
 IF current_setting('test.cold_lock.role',true)='publisher' THEN PERFORM pg_advisory_xact_lock(${publisherGate}::bigint);END IF;
 CASE operation`);
 const lookup=sqlFunction(source,'consultation_cache_lookup_v3');
 const pausedLookup=`CREATE FUNCTION private.consultation_cache_lookup_v3(operation text,kind text,target_id uuid,request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
DECLARE result jsonb;gate text;
BEGIN
 IF current_setting('test.cold_lock.raise_helper',true)='lookup' THEN RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='CONSULTATION_CACHE_WAIT_BARRIER_RELEASE',DETAIL='consultation-cache-v3/subtransaction-wait/v1';END IF;
 SELECT private.consultation_cache_bind_v3(entry.payload,entry.resource_prefix) INTO result FROM private.consultation_cache_entries_v3 entry
 WHERE entry.kind=$2 AND entry.target_id=$3 AND entry.operation=$1 AND entry.request=$4 LIMIT 1;
 gate:=current_setting('test.cold_lock.gate',true);
 IF current_setting('test.cold_lock.role',true)='waiter' AND result IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND mode='ExclusiveLock' AND granted AND classid::bigint=${high} AND objid::bigint=${low} AND objsubid=1)
 THEN
  IF current_setting('test.cold_lock.raise_helper',true)='lookup-after-hit' THEN RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='CONSULTATION_CACHE_WAIT_BARRIER_RELEASE',DETAIL='consultation-cache-v3/subtransaction-wait/v1';END IF;
  IF coalesce(gate,'')<>'' THEN PERFORM pg_advisory_xact_lock(gate::bigint);END IF;
 END IF;
 RETURN result;
END $f$;`;
 const scope=sqlFunction(source,'consultation_cache_scope_v3');
 const pausedScope=`CREATE FUNCTION private.consultation_cache_scope_v3() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
DECLARE result jsonb;gate text;
BEGIN
 result:=CASE WHEN current_user='authenticated' AND row_security_active('public.production_pieces'::regclass) THEN private.consultation_cache_scope_data_v3() END;
 gate:=current_setting('test.cold_lock.scope_gate',true);
 IF coalesce(gate,'')<>'' THEN
  PERFORM set_config('test.cold_lock.scope_gate','',false);
  PERFORM pg_advisory_xact_lock(gate::bigint);
 END IF;
 RETURN result;
END $f$;`;
 instrumented=instrumented.replace(canonical,pausedCanonical).replace(lookup,pausedLookup).replace(scope,pausedScope);
 assert.equal(assertHotPathSql(source),assertHotPathSql(instrumented));
 let restored=instrumented.replace(pausedCanonical,canonical).replace(pausedLookup,lookup).replace(pausedScope,scope);assert.equal(restored,source,'Only the three declared instrumentation helpers may change');
 report.original_guarded_candidate_sha256=digest(source);report.instrumented_candidate_sha256=digest(instrumented);
 report.instrumentation=[{helper:'private.consultation_cache_canonical_v3',change:'publisher/fill gates and controlled marker injection outside read barrier; signature, STABLE/INVOKER unchanged',original_sha256:digest(canonical),instrumented_sha256:digest(pausedCanonical)},{helper:'private.consultation_cache_lookup_v3',change:'same SELECT under INVOKER/RLS; waiter gate only after non-null result without target lock; controlled marker injection; SQL becomes PLpgSQL locally',original_sha256:digest(lookup),instrumented_sha256:digest(pausedLookup)},{helper:'private.consultation_cache_scope_v3',change:'same full INVOKER/RLS scope expression; optional barrier after evaluation returns the computed value; no scope/proof/authorization result in GUC; SQL becomes PLpgSQL locally',original_sha256:digest(scope),instrumented_sha256:digest(pausedScope)}];
 await writeFile(out+'/instrumented-candidate.sql',instrumented,{mode:0o600});
 await c.db.exec(instrumented);report.hot_path=await assertInstalledHotPath(c.db);const {hot_path_sha256:beforeHotPath,...coreBefore}=report.hot_path;report.core_fragments_before=coreBefore;
 await c.scope(c.actor,c.sector);const actorClass=await call('private.consultation_cache_actor_class_v3');assert.ok(actorClass);
 await owner();await c.db.query('UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb',[[c.batch],JSON.stringify({[c.batch]:c.sector}),JSON.stringify([actorClass])]);
 await call('private.consultation_cache_activate_v3');assert.equal(await call('private.consultation_cache_proven_v3'),true);assert.equal(await scalar(c.db,'SELECT count(*) FROM private.consultation_cache_entries_v3'),0);
 const schema=JSON.parse(await readFile(root+'/tests/consultation-cache/catalog/leoflow-real-rls-schema-complete.json','utf8'));
 const businessTables=schema.relations.filter(r=>r.kind==='r'&&!r.name.startsWith('private.consultation_')).map(r=>r.name).sort();
 const business=async()=>{const hashes={};for(const table of businessTables)hashes[table]=await scalar(c.db,`SELECT md5(coalesce(jsonb_agg(to_jsonb(row_data) ORDER BY to_jsonb(row_data)::text COLLATE "C"),'[]'::jsonb)::text) FROM ${table} row_data`);return{tables:hashes,sha256:digest(JSON.stringify(hashes))};};
 report.business_before=await business();
 observer=connect(clusters.at(-1).connection);report.observer='hr_test_owner native fixture transport, used only to inspect pg_locks/derived entry counts';
 for(let i=0;i<10;i++){
  const db=connect(clusters.at(-1).connection),role=i===0?'publisher':'waiter',gate=i===0?publisherGate:waiterGates[i-1];
  await db.exec('SET SESSION AUTHORIZATION authenticator;SET ROLE authenticated');
  await db.query("SELECT set_config('application_name',$1,false),set_config('request.jwt.claim.sub',$2,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$3,false),set_config('test.cold_lock.role',$4,false),set_config('test.cold_lock.gate',$5,false)",['cold_lock_worker_'+i,c.actor,JSON.stringify({'x-client-info':'acprod-workspace/1/'+c.sector}),role,gate]);
  const identity=(await db.query('SELECT pg_backend_pid() pid,current_user,session_user')).rows[0];assert.equal(identity.current_user,'authenticated');assert.equal(identity.session_user,'authenticator');
  workers.push({slot:i,role,gate,pid:identity.pid,db});
 }
 report.readers=workers.map(({db,...metadata})=>metadata);report.synthetic_actor_id=c.actor;report.synthetic_sector_id=c.sector;report.synthetic_target_id=c.batch;
 for(const gate of [publisherGate,...waiterGates]){await c.db.query('SELECT pg_advisory_lock($1::bigint)',[gate]);heldGates.add(gate);}
 const state=async()=>{
  const {rows}=await observer.query(`SELECT pid,granted,mode,classid::bigint classid,objid::bigint objid,objsubid FROM pg_locks WHERE locktype='advisory' AND ((classid::bigint=${high} AND objid::bigint=${low} AND objsubid=1) OR (classid=0 AND objid::bigint BETWEEN 913040101 AND 913040499)) ORDER BY pid,classid,objid,granted`);
  const target=rows.filter(r=>String(r.classid)===high&&String(r.objid)===low&&r.objsubid===1);
  return{target,gate_waits:rows.filter(r=>r.classid===0&&!r.granted).map(r=>({pid:r.pid,gate:String(r.objid)})),entries:await scalar(observer,'SELECT count(*) FROM private.consultation_cache_entries_v3')};
 };
 const hasGate=(s,worker)=>s.gate_waits.some(r=>r.pid===worker.pid&&r.gate===worker.gate);
 const request=(worker,name='get_order_consultation_initial_cached_v3',args=['general_lot',c.batch,50,3])=>{worker.pending=worker.db.query('SELECT public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') dto',args).then(r=>({value:r.rows[0].dto}),error=>({error:{code:error.code,message:error.message.split('\n').find(x=>x.includes('ERROR:'))||error.message}}));return worker.pending;};
 const settings=(worker,{role='waiter',gate='',canonicalGate='',raiseHelper='',scopeBarrier=''}={})=>worker.db.query("SELECT set_config('test.cold_lock.role',$1,false),set_config('test.cold_lock.gate',$2,false),set_config('test.cold_lock.canonical_gate',$3,false),set_config('test.cold_lock.raise_helper',$4,false),set_config('test.cold_lock.scope_gate',$5,false)",[role,gate,canonicalGate,raiseHelper,scopeBarrier]);
 const hold=async gate=>{await c.db.query('SELECT pg_advisory_lock($1::bigint)',[gate]);heldGates.add(gate);};
 const release=async gate=>{assert.equal(await scalar(c.db,'SELECT pg_advisory_unlock($1::bigint)',[gate]),true);heldGates.delete(gate);};
 const free=()=>waitState('target has no remaining owners or waiters',state,s=>s.target.length===0);
 const clear=async()=>{await owner();await c.db.exec('DELETE FROM private.consultation_cache_entries_v3');};
 const success=value=>{assert.equal(value.error,undefined);return value.value;};
 const canonicalDto=await scalar(workers[0].db,"SELECT public.get_order_consultation_initial_v2('general_lot',$1::uuid,50,3)",[c.batch]);
 report.phase='publisher-paused';request(workers[0]);
 await waitState('publisher holds target while canonical is gated',state,s=>s.target.filter(r=>r.granted).length===1&&s.target[0].pid===workers[0].pid&&hasGate(s,workers[0])&&s.entries===0);
 for(const worker of workers.slice(1))request(worker);
 await waitState('nine cold waiters block on publisher target transaction lock',state,s=>s.target.filter(r=>!r.granted).length===9&&s.target.some(r=>r.pid===workers[0].pid&&r.granted)&&hasGate(s,workers[0])&&s.entries===0);
 assert.equal(await scalar(c.db,'SELECT pg_advisory_unlock($1::bigint)',[publisherGate]),true);heldGates.delete(publisherGate);
 const published=await workers[0].pending;assert.equal(published.error,undefined);assert.deepEqual(clean(published.value),clean(canonicalDto));
 record('cold-publisher-nine-waiters',{waiters:9,entries_before_publication:0});
 report.phase='post-publication-waiters';
 const parallel=await waitState('nine protected non-null lookups stay open together without target lock',state,s=>s.target.length===0&&s.entries===1&&workers.slice(1).every(w=>hasGate(s,w)));
 report.cold_waiters={count:9,post_publication_without_target_lock:9,entry_count:parallel.entries};
 for(const worker of workers.slice(1))await release(worker.gate);
 for(const worker of workers.slice(1))assert.deepEqual(success(await worker.pending),published.value);
 await free();record('nine-post-publication-lookups-without-target-lock',report.cold_waiters);

 for(const worker of workers)await settings(worker);
 const parent=workers[1];await parent.db.exec('BEGIN');try{
  await parent.db.query('SELECT pg_advisory_xact_lock($1::bigint)',[targetKey]);
  const summary=success(await request(parent,'get_order_consultation_summary_cached_v3',['general_lot',c.batch]));
  assert.deepEqual(clean(summary),clean(await scalar(parent.db,'SELECT public.get_order_consultation_summary_v2($1,$2::uuid)',['general_lot',c.batch])));
  assert.ok((await state()).target.some(r=>r.pid===parent.pid&&r.granted));
  await observer.exec('BEGIN');try{assert.equal(await scalar(observer,'SELECT pg_try_advisory_xact_lock($1::bigint)',[targetKey]),false);}finally{await observer.exec('ROLLBACK');}
 }finally{await parent.db.exec('COMMIT');}
 await free();record('parent-owned-lock-remains-exclusive');

 await clear();await settings(workers[0],{role:'publisher'});await settings(workers[1],{canonicalGate:followerGate});await hold(publisherGate);await hold(followerGate);
 request(workers[0]);await waitState('different-request publisher gated',state,s=>s.target.some(r=>r.pid===workers[0].pid&&r.granted)&&hasGate(s,{...workers[0],gate:publisherGate}));
 request(workers[1],'get_order_consultation_summary_cached_v3',['general_lot',c.batch]);await waitState('different request waits on publisher target',state,s=>s.target.some(r=>r.pid===workers[1].pid&&!r.granted));
 await release(publisherGate);success(await workers[0].pending);
 await waitState('different request reacquires exclusive target for canonical fill',state,s=>s.entries===1&&s.target.some(r=>r.pid===workers[1].pid&&r.granted)&&hasGate(s,{...workers[1],gate:followerGate}));
 await release(followerGate);const different=success(await workers[1].pending);assert.deepEqual(clean(different),clean(await scalar(workers[1].db,'SELECT public.get_order_consultation_summary_v2($1,$2::uuid)',['general_lot',c.batch])));await free();assert.equal(await scalar(c.db,'SELECT count(*) FROM private.consultation_cache_entries_v3'),2);record('different-request-miss-reacquires-exclusive-lock');

 await clear();await settings(workers[0],{role:'publisher'});await settings(workers[1],{canonicalGate:followerGate});await hold(publisherGate);await hold(followerGate);
 request(workers[0]);await waitState('abort publisher gated',state,s=>hasGate(s,{...workers[0],gate:publisherGate})&&s.target.some(r=>r.pid===workers[0].pid&&r.granted));
 request(workers[1]);await waitState('abort follower waits on publisher target',state,s=>s.target.some(r=>r.pid===workers[1].pid&&!r.granted));
 assert.equal(await scalar(observer,'SELECT pg_cancel_backend($1::int)',[workers[0].pid]),true);assert.equal((await workers[0].pending).error?.code,'57014');await release(publisherGate);
 await waitState('aborted publisher follower owns exclusive fill',state,s=>s.entries===0&&s.target.some(r=>r.pid===workers[1].pid&&r.granted)&&hasGate(s,{...workers[1],gate:followerGate}));
 await release(followerGate);assert.deepEqual(clean(success(await workers[1].pending)),clean(canonicalDto));await free();record('aborted-publisher-follower-reacquires-exclusive-lock');

 await clear();for(const worker of workers)await settings(worker);
 await c.db.exec('BEGIN');try{
  await c.db.query('SELECT pg_advisory_xact_lock($1::bigint)',[targetKey]);
  await workers[2].db.exec("SET lock_timeout='30ms'");try{assert.equal((await request(workers[2])).error?.code,'55P03');}finally{await workers[2].db.exec('RESET lock_timeout');}
  assert.ok(!(await state()).target.some(r=>r.pid===workers[2].pid));record('waiter-lock-timeout-propagates-without-residue',{sqlstate:'55P03'});
  request(workers[3]);await waitState('waiter cancellation occurs inside target barrier',state,s=>s.target.some(r=>r.pid===workers[3].pid&&!r.granted));
  assert.equal(await scalar(observer,'SELECT pg_cancel_backend($1::int)',[workers[3].pid]),true);assert.equal((await workers[3].pending).error?.code,'57014');assert.ok(!(await state()).target.some(r=>r.pid===workers[3].pid));record('waiter-cancellation-propagates-without-residue',{sqlstate:'57014'});
 }finally{await c.db.exec('ROLLBACK');}await free();

 await settings(workers[4],{raiseHelper:'lookup'});assert.equal((await request(workers[4])).error?.code,'ZC001');await free();
 await clear();await settings(workers[0],{role:'publisher'});await settings(workers[4],{raiseHelper:'lookup-after-hit'});await hold(publisherGate);
 request(workers[0]);await waitState('post-barrier marker publisher gated',state,s=>hasGate(s,{...workers[0],gate:publisherGate})&&s.target.some(r=>r.pid===workers[0].pid&&r.granted));
 request(workers[4]);await waitState('post-barrier marker waiter actually waits on target',state,s=>s.target.some(r=>r.pid===workers[4].pid&&!r.granted));
 await release(publisherGate);success(await workers[0].pending);assert.equal((await workers[4].pending).error?.code,'ZC001');await free();record('lookup-marker-error-is-not-swallowed',{sqlstate:'ZC001',before_first_lookup:true,after_real_wait_barrier:true});await settings(workers[0]);
 await clear();await settings(workers[4],{raiseHelper:'canonical'});assert.equal((await request(workers[4])).error?.code,'ZC001');await free();assert.equal(await scalar(c.db,'SELECT count(*) FROM private.consultation_cache_entries_v3'),0);record('canonical-marker-error-is-not-swallowed',{sqlstate:'ZC001'});await settings(workers[4]);

 const oldRevision=await scalar(workers[5].db,'SELECT public.get_order_consultation_revision_v2($1,$2::uuid)',['general_lot',c.batch]);
 await c.db.exec('BEGIN');try{
  await c.db.query('SELECT pg_advisory_xact_lock($1::bigint)',[targetKey]);
  request(workers[5],'list_order_consultation_pieces_cached_v3',['general_lot',c.batch,oldRevision.revision,null,50,{},true]);
  await waitState('old page waits before resource revision changes',state,s=>s.target.some(r=>r.pid===workers[5].pid&&!r.granted));
  await call('private.bump_consultation_revision_v2',['general_lot',c.batch]);await c.db.exec('COMMIT');
  assert.equal((await workers[5].pending).error?.code,'40001');assert.equal(await scalar(c.db,'SELECT count(*) FROM private.consultation_cache_entries_v3'),0);
 }finally{await c.db.exec('ROLLBACK');}await free();record('waiting-page-revision-change-rejects-stale-token',{sqlstate:'40001'});
 recordScopeWindow('page-revision-change-during-target-wait',{sqlstate:'40001',cache_entries:0});

 const denied=async name=>{await c.db.exec('SAVEPOINT denial_rpc');try{await call(name,['general_lot',c.batch]);throw new Error('Expected permission denial');}catch(error){assert.notEqual(error.message,'Expected permission denial');return error.code;}finally{await c.db.exec('ROLLBACK TO SAVEPOINT denial_rpc;RELEASE SAVEPOINT denial_rpc');}};
 await c.db.exec('BEGIN');try{await c.db.query("UPDATE public.profiles SET permissions=jsonb_set(coalesce(permissions,'{}'::jsonb),'{view_order_consultation}','false'::jsonb) WHERE id=$1",[c.actor]);await c.scope(c.actor,c.sector);assert.equal(await denied('public.get_order_consultation_initial_cached_v3'),'42501');assert.equal(await denied('public.get_order_consultation_initial_v2'),'42501');}finally{await c.db.exec('ROLLBACK');await owner();}
 await clear();await c.db.exec('BEGIN');try{
  await c.db.query('SELECT pg_advisory_xact_lock($1::bigint)',[targetKey]);request(workers[6]);await waitState('access revocation waiter actually waits on target',state,s=>s.target.some(r=>r.pid===workers[6].pid&&!r.granted));
  await c.db.query('DELETE FROM public.sector_profiles WHERE sector_id=$1 AND profile_id=$2',[c.sector,c.actor]);await c.db.exec('COMMIT');
  assert.equal((await workers[6].pending).error?.code,'42501');assert.equal((await request(workers[6],'get_order_consultation_initial_v2',['general_lot',c.batch,50,3])).error?.code,'42501');assert.equal(await scalar(c.db,'SELECT count(*) FROM private.consultation_cache_entries_v3'),0);
 }finally{await c.db.exec('ROLLBACK');await c.db.query('INSERT INTO public.sector_profiles(sector_id,profile_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[c.sector,c.actor]);}
 await free();record('permission-denials-match-canonical',{sqlstate:'42501',before_call_view_permission:false,access_revoked_while_waiting:true});
 recordScopeWindow('permission-change-during-target-wait',{sqlstate:'42501',canonical_equal:true,cache_entries:0});

 const profilePermissions=await scalar(c.db,'SELECT permissions FROM public.profiles WHERE id=$1',[c.actor]);
 for(const kind of ['profile','permission','resource-revision']){
  await clear();await settings(workers[7],{scopeBarrier:scopeGate});
  const beforeRevision=await scalar(workers[7].db,'SELECT public.get_order_consultation_revision_v2($1,$2::uuid)',['general_lot',c.batch]);
  await hold(scopeGate);request(workers[7]);
  try{
   await waitState(kind+' change after initial full scope before first lookup',state,s=>s.target.length===0&&s.entries===0&&hasGate(s,{...workers[7],gate:scopeGate}));
   if(kind==='profile')await c.db.query("UPDATE public.profiles SET permissions=permissions||'{\"local_scope_probe\":true}'::jsonb WHERE id=$1",[c.actor]);
   else if(kind==='permission')await c.db.query("UPDATE public.profiles SET permissions=jsonb_set(coalesce(permissions,'{}'::jsonb),'{view_order_consultation}','false'::jsonb) WHERE id=$1",[c.actor]);
   else await call('private.bump_consultation_revision_v2',['general_lot',c.batch]);
  }finally{await release(scopeGate);}
  try{
   const result=await workers[7].pending,entries=await scalar(c.db,'SELECT count(*) FROM private.consultation_cache_entries_v3');
   const canonicalResult=await request(workers[7],'get_order_consultation_initial_v2',['general_lot',c.batch,50,3]);
   if(kind==='permission'){assert.equal(result.error?.code,'42501');assert.equal(canonicalResult.error?.code,'42501');assert.equal(entries,0);}
   else{assert.deepEqual(clean(success(result)),clean(success(canonicalResult)));if(kind==='profile')assert.equal(entries,0);else assert.notEqual(result.value.revision,beforeRevision.revision);}
   recordScopeWindow(kind+'-change-after-initial-scope',{canonical_equal:true,cache_entries:entries,...(kind==='permission'?{sqlstate:'42501'}:{})});
  }finally{await c.db.query('UPDATE public.profiles SET permissions=$1::jsonb WHERE id=$2',[JSON.stringify(profilePermissions),c.actor]);await settings(workers[7]);}
  await free();
 }

 await settings(workers[0]);const final=success(await request(workers[0]));assert.deepEqual(clean(final),clean(await scalar(workers[0].db,'SELECT public.get_order_consultation_initial_v2($1,$2::uuid,50,3)',['general_lot',c.batch])));await free();
 report.bounds=(await c.db.query("SELECT count(*)::int entries,count(DISTINCT slot_id)::int slots,coalesce(sum(octet_length(payload::text)),0)::bigint bytes,coalesce(max(octet_length(payload::text)),0)::int largest_payload,min(slot_id)::int first_slot,max(slot_id)::int last_slot FROM private.consultation_cache_entries_v3 WHERE kind='general_lot' AND target_id=$1",[c.batch])).rows[0];
 assert.ok(report.bounds.entries>=1&&report.bounds.entries<=32);assert.equal(report.bounds.entries,report.bounds.slots);assert.ok(report.bounds.bytes<=8388608&&report.bounds.largest_payload<=262144&&report.bounds.first_slot>=0&&report.bounds.last_slot<=31);
 const afterProof=await assertInstalledHotPath(c.db);assert.deepEqual(afterProof,report.hot_path);const {hot_path_sha256:afterHotPath,...coreAfter}=afterProof;report.core_fragments_after=coreAfter;assert.equal(afterHotPath,beforeHotPath);
 assert.equal(await call('private.consultation_cache_proven_v3'),true);report.business_after=await business();assert.deepEqual(report.business_after,report.business_before);
 record('admission-bounds-and-business-data-preserved',{tables:Object.keys(report.business_before.tables).length});
 report.same_actor_exact_dto_results=10;report.role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;assert.ok(report.role_parity.every(r=>r.parity&&r.membership_count===28));
 assert.equal(digest(await readFile(root+'/tests/consultation-cache/build-cache-hot-path.mjs')),report.builder_sha256);
 assert.equal(report.checks.length,12);
 assert.equal(report.scope_reuse_window_checks.length,5);
 report.phase='PASS';
}catch(error){report.phase='FAIL';report.error={code:error.code,message:error.message};process.exitCode=1;}
finally{
 delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 try{await c?.db.exec('ROLLBACK;SET SESSION AUTHORIZATION postgres;RESET ROLE');}catch{}
 for(const gate of heldGates){try{await c?.db.query('SELECT pg_advisory_unlock($1::bigint)',[gate]);}catch{}}
 for(const worker of workers){try{await worker.pending;await worker.db.close();}catch(error){report.worker_close_error=error.message;process.exitCode=1;}}
 try{await observer?.close();}catch(error){report.observer_close_error=error.message;process.exitCode=1;}
 try{await c?.db.close();}catch(error){report.owner_close_error=error.message;process.exitCode=1;}
 report.clusters=clusters;report.all_clusters_stopped=clusters.every(x=>x.stopped);if(!report.all_clusters_stopped){report.phase='FAIL';process.exitCode=1;}
 await save();
 console.log(JSON.stringify({phase:report.phase,source_sha:report.source_sha,technical_reader_connections:10,distinct_reader_actor_ids:1,checks:report.checks.length,cold_waiters:report.cold_waiters,hot_path:report.hot_path,all_clusters_stopped:report.all_clusters_stopped,error:report.error,result:out+'/native-cold-waiters-result.json'}));
}
