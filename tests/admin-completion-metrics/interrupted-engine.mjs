import assert from 'node:assert/strict';
import { setup, read, migrationNames, family, actor, owner, rpc, value, id } from '../admin-batch-completion/setup.mjs';
import { extractFunction } from './fixture.mjs';
export async function testInterruptedEngineMetrics() {
 const db=await setup();let checks=0;const same=(a,b,note)=>{assert.deepEqual(a,b,note);checks++;};
try{
 // Current metrics uses the real text ownership resource key. Keep this fixture's
 // synthetic boundary equivalent while adapting its older UUID-key representation.
 await db.exec('ALTER TABLE private.ws_ownership ALTER COLUMN resource_id TYPE text USING resource_id::text');
 for(const name of ['ws_matches','ws_matches_in_sector','ws_infer_sector']){
  const source=await value(db,"SELECT pg_get_functiondef(oid) FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname=$1",[name]);
  await db.exec(source.replaceAll('o.resource_id','o.resource_id::uuid'));
 }
 await db.exec(`CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT public.get_my_role()='admin'$$;
 CREATE FUNCTION public.profile_can_access_cell(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
 UPDATE public.profiles SET permissions=permissions||'{"view_dashboards":true}'::jsonb;`);
 const cache=await read('supabase/migrations/20261020165645_dashboard_decision_projection_cache.sql');
 await db.exec(cache.slice(cache.indexOf('CREATE TABLE private.external_completion_decision_projections'),cache.indexOf('CREATE FUNCTION private.external_completion_snapshot_projection_v1')));
 await db.exec(extractFunction(cache,'private.external_completion_snapshot_projection_v1(','projection'));
 const metadata=await read('supabase/migrations/20261020172130_dashboard_projection_metadata.sql');await db.exec(metadata.slice(metadata.indexOf('ALTER TABLE private.external_completion_decision_projections'),metadata.indexOf('CREATE OR REPLACE FUNCTION private.refresh_external_completion_decision_projection_v1')));
 const audit=await read('supabase/migrations/20261020184512_dashboard_snapshot_audit_projection.sql');await db.exec(audit.slice(audit.indexOf('ALTER TABLE private.external_completion_decision_projections'),audit.indexOf('CREATE FUNCTION private.external_completion_audit_projection_v1')));
 await db.exec(extractFunction(audit,'private.external_completion_audit_projection_v1(','audit_projection'));await db.exec(extractFunction(audit,'private.refresh_external_completion_decision_projection_v1()','refresh'));
 await db.exec(`REVOKE ALL ON FUNCTION private.external_completion_snapshot_projection_v1(jsonb,boolean),private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb),private.refresh_external_completion_decision_projection_v1() FROM PUBLIC,anon,authenticated,service_role;
 CREATE TRIGGER external_completion_decision_projection_refresh AFTER INSERT OR UPDATE ON private.external_packaging_decisions FOR EACH ROW EXECUTE FUNCTION private.refresh_external_completion_decision_projection_v1();`);
 const {migration:metrics}=JSON.parse(await read('tests/admin-completion-metrics/contract.json'));await db.exec(extractFunction(await read('supabase/rollbacks/'+metrics),'private.dashboard_external_completion_metrics_v1('));
 await db.exec(`REVOKE ALL ON FUNCTION private.dashboard_external_completion_metrics_v1(date,date) FROM PUBLIC,anon,service_role;GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_metrics_v1(date,date) TO authenticated;
 CREATE FUNCTION public.get_dashboard_external_completion_metrics_v1(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
 SELECT private.dashboard_external_completion_metrics_v1(p_from,p_to)
$function$; REVOKE ALL ON FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) FROM PUBLIC,anon,service_role;GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) TO authenticated;`);
 for(const name of migrationNames)await db.exec(await read('supabase/migrations/'+name));await db.exec(await read('supabase/migrations/'+metrics));
 for(const [n,code,name]of [[210,'cut','Corte'],[211,'packaging','Embalagem'],[212,'shipping','Expedição'],[213,'canal','Canal']]){
  await db.query('INSERT INTO cells(id,name) VALUES($1,$2)',[id(n),name]);await db.query('INSERT INTO routing_steps(code,name,sequence,cell_id) VALUES($1,$2,$3,$4)',[code,name,n,id(n)]);
 }
 const day=await value(db,"SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text");
 const results=[];
 const metricsFor=()=>rpc(db,'get_dashboard_external_completion_metrics_v1',[day,day]);
 const operationsFor=(data,batch)=>data.entries.filter(e=>e.batch_id===batch&&e.metric_unit==='pieces').reduce((sum,e)=>sum+e.produced,0);
 const f=await family(db,460,27,{route:['cut','packaging']});
 await actor(db);let p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);
 same(operationsFor(await metricsFor(),f.batch),0,'preview contributes no operations');
 await rpc(db,'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Validação de interrupção e nova declaração.',p.confirmation_text]);
 const first=await rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]);
 same(first.processed,25,'real engine applies exactly one chunk');
 same(first.state,'applying','two pieces remain pending');
 const applying=await metricsFor();same(operationsFor(applying,f.batch),50,'only the 25 committed pieces contribute their two stages');
 await rpc(db,'stop_admin_batch_completion_v1',[p.job_id]);
 same(await metricsFor(),applying,'stopping preserves already committed application facts');
 const fresh=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);
 same(await metricsFor(),applying,'a replacement preview neither loses nor counts new operations');
 await rpc(db,'confirm_admin_batch_completion_v1',[fresh.job_id,fresh.fingerprint,'Validação final após interrupção auditada.',fresh.confirmation_text]);
 let final;do{final=await rpc(db,'apply_admin_batch_completion_chunk_v1',[fresh.job_id]);}while(final.state==='applying');
 const data=await rpc(db,'get_dashboard_external_completion_metrics_v1',[day,day]);
 const operations=operationsFor(data,f.batch);
 same(operations,54,'stop 25/27 followed by a new complete declaration preserves all 54 operations exactly once');
 same(data.date_basis,'administrative_piece_processed_at','whole admin response declares its stable per-piece clock');
 same(data.entries.every(e=>e.source==='admin_production_confirmation'&&e.date_basis==='administrative_piece_processed_at'),true,'entry provenance and clock are explicit');
 same(data.cutting.every(e=>e.date_basis==='administrative_piece_processed_at'),true,'cutting provenance carries the same stable clock');
 await owner(db);results.push({initialProcessed:first.processed,oldState:await value(db,'SELECT state FROM private.external_packaging_imports WHERE id=$1',[p.job_id]),newState:final.state,newProcessed:final.processed,expectedOperations:54,actualOperations:operations});
 await owner(db);same(await value(db,'SELECT count(*)::int FROM production_stage_readings'),0);same(await value(db,'SELECT count(*)::int FROM production_entries'),0);same(await value(db,'SELECT bool_and(NOT proven) FROM private.external_packaging_evidence'),true);
 console.log(JSON.stringify({suite:'admin-interrupted-engine-metrics',checks,status:'PASS',results,synthetic:true,scopeBoundary:'fixture',remote:false}));
} finally {await db.close();}
}
