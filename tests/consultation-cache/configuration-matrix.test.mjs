import {cacheHotPathCandidate,assertInstalledHotPath} from './build-cache-hot-path.mjs';
import {commonHotPathProof} from './hot-path-proof.mjs';
import {proofPath} from './proof-paths.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';

// Local derived-state proof only. Industrial mutation triggers remain omitted.
const report={phase:'running',remote_calls:0,capacity_claim:false,industrial_write_equivalence:false,cases:[],hot_path_fixtures:[]};
const source=await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8');
report.trigger_catalog_sha256=createHash('sha256').update(source).digest('hex');
const triggers=JSON.parse(source).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name)&&t.definition.endsWith('EXECUTE FUNCTION private.track_consultation_revision_v2()'));
assert.equal(triggers.length,51);
const hotPathCandidate=await cacheHotPathCandidate(),prototype=hotPathCandidate.sql;report.candidate_sha256=hotPathCandidate.candidate_sha256;
report.prototype_sha256=createHash('sha256').update(prototype).digest('hex');
const scenarios=['control-update','control-delete','control-insert','edge-insert','edge-update','edge-delete','relation-insert','relation-update','relation-delete'];
for(const name of scenarios){
 let c;const result={name,status:'running'};report.cases.push(result);
 try{
  c=await createRealRlsCoreFixture();c.owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres; RESET ROLE');
  const call=(fn,args=[])=>c.value(`SELECT ${fn}(${args.map((_,i)=>'$'+(i+1)).join(',')})`,args);
  const initial=async(fn,batch)=>{try{return{ok:true,data:await call(fn,['general_lot',batch])};}catch(e){return{ok:false,code:e.code};}};
  const visible=(data,piece)=>data.ok&&JSON.stringify(data.data).includes(piece);
  const revision=async()=>{await c.owner();return(await c.db.query('SELECT kind,target_id,revision::text FROM private.consultation_resource_revisions_v2 ORDER BY kind,target_id')).rows;};
  await c.owner();
  const f=c.functions.find(f=>f.name==='consultation_scope_keys_v2');
  const before=(await c.db.query("SELECT md5(prosrc) AS source_md5,proacl::text AS acl,proowner,prosecdef,proconfig FROM pg_proc WHERE oid='private.consultation_scope_keys_v2(jsonb,text)'::regprocedure")).rows[0];
  assert.equal(before.source_md5,'c030e33ab3223b60e6c187bbdeeee6b8');assert.equal(before.source_md5,f.source_md5);
  const marker=' IF p_row IS NULL THEN RETURN; END IF;';assert.equal(f.definition.split(marker).length,2);
  await c.db.exec(await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
  const after=(await c.db.query("SELECT md5(prosrc) AS source_md5,proacl::text AS acl,proowner,prosecdef,proconfig FROM pg_proc WHERE oid='private.consultation_scope_keys_v2(jsonb,text)'::regprocedure")).rows[0];
  assert.deepEqual({...before,source_md5:null},{...after,source_md5:null});result.resolver_md5=after.source_md5;
  // A third independent resource proves a link movement does not flush all cache.
  const cb=c.id(201),co=c.id(202),cl=c.id(203),cp=c.id(204),entry=c.id(205);
  await c.db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,status,file_name) VALUES($1,'000003','processed','synthetic-c.xml')",[cb]);
  await c.db.query("INSERT INTO public.production_orders(id,order_code,order_number) VALUES($1,'000003','000003')",[co]);
  await c.db.query("INSERT INTO public.production_lots(id,order_id,production_order_id,pcp_import_batch_id,lot_code,current_cell,current_stage) VALUES($1,$2,$2,$3,'000003.1','CELL_B','cut')",[cl,co,cb]);
  await c.db.query("INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_name,quantity,is_active,lot_id,production_order_id,pcp_import_batch_id,route_steps,completed_steps) VALUES($1,'000000000000000000000000003','000000000000000000000000003','Synthetic C',1,true,$2,$3,$4,ARRAY['cut','edge','packaging'],ARRAY['cut'])",[cp,cl,co,cb]);
  for(const [rel,id]of[['production_pieces',cp],['production_lots',cl],['production_orders',co],['promob_import_batches',cb]])await c.db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES($1,$2,$3,'request')",[rel,id,c.otherSector]);
  if(name==='control-insert')await c.db.exec('DELETE FROM private.sector_access_control');
  if(name==='relation-insert')await c.db.exec("DELETE FROM private.ws_relations WHERE relation_name='production_entries'");
  if(name.startsWith('edge-')){
   const machine=c.id(207);
   await c.db.query("UPDATE public.production_lots SET current_cell='CELL_B' WHERE id=$1",[c.lot]);
   await c.db.query("INSERT INTO public.production_machines(id,name,cell_name) VALUES($1,'LOCAL CONFIG MATRIX','CELL_B')",[machine]);
   await c.db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_machines',$1,$2,'request')",[machine,c.otherSector]);
   await c.db.query("INSERT INTO public.production_entries(id,date,shift,cell,hour,production_order_id,machine_id) VALUES($1,'2026-10-30','1º Turno','CELL_A','08:00',$2,$3)",[entry,c.order,machine]);
   if(name==='edge-insert')await c.db.exec("DELETE FROM private.ws_edges WHERE relation_name='production_entries' AND column_name='machine_id'");
  }
  for(const t of triggers)await c.db.exec(t.definition);
 const extraTemplates=triggers.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(extraTemplates.length,3);
 for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of extraTemplates){
  if(!await c.value('SELECT EXISTS(SELECT1 FROM pg_trigger WHERE tgrelid=$1::regclass AND tgname=$2)'.replace('SELECT1','SELECT 1'),[table,t.name]))await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
 }

  await call('private.start_consultation_projection_v2');await call('private.backfill_consultation_projection_v2',[1000]);await call('private.activate_consultation_paging_v2');
  await c.db.exec(prototype);result.hot_path=await assertInstalledHotPath(c.db);report.hot_path_fixtures.push(result.hot_path);
  const classes=[];for(const [user,sector]of[[c.actor,c.sector],[c.otherActor,c.otherSector]]){await c.scope(user,sector);classes.push(await call('private.consultation_cache_actor_class_v3'));}
  await c.owner();await c.db.query('UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb',[[c.batch,cb],JSON.stringify({[c.batch]:c.sector,[cb]:c.otherSector}),JSON.stringify(classes)]);
  await call('private.consultation_cache_activate_v3');
  await c.scope(c.actor,c.sector);const warmA=await initial('public.get_order_consultation_initial_cached_v3',c.batch);assert.equal(visible(warmA,c.piece),!['edge-update','edge-delete'].includes(name));
  await c.scope(c.otherActor,c.otherSector);const warmC=await initial('public.get_order_consultation_initial_cached_v3',cb);assert.ok(visible(warmC,cp));
  const clean=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(clean):Object.fromEntries(Object.entries(x).filter(([k])=>k!=='as_of').map(([k,v])=>[k,clean(v)]));
  const operations=(batch,token)=>[
   ['get_order_consultation_summary_v2',['general_lot',batch]],
   ['list_order_consultation_pieces_v2',['general_lot',batch,token,null,50,{},true]],
   ['list_order_consultation_missing_v2',[batch,token,null,3,{},true]],
  ];
  const dto=async(fn,args)=>{try{return{ok:true,data:await call('public.'+fn,args)};}catch(e){return{ok:false,code:e.code};}};
  const warmOther=[];
  for(const [user,sector,batch,initialData]of[[c.actor,c.sector,c.batch,warmA],[c.otherActor,c.otherSector,cb,warmC]]){
   await c.scope(user,sector);
   for(const [fn,args]of operations(batch,initialData.data.revision)){
    const expected=await dto(fn,args);const cached=await dto(fn.replace('_v2','_cached_v3'),args);
    assert.deepEqual(clean(cached),clean(expected));assert.deepEqual(await dto(fn.replace('_v2','_cached_v3'),args),cached);
    if(batch===cb)warmOther.push({fn,args,result:cached});
   }
  }
  await c.scope(c.actor,c.sector);const actorClassBefore=await call('private.consultation_cache_actor_class_v3');
  const revBefore=await revision();result.entries_before=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3');
  const independentEntries=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3 WHERE target_id=$1',[cb]);
  if(name==='control-update')await c.db.exec('UPDATE private.sector_access_control SET enforced=false');
  if(name==='control-delete')await c.db.exec('DELETE FROM private.sector_access_control');
  if(name==='control-insert')await c.db.exec('INSERT INTO private.sector_access_control(singleton,enforced) VALUES(true,true)');
  if(name==='edge-insert')await c.db.exec("INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES('production_entries','machine_id','production_machines')");
  if(name==='edge-update')await c.db.exec("UPDATE private.ws_edges SET parent_relation='production_orders' WHERE relation_name='production_entries' AND column_name='machine_id'");
  if(name==='edge-delete')await c.db.exec("DELETE FROM private.ws_edges WHERE relation_name='production_entries' AND column_name='machine_id'");
  if(name==='relation-insert')await c.db.exec("INSERT INTO private.ws_relations(relation_name,kind) VALUES('production_entries','r')");
  if(name==='relation-update')await c.db.exec("UPDATE private.ws_relations SET kind='v' WHERE relation_name='production_entries'");
  if(name==='relation-delete')await c.db.exec("DELETE FROM private.ws_relations WHERE relation_name='production_entries'");
  result.entries_after_mutation=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3');
  assert.equal(Number(result.entries_after_mutation),0,'global authorization configuration atomically clears all entries');
  assert.equal(await call('private.consultation_cache_proven_v3'),true,'ordinary metadata writes keep the semantic catalog proof valid');
  const revAfter=await revision();
  const rv=(rows,kind,id)=>BigInt(rows.find(r=>r.kind===kind&&r.target_id===id)?.revision||'0');
  const zero='00000000-0000-0000-0000-000000000000';
  assert.equal(rv(revAfter,'authority',zero),rv(revBefore,'authority',zero)+1n,'the authority stamp advances once');
  for(const [kind,id]of[['order',c.order],['lot',c.lot],['general_lot',c.batch],['order',co],['lot',cl],['general_lot',cb]])assert.equal(rv(revAfter,kind,id),rv(revBefore,kind,id),'global configuration does not scan and rewrite each resource counter');
  await c.scope(c.actor,c.sector);assert.deepEqual(await call('private.consultation_cache_actor_class_v3'),actorClassBefore,'profile class stays identical so the epoch, not a class miss, invalidates stale data');
  for(const user of[c.actor,c.cohortActor]){
   await c.scope(user,c.sector);const canonical=await initial('public.get_order_consultation_initial_v2',c.batch);const cached=await initial('public.get_order_consultation_initial_cached_v3',c.batch);
   assert.equal(visible(canonical,c.piece),name!=='edge-insert');assert.equal(visible(cached,c.piece),visible(canonical,c.piece));
   assert.deepEqual(clean(cached),clean(canonical),'full initial DTO or error agrees under the same actor');
   for(const [fn,args]of operations(c.batch,canonical.data.revision)){
    assert.deepEqual(clean(await dto(fn.replace('_v2','_cached_v3'),args)),clean(await dto(fn,args)),'summary/pieces/missing preserve all canonical fields');
   }
   if(user===c.actor){
    const oldArgs=['general_lot',c.batch,warmA.data.revision,null,50,{},true];
    assert.deepEqual(await dto('list_order_consultation_pieces_v2',oldArgs),{ok:false,code:'40001'});
    assert.deepEqual(await dto('list_order_consultation_pieces_cached_v3',oldArgs),{ok:false,code:'40001'});
   }
  }
  await c.scope(c.otherActor,c.otherSector);
  const afterC=await initial('public.get_order_consultation_initial_cached_v3',cb),canonicalC=await initial('public.get_order_consultation_initial_v2',cb);
  assert.deepEqual(clean(afterC),clean(canonicalC));assert.notEqual(afterC.data.revision,warmC.data.revision);
  const business=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(business):Object.fromEntries(Object.entries(x).filter(([k])=>!['as_of','revision'].includes(k)).map(([k,v])=>[k,business(v)]));
  assert.deepEqual(business(afterC),business(warmC),'control business data is stable under the new global epoch');
  for(const [fn,args]of operations(cb,afterC.data.revision))assert.deepEqual(clean(await dto(fn.replace('_v2','_cached_v3'),args)),clean(await dto(fn,args)));
  result.status='pass';result.authority_increment=1;result.equivalent_actors=2;result.control_business_data_preserved=true;result.actor_class_unchanged=true;result.dto_operations=['initial','summary','pieces','missing'];result.old_token_rejected='40001';
 }catch(e){result.status='failed';result.error={code:e.code||null,message:e.message,where:e.where||null};process.exitCode=1;}
 finally{await c?.db.close();}
 console.log(JSON.stringify(result));
 if(process.exitCode)break;
}
if(!process.exitCode)report.hot_path=commonHotPathProof(report.hot_path_fixtures,{expectedHotPathSha:hotPathCandidate.hot_path_sha256});
report.phase=process.exitCode?'failed':'local-configuration-authority-matrix-pass';
await writeFile(proofPath('configuration-matrix-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
console.log(JSON.stringify({phase:report.phase,pass:report.cases.filter(c=>c.status==='pass').length,total:report.cases.length}));
