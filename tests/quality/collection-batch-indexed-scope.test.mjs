import assert from 'node:assert/strict';
import {readFile}from'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE),db=new PGlite(),root=new URL('../../',import.meta.url);
const sql=p=>readFile(new URL(p,root),'utf8');let checks=0;
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',batchA='70000000-0000-0000-0000-000000000001',batchB='70000000-0000-0000-0000-000000000002';
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const signature='private.collection_batch_stage_metrics(uuid)';
try{
 await db.exec(await sql('tests/sectors/workspace-fixture.sql'));
 await db.exec(`CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,cell_name text);CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cell text);GRANT ALL ON production_collection_events,alert_logs TO authenticated,service_role;ALTER TABLE production_pieces ADD COLUMN original_piece_id uuid,ADD COLUMN status text DEFAULT 'in_progress',ADD COLUMN rework_status text,ADD COLUMN replacement_status text,ADD COLUMN is_replacement boolean,ADD COLUMN route_steps text[] DEFAULT ARRAY['cut','edge'],ADD COLUMN requires_cut boolean,ADD COLUMN requires_edge boolean,ADD COLUMN requires_cnc boolean,ADD COLUMN requires_joinery boolean,ADD COLUMN requires_separation boolean,ADD COLUMN requires_packaging boolean,ADD COLUMN is_active boolean,ADD COLUMN pcp_import_batch_id uuid;
 INSERT INTO promob_import_batches VALUES('${batchA}','LSM'),('${batchB}','CS');
 UPDATE production_lots SET pcp_import_batch_id=CASE WHEN lot_code='LSM-LOT' THEN '${batchA}'::uuid ELSE '${batchB}'::uuid END;
 INSERT INTO production_pieces(lot_id,piece_code,status,pcp_import_batch_id,is_active,rework_status,replacement_status,is_replacement)
 SELECT l.id,'EXCEPTION_'||i,CASE WHEN i=7 THEN 'cancelled' WHEN i=8 THEN 'shipped' WHEN i=9 THEN NULL WHEN i=3 THEN 'rejected' WHEN i=4 THEN 'rework_pending' WHEN i=5 THEN 'replacement_requested' ELSE 'in_progress' END,
 CASE WHEN i=1 THEN l.pcp_import_batch_id WHEN i=2 THEN CASE WHEN l.pcp_import_batch_id='${batchA}' THEN '${batchB}'::uuid ELSE '${batchA}'::uuid END ELSE NULL END,
 i<>10,CASE WHEN i=4 THEN 'pending' END,CASE WHEN i=5 THEN 'requested' END,i=6
 FROM production_lots l CROSS JOIN generate_series(1,10)i;`);
 for(const path of['20261001135844_sector_profile_grants_editor_v1.sql','20261001171651_sector_workspace_isolation_v1.sql','20261001173446_sector_legacy_import_assignment_v1.sql','20261002130410_sector_workspace_review_guards.sql','20261012013020_workspace_read_scope_performance.sql','20261013161500_workspace_relational_read_scope.sql','20261013182600_workspace_trusted_maintenance_reads.sql'])await db.exec(await sql('supabase/migrations/'+path));
 await db.exec(`CREATE OR REPLACE FUNCTION public.get_lot_route_stage_progress(uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"batch_stages":[{"stage_code":"cut","required_pieces":10,"effective_completed_pieces":2,"remaining_pieces":8},{"stage_code":"edge","required_pieces":10,"effective_completed_pieces":2,"remaining_pieces":8}]}'::jsonb$$;
 CREATE FUNCTION public.normalize_route_step_code(text) RETURNS text LANGUAGE sql AS $$SELECT lower($1)$$;
 CREATE FUNCTION public.piece_requires_routing_step(text,text[],boolean,boolean,boolean,boolean,boolean,boolean) RETURNS boolean LANGUAGE sql AS $$SELECT $1=ANY($2)$$;`);
 await db.exec(await sql('tests/quality/collection-batch-metrics-baseline.sql'));
 const definition=async()=>(await db.query('SELECT pg_get_functiondef($1::regprocedure) definition',[signature])).rows[0].definition;
 const metadata=async()=>(await db.query('SELECT proowner,proacl,proconfig,prosecdef,provolatile FROM pg_proc WHERE oid=$1::regprocedure',[signature])).rows;
 const before=await definition(),beforeMeta=await metadata();
 const migration=await sql('supabase/migrations/20261013183400_collection_batch_indexed_scope.sql'),rollback=await sql('supabase/rollbacks/20261013183400_collection_batch_indexed_scope.sql');
 await db.exec(migration);const after=await definition();eq(await metadata(),beforeMeta);
 const scopeQuery=body=>body.slice(body.indexOf('  SELECT piece.id,coalesce(piece.original_piece_id,piece.id) logical_piece_id,'),body.indexOf('\n), exception_slots AS MATERIALIZED'));
 const values=[];
 for(const [name,body]of[['before',before],['after',after]])await db.exec(`CREATE FUNCTION public.fixture_batch_scope_${name}(p_batch_id uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $q$SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM(${scopeQuery(body)})r$q$;GRANT EXECUTE ON FUNCTION public.fixture_batch_scope_${name}(uuid) TO authenticated,service_role;`);
 for(const [user,sector,role]of[['00000000-0000-0000-0000-000000000001',A,'authenticated'],['00000000-0000-0000-0000-000000000002',A,'authenticated'],['00000000-0000-0000-0000-000000000002',B,'authenticated'],['00000000-0000-0000-0000-000000000004',null,'authenticated'],[null,null,'service_role'],[null,A,'service_role']]){
 await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[user||'',role,sector?JSON.stringify({'x-client-info':'acprod-workspace/1/'+sector}):'{}']);await db.exec('SET ROLE '+role);
 for(const batch of[batchA,batchB,null]){const outcomes=[];for(const name of['before','after'])try{outcomes.push((await db.query('SELECT fixture_batch_scope_'+name+'($1) result',[batch])).rows[0].result);}catch(e){outcomes.push({denied:e.code});}eq(outcomes[0],outcomes[1]);values.push(outcomes[1]);}
 }
 await db.exec('RESET ROLE');eq(values.some(x=>Array.isArray(x)&&x.some(r=>r.status==='rejected')),true);
 eq(before.slice(0,before.indexOf('), scoped AS MATERIALIZED')),after.slice(0,after.indexOf('), scoped AS MATERIALIZED')));
 eq(before.slice(before.indexOf('), exception_slots AS MATERIALIZED')),after.slice(after.indexOf('), exception_slots AS MATERIALIZED')));
 await db.exec(migration);eq(await definition(),after);
 await db.exec(after.replace("SET search_path TO 'pg_catalog', 'public'","SET search_path TO 'pg_catalog'"));
 await assert.rejects(db.exec(rollback),e=>e.message.includes('ROLLBACK_DRIFT'));checks++;
 await db.exec(after);await db.exec(rollback);eq(await definition(),before);eq(await metadata(),beforeMeta);
 console.log(JSON.stringify({passed:true,checks,directAndInheritedBatchesEquivalent:true,nullOverrideAndStatusCases:true,sectorAuthorizationUnchanged:true,exceptionLogicUnchanged:true,exactRollback:true}));
}finally{await db.close();}
