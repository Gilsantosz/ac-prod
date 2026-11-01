import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createFixture,id,load} from './fixture.mjs';
import {seedBatchMetrics} from './batch-seed.mjs';
import {validateDashboardBatchManifest,assertDashboardBatchSnapshot,assertDashboardBatchScope,mergeDashboardBatchMetrics} from '../../src/lib/dashboardExternalCompletionPartitions.mjs';

const legacy=JSON.parse(await readFile(new URL('./contract.json',import.meta.url),'utf8'));
const contract=JSON.parse(await readFile(new URL('./batch-contract.json',import.meta.url),'utf8'));
const migration=await load('migrations/'+contract.migration),rollback=await load('rollbacks/'+contract.migration);
const db=await createFixture(legacy);
const nested=sql=>sql.replace(/^BEGIN;\n/m,'').replace(/^COMMIT;\n/m,'');
let checks=0;
const same=(a,b,note)=>{assert.deepEqual(a,b,note);checks++;};
const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
const own=()=>db.exec('RESET ROLE');
const range={from:'2026-10-01',to:'2026-10-30'},params=[range.from,range.to];
let context;
const actor=async(uid=context.actor,sector=context.sector,role='authenticated')=>{
 await own();await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('test.sector',$3,false)",[uid||'',role,sector||'']);await db.exec('SET ROLE '+role);
};
const manifest=async()=>validateDashboardBatchManifest(await value('SELECT public.get_dashboard_external_completion_manifest_v2($1::date,$2::date) value',params),range);
const part=async batch=>value('SELECT public.get_dashboard_external_completion_batch_v2($1::date,$2::date,$3::uuid) value',[...params,batch.id]);
const marker=()=>value('SELECT public.get_dashboard_external_completion_release_v2() value');
const facts=()=>value(`SELECT jsonb_build_object('decisions',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM private.external_packaging_decisions d),'cache',(SELECT jsonb_agg(to_jsonb(c) ORDER BY decision_id) FROM private.external_completion_decision_projections c),'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i)) value`);
const tx=async run=>{await own();await db.exec('BEGIN');try{await run();}finally{await db.exec('ROLLBACK');await own();}};
try{
 await db.exec(await load('migrations/'+legacy.migration));context=await seedBatchMetrics(db);
 const before=await facts();
 const metadata=await value("SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) value FROM pg_proc p WHERE oid IN('private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure,'public.get_dashboard_external_completion_metrics_v1(date,date)'::regprocedure)");
 for(const mutation of [
  'GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_metrics_v1(date,date) TO anon',
  'GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) TO anon',
  'ALTER FUNCTION private.dashboard_external_completion_metrics_v1(date,date) PARALLEL SAFE',
  "ALTER FUNCTION private.dashboard_external_completion_metrics_v1(date,date) SET search_path=public",
  'GRANT SELECT ON private.external_completion_decision_projections TO authenticated',
  'ALTER TABLE private.external_completion_decision_projections DISABLE ROW LEVEL SECURITY',
  'ALTER TABLE private.external_completion_decision_projections FORCE ROW LEVEL SECURITY',
  'ALTER TABLE private.external_packaging_decisions DISABLE TRIGGER external_completion_decision_projection_refresh',
  'DROP INDEX private.external_packaging_history_piece',
 ])await tx(async()=>{await db.exec(mutation);await assert.rejects(db.exec(nested(migration)),e=>/DASHBOARD_BATCH_V2_/.test(e.message));checks++;});
 await db.exec(migration);
 same((await marker()).ready,true,'all function bodies, owner/ACL/config, cache privacy, trigger and existing index match');
 same((await marker()).marker_body_md5,contract.markerBody,'official gate seals marker body');
 same(await facts(),before,'installation changes no source or derived facts');
 same(await value("SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) value FROM pg_proc p WHERE oid IN('private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure,'public.get_dashboard_external_completion_metrics_v1(date,date)'::regprocedure)"),metadata,'v1 function and wrapper unchanged');
 await actor();
 const first=await manifest(),parts=[];same(first.batches.length,2,'two independent batches');
 for(const batch of first.batches){const item=await part(batch);assertDashboardBatchScope(batch,item);parts.push(item);}
 assertDashboardBatchSnapshot(first,await manifest());checks++;
 same(mergeDashboardBatchMetrics(first,parts),await value('SELECT public.get_dashboard_external_completion_metrics_v1($1::date,$2::date) value',params),'full v1 JSON, decimal measures and mixed provenance agree');
 for(const statement of [
  "UPDATE private.external_packaging_decisions SET processed_at=processed_at+interval '1 second' WHERE id=(SELECT min(id) FROM private.external_packaging_decisions)",
  "UPDATE private.external_completion_decision_projections SET match_context=match_context||'{\"test\":true}'::jsonb",
  'UPDATE private.external_packaging_evidence SET proven=NOT proven',
  "UPDATE public.pcp_import_rows SET normalized_payload=normalized_payload||'{\"test\":true}'::jsonb",
  "UPDATE public.pcp_piece_images SET diagram_analysis=diagram_analysis||'{\"test\":true}'::jsonb",
  'UPDATE public.production_lot_items SET edge_meters=2',
  "INSERT INTO public.production_stage_readings SELECT piece,'approved','Corte' FROM batch_seed LIMIT 1",
  "INSERT INTO public.lot_step_events SELECT lot,'finish',1,'cut' FROM batch_seed LIMIT 1",
  "INSERT INTO public.production_entries(lot_id,approval_status,is_manual,entry_mode,produced,step_code) SELECT lot,'valid',true,'manual',1,'cut' FROM batch_seed LIMIT 1",
  "UPDATE public.routing_steps SET active=false WHERE code='cut'",
  "UPDATE public.cells SET name=name||' atualizado' WHERE name='Bordo'",
  "UPDATE public.promob_import_batches SET general_lot_code=general_lot_code||' atualizado'",
  "UPDATE public.production_lots SET order_number=order_number||' atualizado'",
  "UPDATE public.production_pieces SET traceability_code=traceability_code||'X'",
 ])await tx(async()=>{
  await actor();const start=await manifest();await own();await db.exec(statement);await actor();const end=await manifest();
  assert.throws(()=>assertDashboardBatchSnapshot(start,end),e=>e.code==='40001',statement);checks++;
 });
 // Timestamp-only updates bypass the existing projection trigger's refresh path.
 await tx(async()=>{
  const cache=await value('SELECT jsonb_agg(to_jsonb(c) ORDER BY decision_id) value FROM private.external_completion_decision_projections c');
  await db.exec("UPDATE private.external_packaging_decisions SET processed_at=processed_at+interval '1 second'");
  same(await value('SELECT jsonb_agg(to_jsonb(c) ORDER BY decision_id) value FROM private.external_completion_decision_projections c'),cache,'source clock fence does not rely on projection refresh');
 });
 // An access change during a part is rejected even when restored before the final manifest.
 await tx(async()=>{
  await actor();const start=await manifest(),batch=start.batches[0];await own();
  await db.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces' AND resource_id=(SELECT min(piece::text) FROM batch_seed WHERE batch=$2::uuid)",[id(11),batch.id]);
  await actor();const changed=await part(batch);assert.throws(()=>assertDashboardBatchScope(batch,changed),e=>e.code==='40001');checks++;
  await own();await db.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces'",[context.sector]);
  await actor();assertDashboardBatchSnapshot(start,await manifest());checks++;
 });
 for(const mutation of [
  'GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) TO anon',
  "ALTER FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) SET search_path=public",
  'GRANT SELECT ON private.external_completion_decision_projections TO authenticated',
  'ALTER TABLE private.external_packaging_decisions DISABLE TRIGGER external_completion_decision_projection_refresh',
  'DROP INDEX private.external_packaging_history_piece',
 ])await tx(async()=>{await db.exec(mutation);same((await marker()).ready,false,'post-install drift blocks publication');await assert.rejects(db.exec(nested(rollback)),e=>/DASHBOARD_BATCH_V2_RELEASE_CONTRACT_CHANGED/.test(e.message));checks++;});
 for(const role of ['anon','service_role']){
  await actor(context.actor,context.sector,role);
  for(const call of [manifest,()=>part(first.batches[0])]){await assert.rejects(call(),e=>e.code==='42501'||/permission denied/.test(e.message));checks++;}
 }
 await actor(null,context.sector,'anon');same((await marker()).ready,true,'anonymous gate reads metadata only, without a business identity');
 await own();
 for(const [sql,args] of [["UPDATE public.profiles SET active=false WHERE id=$1",[context.actor]],['DELETE FROM private.grants WHERE profile_id=$1',[context.actor]]])await tx(async()=>{
  await db.query(sql,args);await actor();
  for(const call of [manifest,()=>part(first.batches[0])]){
   await db.exec('SAVEPOINT permission_attempt');await assert.rejects(call(),e=>e.code==='42501');checks++;
   await db.exec('ROLLBACK TO SAVEPOINT permission_attempt;RELEASE SAVEPOINT permission_attempt');
  }
 });
 await actor(context.otherActor);const differentActor=await manifest();assert.notEqual(first.batches[0].scope,differentActor.batches[0].scope);checks++;
 await actor();same((await part({id:id(99)})).metrics.entries,[],'foreign or nonexistent batch never bypasses the real authorization filter');
 await own();same(await facts(),before,'every read and rolled-back mutation preserves facts');
 await db.exec(rollback);same(await value("SELECT to_regprocedure('public.get_dashboard_external_completion_manifest_v2(date,date)') value"),null,'guarded rollback removes only additive APIs');
 same(await facts(),before,'rollback retains all facts and projection rows');await db.exec(migration);same((await marker()).ready,true,'reapply restores exact release');
 console.log(JSON.stringify({suite:'dashboard-batch-contract',checks,status:'PASS',synthetic:true,remote_calls:0,marker_body_md5:contract.markerBody}));
}finally{await db.close();}
