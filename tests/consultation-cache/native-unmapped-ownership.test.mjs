import {assertInstalledHotPath} from './build-cache-hot-path.mjs';
import {commonHotPathProof} from './hot-path-proof.mjs';
import {proofDirectory} from './proof-paths.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
import {guardedCandidate} from './build-guarded-candidate.mjs';
const output=proofDirectory;const results=[];for(const mutation of ['insert','update','delete','resource-move']){const root=output+'/'+mutation;await mkdir(root,{mode:0o700,recursive:true});
const report={mutation,phase:'starting',remote_calls:0,capacity_claim:false,industrial_write_equivalence:false};let c;
try{
 globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=createNativeRealCore;c=await createRealRlsCoreFixture();delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;c.owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');await c.owner();
 const call=(name,args=[])=>c.value('SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+')',args);
 await c.db.exec(await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
 const session=c.id(601),operator=c.id(602),event=c.id(603),secondSession=c.id(604);
 await c.db.query("UPDATE public.production_lots SET current_cell='CELL_B' WHERE id=$1",[c.lot]);
 await c.db.query("INSERT INTO public.operator_sessions(id,operator_id,token_hash,expires_at,auth_user_id) VALUES($1,$2,$3,now()+interval '1 day',$4)",[session,operator,'0'.repeat(64),c.actor]);
 await c.db.query("INSERT INTO public.operator_sessions(id,operator_id,token_hash,expires_at,auth_user_id) VALUES($1,$2,$3,now()+interval '1 day',$4)",[secondSession,c.id(605),'1'.repeat(64),c.actor]);
 if(mutation!=='insert')await c.db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('operator_sessions',$1,$2,'request')",[session,mutation==='update'?c.sector:c.otherSector]);
 await c.db.query("INSERT INTO public.production_collection_events(id,client_event_id,raw_value,cell_name,created_at_client,lot_id,production_order_id,operator_session_id) VALUES($1,$2,'LOCAL-READ-PROBE','CELL_A',now(),$3,$4,$5)",[event,'LOCAL-'+event,c.lot,c.order,session]);
 const triggers=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8')).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name));assert.equal(triggers.length,51);for(const t of triggers)await c.db.exec(t.definition);
 for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of triggers.filter(t=>t.definition.includes('ON public.production_entries ')))await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
 await call('private.start_consultation_projection_v2');await call('private.backfill_consultation_projection_v2',[1000]);await call('private.activate_consultation_paging_v2');const prototype=await guardedCandidate();report.prototype_sha256=createHash('sha256').update(prototype).digest('hex');await c.db.exec(prototype);report.hot_path=await assertInstalledHotPath(c.db);
 const classes=[];for(const [actor,sector]of[[c.actor,c.sector],[c.otherActor,c.otherSector]]){await c.scope(actor,sector);classes.push(await call('private.consultation_cache_actor_class_v3'));}
 await c.owner();await c.db.query('UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],target_sectors=$2::jsonb,approved_classes=$3::jsonb',[[c.batch,c.otherBatch],JSON.stringify({[c.batch]:c.sector,[c.otherBatch]:c.otherSector}),JSON.stringify(classes)]);await call('private.consultation_cache_activate_v3');
 await c.scope(c.actor,c.sector);const warm=await call('public.get_order_consultation_initial_cached_v3',['general_lot',c.batch]);report.before_visible=JSON.stringify(warm).includes(c.piece);assert.equal(report.before_visible,['insert','update'].includes(mutation));
 const clean=x=>x===null||typeof x!=='object'?x:Array.isArray(x)?x.map(clean):Object.fromEntries(Object.entries(x).filter(([k])=>k!=='as_of').map(([k,v])=>[k,clean(v)]));
 const all=async(batch,cached)=>{const suffix=cached?'_cached_v3':'_v2';const invoke=async(fn,args)=>{try{return{ok:true,data:await call('public.'+fn+suffix,args)};}catch(e){return{ok:false,code:e.code};}};const initial=await invoke('get_order_consultation_initial',['general_lot',batch]);return[initial,await invoke('get_order_consultation_summary',['general_lot',batch]),await invoke('list_order_consultation_pieces',['general_lot',batch,initial.data.revision,null,50,{},true]),await invoke('list_order_consultation_missing',[batch,initial.data.revision,null,3,{},true])];};
 const both=async()=>{for(const [actor,sector,batch]of[[c.actor,c.sector,c.batch],[c.otherActor,c.otherSector,c.otherBatch]]){await c.scope(actor,sector);assert.deepEqual(clean(await all(batch,true)),clean(await all(batch,false)));}};
 await both();await c.owner();report.entries_before=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3');assert.equal(report.entries_before,8);
 const authority=()=>c.value("SELECT coalesce((SELECT revision FROM private.consultation_resource_revisions_v2 WHERE kind='authority' AND target_id='00000000-0000-0000-0000-000000000000'),0)");const epoch=await authority();

 await c.owner();
 if(mutation==='insert')await c.db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('operator_sessions',$1,$2,'request')",[session,c.otherSector]);
 if(mutation==='update')await c.db.query("UPDATE private.ws_ownership SET sector_id=$2 WHERE relation_name='operator_sessions' AND resource_id=$1",[session,c.otherSector]);
 if(mutation==='delete')await c.db.query("DELETE FROM private.ws_ownership WHERE relation_name='operator_sessions' AND resource_id=$1",[session]);
 if(mutation==='resource-move')await c.db.query("UPDATE private.ws_ownership SET resource_id=$2 WHERE relation_name='operator_sessions' AND resource_id=$1",[session,secondSession]);
 report.entries_after_mutation=await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3');assert.equal(report.entries_after_mutation,0);assert.equal(BigInt(await authority()),BigInt(epoch)+1n);report.authority_increment=1;

 await c.scope(c.actor,c.sector);const canonical=await call('public.get_order_consultation_initial_v2',['general_lot',c.batch]),cached=await call('public.get_order_consultation_initial_cached_v3',['general_lot',c.batch]);
 report.canonical_visible=JSON.stringify(canonical).includes(c.piece);report.cached_visible=JSON.stringify(cached).includes(c.piece);report.revision_changed=canonical.revision!==warm.revision;report.metadata_proven=await call('private.consultation_cache_proven_v3');report.counterexample=report.canonical_visible!==report.cached_visible;report.role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;assert.equal(report.counterexample,false);assert.equal(report.canonical_visible,['delete','resource-move'].includes(mutation));assert.equal(report.revision_changed,true);assert.equal(report.metadata_proven,true);await assert.rejects(call('public.list_order_consultation_pieces_cached_v3',['general_lot',c.batch,warm.revision,null,50,{},true]),e=>e.code==='40001');await both();report.dto_pairs=16;report.phase='PASS';
}catch(e){report.phase='FAIL';report.error={code:e.code,message:e.message};process.exitCode=1;}
finally{delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;await c?.db.close().catch(()=>{});report.clusters=clusters;report.all_clusters_stopped=clusters.every(c=>c.stopped);await writeFile(root+'/result.json',JSON.stringify(report,null,2)+'\n',{mode:0o600});}
results.push(report);console.log(JSON.stringify({mutation,phase:report.phase,error:report.error,entries_before:report.entries_before,entries_after:report.entries_after_mutation,canonical_visible:report.canonical_visible,cached_visible:report.cached_visible,all_clusters_stopped:report.all_clusters_stopped}));if(process.exitCode)break;}
const hot_path=commonHotPathProof(results.map(r=>r.hot_path));
const summary={hot_path,clusters,phase:results.length===4&&results.every(r=>r.phase==='PASS')&&clusters.every(c=>c.stopped)?'PASS':'FAIL',cases:results,remote_calls:0,capacity_claim:false,industrial_write_equivalence:false,all_clusters_stopped:clusters.every(c=>c.stopped)};await writeFile(output+'/result.json',JSON.stringify(summary,null,2)+'\n',{mode:0o600});console.log(JSON.stringify({phase:summary.phase,cases:results.length,all_clusters_stopped:summary.all_clusters_stopped}));if(summary.phase!=='PASS')process.exitCode=1;
