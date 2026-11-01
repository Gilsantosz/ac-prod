import {cacheHotPathCandidate,assertInstalledHotPath} from './build-cache-hot-path.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {proofPath} from './proof-paths.mjs';
import {createHash} from 'node:crypto';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';

const report={phase:'bootstrap',remote_calls:0,capacity_claim:false,industrial_write_equivalence:false,checks:[]};
const fixMode=process.env.LEOFLOW_LOCAL_EXTERNAL_EVIDENCE_FIX==='1';
let c;
try{
 c=await createRealRlsCoreFixture();
 c.owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres; RESET ROLE');
 const call=(name,args=[])=>c.value(`SELECT ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')})`,args);
 const contains=(data,piece)=>JSON.stringify(data).includes(piece);
 const outcome=async(name,target)=>{try{return{ok:true,data:await call(name,['general_lot',target])};}
  catch(error){return{ok:false,code:error.code,message:error.message};}};
 await c.owner();
 if(fixMode){
  report.phase='apply-guarded-local-entry-scope-fix';
  const original=c.functions.find(f=>f.name==='consultation_scope_keys_v2');
  const metadata=()=>c.db.query(`SELECT md5(prosrc) AS source_md5,proacl::text AS acl,proowner,prosecdef,proconfig
    FROM pg_proc WHERE oid='private.consultation_scope_keys_v2(jsonb,text)'::regprocedure`);
  const before=(await metadata()).rows[0];
  assert.equal(before.source_md5,original.source_md5,'captured resolver baseline is exact');
  const marker=' IF p_row IS NULL THEN RETURN; END IF;';
  assert.equal(original.definition.split(marker).length,2);
  const addition=`
 IF p_relation='external_packaging_evidence' THEN
  SELECT imported.batch_id INTO batch FROM private.external_packaging_imports imported WHERE imported.id=(p_row->>'import_id')::uuid;
  IF batch IS NOT NULL THEN RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(jsonb_build_object('batch_id',batch),'external_packaging_imports'); END IF;
  SELECT to_jsonb(p) INTO p_row FROM public.production_pieces p WHERE p.id=(p_row->>'piece_id')::uuid;
  RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(p_row,'production_pieces');
  RETURN;
 END IF;`;
  const patched=await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8');
  await writeFile(proofPath('combined-output-external-evidence-scope-fix.sql'),patched,{mode:0o600});
  await c.db.exec(patched);
  const after=(await metadata()).rows[0];
  assert.deepEqual({...after,source_md5:null},{...before,source_md5:null},'owner,ACL,security and configuration are unchanged');
  report.resolver_patch={baseline_md5:before.source_md5,patched_md5:after.source_md5,acl_owner_security_preserved:true};
 }
 await c.db.query('UPDATE public.production_lots SET current_cell=NULL WHERE id=$1',[c.lot]);
 await c.db.query("UPDATE public.production_pieces SET current_stage='completed',status='completed',packaging_status='packed',completed_steps=ARRAY['cut','edge','packaging'] WHERE id=$1",[c.piece]);
 const cutCell=c.id(103),imported=c.id(104);
 await c.db.query("INSERT INTO public.cells(id,name) VALUES($1,'cut')",[cutCell]);
 await c.db.query('INSERT INTO public.sector_cells(sector_id,cell_id) VALUES($1,$2)',[c.sector,cutCell]);
 const capturedText=await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8');
 report.trigger_catalog_sha256=createHash('sha256').update(capturedText).digest('hex');
 const derived=JSON.parse(capturedText).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name)
  && t.definition.endsWith('EXECUTE FUNCTION private.track_consultation_revision_v2()'));
 assert.equal(derived.length,51);
 for(const trigger of derived)await c.db.exec(trigger.definition);
 if(fixMode){const templates=derived.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(templates.length,3);
  for(const t of templates)await c.db.exec(t.definition.replace('ON public.production_entries ','ON private.external_packaging_evidence '));
  report.additional_evidence_triggers=3;
 }

 const extraTemplates=derived.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(extraTemplates.length,3);
 for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of extraTemplates){
  if(!await c.value('SELECT EXISTS(SELECT1 FROM pg_trigger WHERE tgrelid=$1::regclass AND tgname=$2)'.replace('SELECT1','SELECT 1'),[table,t.name]))await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
 }
 report.derived_revision_triggers_installed=derived.length;
 await call('private.start_consultation_projection_v2');
 await call('private.backfill_consultation_projection_v2',[1000]);
 await call('private.activate_consultation_paging_v2');
 await c.scope(c.actor,c.sector);
 const withoutEntry=await outcome('public.get_order_consultation_initial_v2',c.batch);
 assert.ok(!withoutEntry.ok||!contains(withoutEntry.data,c.piece),'no alternate path grants access');
 report.checks.push('the target piece is hidden without the official external ledger');
 await c.owner();
 await c.db.query(`INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,file_hash,file_bytes,mapping,state,created_by,fingerprint)
  VALUES($1,$2,$3,'LOCAL.csv',$4,$5,'{}','completed',$6,$4)`,[imported,c.batch,c.sector,'a'.repeat(64),Buffer.from('x'),c.actor]);
 await c.db.query(`INSERT INTO private.external_packaging_decisions(id,import_id,root_piece_id,piece_id,action,route_prefix,processed,result)
  VALUES(1,$1,$2,$2,'complete',ARRAY['cut','edge','packaging'],true,'externally_completed')`,[imported,c.piece]);
 for(const step of ['cut','edge','packaging'])await c.db.query('INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven) VALUES($1,$2,$3,true)',[imported,c.piece,step]);
 await c.scope(c.actor,c.sector);
 const withEntry=await outcome('public.get_order_consultation_initial_v2',c.batch);
 assert.ok(withEntry.ok&&contains(withEntry.data,c.piece),'the captured external ledger path grants the piece');
 report.checks.push('the official external ledger is the sole access path');
 await c.owner();
 report.phase='cache-install';
 const hotPathCandidate=await cacheHotPathCandidate();report.candidate_sha256=hotPathCandidate.candidate_sha256;await c.db.exec(hotPathCandidate.sql);report.hot_path=await assertInstalledHotPath(c.db);

 const cleanDto=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(cleanDto):Object.fromEntries(Object.entries(x).filter(([k])=>k!=='as_of').map(([k,v])=>[k,cleanDto(v)]));
 const allDto=async(batch,cached)=>{
  const suffix=cached?'_cached_v3':'_v2';
  const invoke=async(fn,args)=>{try{return{ok:true,data:await call('public.'+fn+suffix,args)};}catch(e){return{ok:false,code:e.code,message:e.message.split('\n').find(x=>x.includes('ERROR:'))?.replace(/^.*?ERROR:\s*/,'')||e.message.split('\n')[0]};}};
  const initial=await invoke('get_order_consultation_initial',['general_lot',batch]);const token=initial.data?.revision||'unavailable';
  return [initial,await invoke('get_order_consultation_summary',['general_lot',batch]),await invoke('list_order_consultation_pieces',['general_lot',batch,token,null,50,{},true]),await invoke('list_order_consultation_missing',[batch,token,null,3,{},true])];
 };
 const equalAll=async()=>{for(const [actor,sector,batch]of[[c.actor,c.sector,c.batch],[c.otherActor,c.otherSector,c.otherBatch]]){await c.scope(actor,sector);assert.deepEqual(cleanDto(await allDto(batch,true)),cleanDto(await allDto(batch,false)));}};

 const classes=[];
 for(const [user,sector]of[[c.actor,c.sector],[c.otherActor,c.otherSector]]){
  await c.scope(user,sector);classes.push(await call('private.consultation_cache_actor_class_v3'));
 }
 await c.owner();
 await c.db.query(`UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb`,
  [[c.batch,c.otherBatch],JSON.stringify({[c.batch]:c.sector,[c.otherBatch]:c.otherSector}),JSON.stringify(classes)]);
 await call('private.consultation_cache_activate_v3');
 await c.scope(c.actor,c.sector);
 const warmA=await outcome('public.get_order_consultation_initial_cached_v3',c.batch);
 assert.ok(warmA.ok&&contains(warmA.data,c.piece));
 await c.scope(c.otherActor,c.otherSector);
 const warmB=await outcome('public.get_order_consultation_initial_cached_v3',c.otherBatch);
 assert.ok(warmB.ok&&contains(warmB.data,c.otherPiece));
 await c.owner();
 await equalAll();await c.owner();
 report.independent_entries_before=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3 WHERE target_id=$1',[c.otherBatch]);
 report.entries_before=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3');
 report.phase='remove-one-prefix-evidence';
 await c.db.query("DELETE FROM private.external_packaging_evidence WHERE import_id=$1 AND piece_id=$2 AND step_code='edge'",[imported,c.piece]);
 report.entries_after=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3');
 await c.scope(c.actor,c.sector);
 const canonical=await outcome('public.get_order_consultation_initial_v2',c.batch);
 const cached=await outcome('public.get_order_consultation_initial_cached_v3',c.batch);
 report.canonical_piece_visible=canonical.ok&&contains(canonical.data,c.piece);
 report.cached_piece_visible=cached.ok&&contains(cached.data,c.piece);
 assert.equal(report.canonical_piece_visible,false,'canonical access is removed by the real rule');
 report.counterexample_observed=report.cached_piece_visible===true;
 assert.equal(report.counterexample_observed,!fixMode,fixMode?'the local fix must remove stale access':'baseline reproduction must show the documented gap');
 if(fixMode)assert.equal(Number(report.entries_after),Number(report.independent_entries_before),'only the affected resource is evicted, all independent cached DTOs retained');
 await c.scope(c.otherActor,c.otherSector);
 assert.deepEqual(await outcome('public.get_order_consultation_initial_cached_v3',c.otherBatch),warmB);
 report.checks.push('unrelated resource retains its exact cached DTO');
 await equalAll();report.full_dto_equivalence={actors:2,operations:['initial','summary','pieces','missing'],before_and_after:true,pairs:16};
 report.phase=fixMode?'local-external-evidence-fix-pass':'documented-counterexample-reproduced';
}catch(error){report.failure_phase=report.phase;report.phase='failed';report.error={code:error.code||null,message:error.message,where:error.where||null};process.exitCode=1;}
finally{await writeFile(proofPath('combined-external-evidence-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});await c?.db.close();}
console.log(JSON.stringify(report));
