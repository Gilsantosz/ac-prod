import { testSnapshotAuditProjection } from './snapshot-audit.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const ROOT=id(1), PACK=id(2), DENIED=id(3), INACTIVE=id(4), FOREIGN=id(5), CUT_ONLY=id(6), SECTOR=id(10), OTHER=id(11), BATCH=id(20), LOT=id(30), IMPORT=id(40);
let checks=0;
const same=(a,b,note)=>{assert.deepEqual(a,b,note);checks++;};
const ok=(a,note)=>{assert.ok(a,note);checks++;};
const scalar=async(sql,args=[]) => (await db.query(sql,args)).rows[0]?.value;
const own=async()=>db.exec('RESET ROLE');
const actor=async(uid=ROOT,sector=SECTOR,role='authenticated')=>{await own();await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('test.sector',$3,false)",[uid||'',role,sector||'']);await db.exec(`SET ROLE ${role}`);};
const rpc=(from='2026-10-17',to=from)=>scalar('select public.get_dashboard_external_completion_metrics_v1($1::date,$2::date) value',[from,to]);
const transaction=async fn=>{await own();await db.exec('BEGIN');try{await fn();}finally{await db.exec('ROLLBACK');await own();}};
const denied=async promise=>{await assert.rejects(promise,error=>error.code==='42501'||/permission denied/i.test(error.message));checks++;};
const rejectProjectionRelationDrift=async source=>{
 for(const mutation of [
  'alter table private.external_packaging_decisions disable trigger external_completion_decision_projection_refresh',
  "create function private.test_projection_rebound_guard() returns trigger language plpgsql as $$begin return new;end$$;drop trigger external_completion_decision_projection_refresh on private.external_packaging_decisions;create trigger external_completion_decision_projection_refresh after insert or update on private.external_packaging_decisions for each row execute function private.test_projection_rebound_guard()",
  'alter table private.external_completion_decision_projections drop constraint external_completion_decision_projections_decision_id_fkey',
 ]) await transaction(async()=>{await db.exec(mutation);await assert.rejects(db.exec(source),e=>e.message.includes('EXTERNAL_METRICS_METADATA_RELATION_CHANGED'));checks++;});
};
await db.exec(`
CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;CREATE ROLE unexpected_projection_reader;
CREATE SCHEMA auth;CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$select current_setting('request.jwt.claim.role',true)$$;
CREATE TABLE public.profiles(id uuid primary key,role text,active boolean,permissions jsonb);
CREATE TABLE private.grants(profile_id uuid,sector_id uuid,lot_id uuid,cell_name text);
CREATE TABLE private.ownership(relation text,id uuid,sector_id uuid);
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$select nullif(current_setting('test.sector',true),'')::uuid$$;
CREATE FUNCTION private.sector_can_read(selected uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$select exists(select 1 from private.grants where profile_id=auth.uid() and sector_id=selected)$$;
CREATE FUNCTION private.ws_matches_in_sector(selected uuid,p_relation text,p_row jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$select exists(select 1 from private.ownership own where own.id=(p_row->>'id')::uuid and own.relation=$2 and own.sector_id=$1)$$;
CREATE FUNCTION public.has_permission(key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$select coalesce((select role='admin' or permissions->key='true'::jsonb from public.profiles where id=auth.uid() and active),false)$$;
CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS setof uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$select distinct lot_id from private.grants where profile_id=auth.uid() and sector_id=private.ws_requested_sector() and lot_id is not null$$;
CREATE FUNCTION public.profile_can_access_cell(cell text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$select exists(select 1 from private.grants where profile_id=auth.uid() and sector_id=private.ws_requested_sector() and cell_name=cell)$$;
CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$select coalesce((select role='admin' from public.profiles where id=auth.uid()),false)$$;
CREATE FUNCTION public.normalize_route_step_code(step text) RETURNS text LANGUAGE sql IMMUTABLE AS $$select case lower(btrim(step)) when 'corte' then 'cut' when 'bordo' then 'edge' when 'borda' then 'edge' else lower(btrim(step)) end$$;
CREATE TABLE public.cells(id uuid primary key,name text);
CREATE TABLE public.routing_steps(code text,cell_id uuid,active boolean default true);
CREATE TABLE public.promob_import_batches(id uuid primary key,general_lot_code text);
CREATE TABLE public.production_lots(id uuid primary key,pcp_import_batch_id uuid,order_number text,production_order_id uuid,order_id uuid);
CREATE TABLE public.production_pieces(id uuid primary key,pcp_import_batch_id uuid,lot_id uuid,legacy_production_lot_item_id uuid,traceability_code text);
CREATE TABLE public.production_lot_items(id uuid primary key,lot_id uuid,edge_meters numeric);
CREATE TABLE public.production_stage_readings(piece_id uuid,status text,step_name text);
CREATE TABLE public.lot_step_events(lot_id uuid,event_type text,quantity int,step_code text);
CREATE TABLE public.production_entries(lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid,approval_status text,is_manual boolean,entry_mode text,source text,produced numeric,realized_quantity numeric,edge_meters numeric,sheet_count numeric,step_code text,process_step text,cell text);
CREATE TABLE public.pcp_import_rows(batch_id uuid,barcode_normalized text,row_number int,normalized_payload jsonb);
CREATE TABLE public.pcp_piece_images(batch_id uuid,file_key text,diagram_analysis jsonb);
CREATE TABLE private.external_packaging_imports(id uuid primary key,batch_id uuid,sector_id uuid,state text,completed_at timestamptz);
CREATE TABLE private.external_packaging_decisions(id bigint generated always as identity primary key,import_id uuid,piece_id uuid,root_piece_id uuid,processed boolean,action text,result text,apply_before_state jsonb,after_state jsonb,route_prefix text[],match_context jsonb default '{}',identifier text);
CREATE TABLE private.external_packaging_evidence(import_id uuid,piece_id uuid,step_code text,proven boolean not null default false);
GRANT USAGE ON SCHEMA public,auth,private TO authenticated,anon,service_role;
`);
const migrations = await readdir(new URL('../../supabase/migrations/',import.meta.url));
const migrationName=migrations.find(name=>name.endsWith('_dashboard_external_completion_metrics.sql'));
const migration=await readFile(new URL(`../../supabase/migrations/${migrationName}`,import.meta.url),'utf8');
await db.exec(migration);
const boundedName='20261019011500_dashboard_external_completion_metrics_bounded.sql';
const bounded=await readFile(new URL(`../../supabase/migrations/${boundedName}`,import.meta.url),'utf8');
const boundedRollback=await readFile(new URL(`../../supabase/rollbacks/${boundedName}`,import.meta.url),'utf8');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(bounded),e=>e.message.includes('EXTERNAL_METRICS_OPTIMIZE_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('grant execute on function public.get_dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(bounded),e=>e.message.includes('EXTERNAL_METRICS_OPTIMIZE_WRAPPER_CHANGED'));checks++;});
await db.exec(bounded);
const periodName='20261019032333_dashboard_csv_period_scope.sql';
const period=await readFile(new URL(`../../supabase/migrations/${periodName}`,import.meta.url),'utf8');
const periodRollback=await readFile(new URL(`../../supabase/rollbacks/${periodName}`,import.meta.url),'utf8');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(period),e=>e.message.includes('EXTERNAL_METRICS_PERIOD_SOURCE_CHANGED'));checks++;});
await db.exec(period);
const ownershipName='20261019033249_dashboard_csv_piece_ownership.sql';
const ownership=await readFile(new URL(`../../supabase/migrations/${ownershipName}`,import.meta.url),'utf8');
const ownershipRollback=await readFile(new URL(`../../supabase/rollbacks/${ownershipName}`,import.meta.url),'utf8');
await transaction(async()=>{await assert.rejects(db.exec(ownership),e=>e.message.includes('EXTERNAL_METRICS_OWNERSHIP_AUTH_CHANGED'));checks++;});
await db.exec(`CREATE VIEW private.ws_ownership AS SELECT relation relation_name,id::text resource_id,sector_id FROM private.ownership;
 CREATE TABLE private.inferred_ownership(relation text,id uuid,sector_id uuid);
 CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$select exists(select 1 from public.profiles where id=auth.uid() and role='admin')$$;
 CREATE FUNCTION private.ws_infer_sector(p_relation text,p_row jsonb) RETURNS uuid LANGUAGE sql STABLE AS $$select sector_id from private.inferred_ownership where relation=p_relation and id::text=p_row->>'id'$$;`);
await db.exec(await readFile(new URL('./ws_matches_in_sector.sql',import.meta.url),'utf8'));
await db.exec(ownership);
const narrowName='20261019033733_dashboard_csv_narrow_ranking.sql';
const narrow=await readFile(new URL(`../../supabase/migrations/${narrowName}`,import.meta.url),'utf8');
const narrowRollback=await readFile(new URL(`../../supabase/rollbacks/${narrowName}`,import.meta.url),'utf8');
await db.exec(narrow);
const fast=await readFile(new URL('../../supabase/migrations/20261019223327_dashboard_csv_priority_loading.sql',import.meta.url),'utf8');
const fastRollback=await readFile(new URL('../../supabase/rollbacks/20261019223327_dashboard_csv_priority_loading.sql',import.meta.url),'utf8');
await db.exec(fast);
const snapshotName='20261020162249_dashboard_history_snapshot_decode.sql';
const snapshot=await readFile(new URL(`../../supabase/migrations/${snapshotName}`,import.meta.url),'utf8');
const snapshotRollback=await readFile(new URL(`../../supabase/rollbacks/${snapshotName}`,import.meta.url),'utf8');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(snapshot),e=>e.message.includes('EXTERNAL_METRICS_SNAPSHOT_SOURCE_CHANGED'));checks++;});
await db.exec(snapshot);
const arraysName='20261020164556_dashboard_history_early_arrays.sql';
const arrays=await readFile(new URL(`../../supabase/migrations/${arraysName}`,import.meta.url),'utf8');
const arraysRollback=await readFile(new URL(`../../supabase/rollbacks/${arraysName}`,import.meta.url),'utf8');
const projectionName='20261020165645_dashboard_decision_projection_cache.sql';
const projection=await readFile(new URL(`../../supabase/migrations/${projectionName}`,import.meta.url),'utf8');
const projectionRollback=await readFile(new URL(`../../supabase/rollbacks/${projectionName}`,import.meta.url),'utf8');
const projectionBackfill=await readFile(new URL('../../supabase/maintenance/backfill_dashboard_decision_projections.sql',import.meta.url),'utf8');
const metadataName='20261020172130_dashboard_projection_metadata.sql';
const metadata=await readFile(new URL(`../../supabase/migrations/${metadataName}`,import.meta.url),'utf8');
const metadataRollback=await readFile(new URL(`../../supabase/rollbacks/${metadataName}`,import.meta.url),'utf8');
const metadataBackfill=await readFile(new URL('../../supabase/maintenance/backfill_dashboard_projection_metadata.sql',import.meta.url),'utf8');
const optimizedName='20261020172417_dashboard_covering_decisions.sql';
const optimized=await readFile(new URL(`../../supabase/migrations/${optimizedName}`,import.meta.url),'utf8');
const optimizedRollback=await readFile(new URL(`../../supabase/rollbacks/${optimizedName}`,import.meta.url),'utf8');
const optimizedPreviousFunction=optimizedRollback.slice(optimizedRollback.indexOf('CREATE OR REPLACE FUNCTION private.dashboard_external_completion_metrics_v1'),optimizedRollback.indexOf('NOTIFY pgrst'));
const genericName='20261020173050_dashboard_generic_plan_scope.sql';
const generic=await readFile(new URL(`../../supabase/migrations/${genericName}`,import.meta.url),'utf8');
const genericRollback=await readFile(new URL(`../../supabase/rollbacks/${genericName}`,import.meta.url),'utf8');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(arrays),e=>e.message.includes('EXTERNAL_METRICS_ARRAYS_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('create index external_packaging_decision_completed_dashboard on private.external_packaging_decisions(import_id)');await assert.rejects(db.exec(arrays),e=>e.message.includes('EXTERNAL_METRICS_ARRAYS_INDEX_EXISTS'));checks++;});
await db.exec(arrays);
same(await scalar("select pg_get_indexdef('private.external_packaging_decision_completed_dashboard'::regclass) value"),"CREATE INDEX external_packaging_decision_completed_dashboard ON private.external_packaging_decisions USING btree (import_id, piece_id, id) WHERE (processed AND (action = 'complete'::text) AND (result = 'externally_completed'::text))",'completed decision index contains only identity columns with the exact result predicate');
await db.query('insert into public.profiles values($1,\'admin\',true,\'{}\'),($2,\'user\',true,\'{"view_dashboards":true}\'),($3,\'user\',true,\'{"view_dashboards":false}\'),($4,\'user\',false,\'{"view_dashboards":true}\'),($5,\'user\',true,\'{"view_dashboards":true}\'),($6,\'user\',true,\'{"view_dashboards":true}\')',[ROOT,PACK,DENIED,INACTIVE,FOREIGN,CUT_ONLY]);
await db.query('insert into public.cells values($1,\'Corte\'),($2,\'Bordo\'),($3,\'Embalagem\')',[id(100),id(101),id(102)]);
await db.query('insert into public.routing_steps values(\'cut\',$1,true),(\'edge\',$2,true),(\'packaging\',$3,true)',[id(100),id(101),id(102)]);
for(const uid of [ROOT,PACK,DENIED,INACTIVE,CUT_ONLY]) for(const cell of uid===CUT_ONLY?['Corte']:['Corte','Bordo','Embalagem']) await db.query('insert into private.grants values($1,$2,$3,$4)',[uid,SECTOR,LOT,cell]);
await db.query('insert into private.grants values($1,$2,$3,$4)',[FOREIGN,OTHER,id(31),'Corte']);
await db.query('insert into public.promob_import_batches values($1,\'TEST-15921\')',[BATCH]);
await db.query('insert into public.production_lots values($1,$2,\'TEST-ORDER\',$3,$3)',[LOT,BATCH,id(200)]);
await db.query('insert into private.external_packaging_imports values($1,$2,$3,\'completed\',\'2026-10-18T02:30:00Z\')',[IMPORT,BATCH,SECTOR]);
const ownResource=(relation,key,sector=SECTOR)=>db.query('insert into private.ownership values($1,$2,$3)',[relation,key,sector]);
await ownResource('promob_import_batches',BATCH);await ownResource('production_lots',LOT);
for(let n=1;n<=3;n++){
 const piece=id(300+n),item=id(400+n),barcode=`00000${n}`;
 await db.query('insert into public.production_pieces values($1,$2,$3,$4,$5)',[piece,BATCH,LOT,item,barcode]);await ownResource('production_pieces',piece);
 const sides=n===1?['top','left']:[],meters=n===1?1.5:0,status=n===3?'pending':n===1?'detected':'reviewed';
 await db.query('insert into public.production_lot_items values($1,$2,$3)',[item,LOT,meters]);
 const snapshot={id:piece,lot_id:LOT,pcp_import_batch_id:BATCH,route_steps:['cut','edge','packaging'],width:1000,length:500,height:500,thickness:18,material:'MDF AZUL 2000X1000X18MM',completed_steps:n===3?['cut']:[]};
 await db.query('insert into private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix) values($1,$2,$2,true,\'complete\',\'externally_completed\',$3,$4,array[\'cut\',\'edge\',\'packaging\'])',[IMPORT,piece,JSON.stringify(snapshot),JSON.stringify({...snapshot,completed_steps:['cut','edge','packaging']})]);
 await db.query('insert into private.external_packaging_evidence values($1,$2,\'cut\',false),($1,$2,\'edge\',false),($1,$2,\'packaging\',true)',[IMPORT,piece]);
 await db.query('insert into public.pcp_import_rows values($1,$2,$3,$4)',[BATCH,barcode,n,JSON.stringify({width:'1000',height:'500',thickness:'18',imageFileName:`TEST${n}.BMP`})]);
 await db.query('insert into public.pcp_piece_images values($1,$2,$3)',[BATCH,`TEST${n}.BMP`,JSON.stringify({status,sides,horizontal_axis:0,horizontal_mm:1000,vertical_mm:500,meters_per_piece:meters})]);
}
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(projection),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('create table private.external_completion_decision_projections(decision_id bigint)');await assert.rejects(db.exec(projection),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_OBJECT_EXISTS'));checks++;});
await transaction(async()=>{await db.exec('alter default privileges in schema private grant select on tables to unexpected_projection_reader');await assert.rejects(db.exec(projection),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_PRIVACY_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('alter default privileges in schema private grant execute on functions to unexpected_projection_reader');await assert.rejects(db.exec(projection),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_PRIVACY_CHANGED'));checks++;});
await actor();const uncachedBaseline=await rpc();await own();
await db.exec(projection);
same(await scalar('select count(*)::int value from private.external_completion_decision_projections'),0,'migration never backfills existing decisions');
await actor();same(await rpc(),uncachedBaseline,'empty derived cache retains the exact original source fallback');await own();
await db.exec(projectionBackfill);
same(await scalar('select count(*)::int value from private.external_completion_decision_projections'),3,'bounded locked backfill derives the existing eligible decisions');
await db.exec(projectionBackfill);
same(await scalar('select count(*)::int value from private.external_completion_decision_projections'),3,'replayed bounded backfill preserves existing projections');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(metadata),e=>e.message.includes('EXTERNAL_METRICS_METADATA_RPC_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('alter table private.external_completion_decision_projections add column metadata_ready boolean');await assert.rejects(db.exec(metadata),e=>e.message.includes('EXTERNAL_METRICS_METADATA_OBJECT_EXISTS'));checks++;});
await rejectProjectionRelationDrift(metadata);
await db.exec(metadata);
same(await scalar("select md5(prosrc) value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),'0d1c227479c3fc687445ae65c50eda97','metadata-only stage leaves the live RPC unchanged');
same(await scalar('select count(*)::int value from private.external_completion_decision_projections where metadata_ready'),0,'metadata stage does not backfill existing derived rows');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(optimized),e=>e.message.includes('EXTERNAL_METRICS_METADATA_RPC_CHANGED'));checks++;});
await rejectProjectionRelationDrift(optimized);
await db.exec(optimized);
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(generic),e=>e.message.includes('EXTERNAL_METRICS_GENERIC_PLAN_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec("alter function private.dashboard_external_completion_metrics_v1(date,date) set statement_timeout='19s'");await assert.rejects(db.exec(generic),e=>e.message.includes('EXTERNAL_METRICS_GENERIC_PLAN_SOURCE_CHANGED'));checks++;});
const roleConfiguration=await scalar("select coalesce(jsonb_agg(jsonb_build_object('role',rolname,'config',rolconfig) order by rolname),'[]'::jsonb) value from pg_roles where rolname in('authenticated','anon','service_role')");
const databaseConfiguration=await scalar("select coalesce(jsonb_agg(to_jsonb(setting) order by setdatabase,setrole),'[]'::jsonb) value from pg_db_role_setting setting");
await db.exec(generic);
same(await scalar("select proconfig value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),['search_path=pg_catalog','statement_timeout=20s','plan_cache_mode=force_generic_plan'],'generic plan setting is attached only to the private function');
same(await scalar("select md5(prosrc) value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),'142b4f07c0b23767a31b42dd2cce853f','generic plan setting leaves the complete function body unchanged');
same(await scalar("select coalesce(jsonb_agg(jsonb_build_object('role',rolname,'config',rolconfig) order by rolname),'[]'::jsonb) value from pg_roles where rolname in('authenticated','anon','service_role')"),roleConfiguration,'no role configuration changes');
same(await scalar("select coalesce(jsonb_agg(to_jsonb(setting) order by setdatabase,setrole),'[]'::jsonb) value from pg_db_role_setting setting"),databaseConfiguration,'no database configuration changes');
const callerPlanMode=await scalar("select current_setting('plan_cache_mode') value");
await db.exec("set plan_cache_mode='force_custom_plan'");
await transaction(async()=>{
 await db.exec("create or replace function public.normalize_route_step_code(step text) returns text language plpgsql stable as $$begin if current_setting('plan_cache_mode')<>'force_generic_plan' then raise exception 'EXPECTED_FUNCTION_GENERIC_PLAN';end if;return case lower(btrim(step)) when 'corte' then 'cut' when 'bordo' then 'edge' when 'borda' then 'edge' else lower(btrim(step)) end;end$$");
 await actor();same((await rpc()).coverage.additive_piece_stage_operations,8,'nested helper sees generic mode inside the private metrics function');
 same(await scalar("select current_setting('plan_cache_mode') value"),'force_custom_plan','successful RPC restores the caller plan mode');
});
await actor(DENIED);await denied(rpc());
same(await scalar("select current_setting('plan_cache_mode') value"),'force_custom_plan','authorization exception restores the caller plan mode');
await actor(ROOT);await assert.rejects(rpc('2026-10-18','2026-10-17'),e=>e.code==='22023');checks++;
same(await scalar("select current_setting('plan_cache_mode') value"),'force_custom_plan','invalid-range exception restores the caller plan mode');
await own();await db.query("select set_config('plan_cache_mode',$1,false)",[callerPlanMode]);
await actor();same(await rpc(),uncachedBaseline,'unready metadata retains exact source header fallback');await own();
await db.exec(metadataBackfill);
same(await scalar('select count(*)::int value from private.external_completion_decision_projections where metadata_ready'),3,'bounded locked metadata backfill upgrades all pending derived rows');
await db.exec(metadataBackfill);
same(await scalar('select count(*)::int value from private.external_completion_decision_projections where metadata_ready'),3,'metadata backfill is idempotent');
same(await scalar("select bool_and(jsonb_build_object('import_id',cached.import_id,'piece_id',cached.piece_id,'root_piece_id',cached.root_piece_id,'route_prefix',cached.route_prefix,'match_context',cached.match_context)=jsonb_build_object('import_id',decision.import_id,'piece_id',decision.piece_id,'root_piece_id',decision.root_piece_id,'route_prefix',decision.route_prefix,'match_context',decision.match_context)) value from private.external_completion_decision_projections cached join private.external_packaging_decisions decision on decision.id=cached.decision_id"),true,'derived metadata exactly matches the authoritative source');
await transaction(async()=>{
 const target=await scalar('select min(id) value from private.external_packaging_decisions');
 await db.query('insert into private.external_packaging_imports values($1,$2,$3,\'preview\',null)',[id(49),BATCH,SECTOR]);
 for(const [field,value] of [['import_id',id(49)],['piece_id',id(302)],['root_piece_id',null],['route_prefix',['cut','packaging']],['match_context',JSON.stringify({unit_identity_proven:false})]]){
  await db.query(`update private.external_packaging_decisions set ${field}=$1 where id=$2`,[value,target]);
  same(await scalar(`select cached.metadata_ready and to_jsonb(cached.${field}) is not distinct from to_jsonb(decision.${field}) value from private.external_completion_decision_projections cached join private.external_packaging_decisions decision on decision.id=cached.decision_id where decision.id=$1`,[target]),true,`metadata change refreshes ${field} atomically, including legitimate NULL`);
 }
});
same(await scalar('select max((select count(*)::int from jsonb_object_keys(before_projection))) value from private.external_completion_decision_projections'),10,'before projection has exactly the ten original fields');
same(await scalar('select max((select count(*)::int from jsonb_object_keys(after_projection))) value from private.external_completion_decision_projections'),5,'after projection has exactly the five original fields');
await actor();same(await rpc(),uncachedBaseline,'derived cached snapshots preserve the entire RPC response');await own();
for(const role of ['anon','authenticated','service_role']){
 same(await scalar("select has_table_privilege($1,'private.external_completion_decision_projections','SELECT,INSERT,UPDATE,DELETE') value",[role]),false,`${role} has no derived-table grants`);
 same(await scalar("select has_function_privilege($1,'private.external_completion_snapshot_projection_v1(jsonb,boolean)','EXECUTE') value",[role]),false,`${role} cannot call the pure snapshot helper`);
 same(await scalar("select has_function_privilege($1,'private.refresh_external_completion_decision_projection_v1()','EXECUTE') value",[role]),false,`${role} cannot call the maintenance trigger function`);
}
for(const state of [null,'null','[]','[1,2]','"text"','42','false','{}','{"id":null,"completed_steps":["cut",null,"cut"]}','{"width":"123,5","material":"MDF","route_steps":{},"height":18}']){
 for(const dimensions of [false,true]){
  same(await scalar(`select private.external_completion_snapshot_projection_v1($1::jsonb,$2)=
   (jsonb_build_object('id',state->'id','lot_id',state->'lot_id','pcp_import_batch_id',state->'pcp_import_batch_id',
    'route_steps',state->'route_steps','completed_steps',state->'completed_steps') || case when $2 then
     jsonb_build_object('material',state->'material','width',state->'width','length',state->'length','height',state->'height','thickness',state->'thickness')
    else '{}'::jsonb end) value from (select $1::jsonb state) original`,[state,dimensions]),true,`derived helper preserves original named fields (${state}, dimensions=${dimensions})`);
 }
}
await transaction(async()=>{
 const inserted=await scalar("insert into private.external_packaging_decisions(import_id,piece_id,processed,action,result,apply_before_state,after_state) values($1,$2,false,'complete','externally_completed','{}','{}') returning id value",[IMPORT,id(301)]);
 same(await scalar('select count(*)::int value from private.external_completion_decision_projections where decision_id=$1',[inserted]),0,'ineligible insert has no derived projection');
 await db.query('update private.external_packaging_decisions set processed=true where id=$1',[inserted]);
 same(await scalar('select count(*)::int value from private.external_completion_decision_projections where decision_id=$1',[inserted]),1,'eligibility update atomically inserts the projection');
 await db.query("update private.external_packaging_decisions set apply_before_state='{\"material\":\"UPDATED\",\"width\":123}',after_state='{\"completed_steps\":[\"cut\"]}' where id=$1",[inserted]);
 same(await scalar("select before_projection->>'material' value from private.external_completion_decision_projections where decision_id=$1",[inserted]),'UPDATED','snapshot update replaces before projection atomically');
 same(await scalar("select after_projection->'completed_steps' value from private.external_completion_decision_projections where decision_id=$1",[inserted]),['cut'],'snapshot update replaces after projection atomically');
 for(const [clear,restore] of [["processed=false","processed=true"],["action='missing'","action='complete'"],["result='other'","result='externally_completed'"]]){
  await db.query(`update private.external_packaging_decisions set ${clear} where id=$1`,[inserted]);
  same(await scalar('select count(*)::int value from private.external_completion_decision_projections where decision_id=$1',[inserted]),0,`${clear} invalidates the derived projection`);
  await db.query(`update private.external_packaging_decisions set ${restore} where id=$1`,[inserted]);
  same(await scalar('select count(*)::int value from private.external_completion_decision_projections where decision_id=$1',[inserted]),1,`${restore} restores the current projection`);
 }
 await db.query('delete from private.external_packaging_decisions where id=$1',[inserted]);
 same(await scalar('select count(*)::int value from private.external_completion_decision_projections where decision_id=$1',[inserted]),0,'source deletion cascades only to its derived row');
});
await transaction(async()=>{
 const inserted=await scalar("insert into private.external_packaging_decisions(import_id,piece_id,processed,action,result,apply_before_state,after_state) values($1,$2,true,'complete','externally_completed',null,'[]') returning id value",[IMPORT,id(301)]);
 same(await scalar('select before_projection value from private.external_completion_decision_projections where decision_id=$1',[inserted]),{id:null,lot_id:null,pcp_import_batch_id:null,route_steps:null,completed_steps:null,material:null,width:null,length:null,height:null,thickness:null},'eligible INSERT derives SQL NULL snapshots as an object of null fields');
 same(await scalar('select after_projection value from private.external_completion_decision_projections where decision_id=$1',[inserted]),{id:null,lot_id:null,pcp_import_batch_id:null,route_steps:null,completed_steps:null},'array snapshot derives the same null named fields');
});
await transaction(async()=>{
 await db.exec("create function private.test_projection_before_update() returns trigger language plpgsql as $$begin new.apply_before_state=new.apply_before_state||'{\"material\":\"BEFORE TRIGGER\"}'::jsonb;return new;end$$;create trigger test_projection_before_update before update of identifier on private.external_packaging_decisions for each row execute function private.test_projection_before_update()");
 await db.exec("update private.external_packaging_decisions set identifier='irrelevant'");
 same(await scalar("select bool_and(before_projection->>'material'='BEFORE TRIGGER') value from private.external_completion_decision_projections"),true,'AFTER all-column update detects snapshots modified by another BEFORE trigger');
});
await transaction(async()=>{
 await db.exec("create function private.test_projection_no_rewrite() returns trigger language plpgsql as $$begin raise exception 'UNEXPECTED_DERIVED_REWRITE';end$$;create trigger test_projection_no_rewrite before update on private.external_completion_decision_projections for each row execute function private.test_projection_no_rewrite()");
 await db.exec("update private.external_packaging_decisions set identifier='irrelevant'");
 same(await scalar('select count(*)::int value from private.external_completion_decision_projections'),3,'irrelevant updates return before rewriting an unchanged projection');
});
await transaction(async()=>{
 await db.exec('create table private.invalid_projection_source(id bigint,processed boolean,action text,result text,apply_before_state jsonb,after_state jsonb);create trigger invalid_projection_source after insert on private.invalid_projection_source for each row execute function private.refresh_external_completion_decision_projection_v1()');
 await denied(db.exec("insert into private.invalid_projection_source values(1,true,'complete','externally_completed','{}','{}')"));
});
await actor();let result=await rpc();
await transaction(async()=>{await db.exec("insert into private.inferred_ownership select * from private.ownership where relation='production_pieces';delete from private.ownership where relation='production_pieces'");await actor();same((await rpc()).coverage.additive_piece_stage_operations,8,'legacy ownership still uses the existing inference helper');});
same(result.version,1,'versioned response');same(result.entries.filter(e=>e.metric_unit==='pieces').reduce((n,e)=>n+e.produced,0),8,'eight newly completed piece-stage operations');
same(result.entries.find(e=>e.process_step==='cut'&&e.metric_unit==='pieces').produced,2,'baseline-completed cut excluded');
const edge=result.entries.find(e=>e.metric_unit==='meters');same(edge.produced,1.5,'only confirmed B1 length');same(edge.pieces_quantity,3,'meters coverage retains all edge pieces');same(edge.unmeasured_pieces,1,'pending B1 remains unknown');same(edge.measurement_complete,false,'partial B1 cannot claim complete measurement');
same(result.coverage.edge_known_pieces,2,'reviewed no B1 is known zero');same(result.coverage.excluded_overlap_pieces,1,'baseline overlap reported');
same(result.entries.every(e=>e.date==='2026-10-17'&&e.hour==='23:00'&&e.shift===null&&e.source==='official_missing_csv'),true,'SP reconciliation date, bucket and absent shift');
same(result.cutting[0].area_m2,1,'known net piece area, not a sheet count');same(result.cutting[0].sheet_equivalents,0.5,'net area / matching material sheet format');same(result.cutting[0].actual_sheet_count,null,'no actual sheet consumption invented');
same((await rpc('2026-10-18')).entries.length,0,'UTC date does not leak into next SP day');
await actor(PACK);same((await rpc()).coverage.additive_piece_stage_operations,8,'authorized non-admin reads');
await actor(CUT_ONLY);result=await rpc();same(result.entries.every(e=>e.cell==='Corte'),true,'cell-restricted actor sees only authorized stage');same(result.coverage.edge_pieces,0,'coverage does not leak hidden edge operations');
for(const uid of [DENIED,INACTIVE,FOREIGN,null]){await actor(uid);await denied(rpc());}
await actor(ROOT,SECTOR,'service_role');await denied(rpc());
await actor(ROOT);await assert.rejects(rpc('2026-10-18','2026-10-17'),e=>e.code==='22023');checks++;
await transaction(async()=>{await db.query('insert into public.production_stage_readings values($1,\'approved\',\'bordo\')',[id(301)]);await actor();result=await rpc();same(result.coverage.excluded_overlap_pieces,2,'approved actual reading excluded regardless date');same(result.entries.filter(e=>e.metric_unit==='meters').reduce((n,e)=>n+e.produced,0),0,'confirmed zero remains valid after known positive overlap excluded');});
await transaction(async()=>{await db.query('insert into public.lot_step_events values($1,\'finish\',1,\'edge\')',[LOT]);await actor();result=await rpc();same(result.coverage.ambiguous_manual_pieces,3,'unattributable manual quantity marks whole candidate group ambiguous');same(result.entries.some(e=>e.process_step==='edge'),false,'ambiguous manual edge excluded from additive entries');});
await transaction(async()=>{await db.query('insert into public.production_entries(lot_id,approval_status,is_manual,entry_mode,produced,step_code) values($1,\'valid\',true,\'manual\',1,\'cut\')',[LOT]);await actor();result=await rpc();same(result.coverage.ambiguous_manual_pieces,2,'manual production entry overlap excluded');same(result.entries.some(e=>e.process_step==='cut'),false,'manual overlap does not fabricate additional cut');});
await transaction(async()=>{await db.query('insert into private.external_packaging_imports values($1,$2,$3,\'completed\',\'2026-10-18T04:00:00Z\')',[id(41),BATCH,SECTOR]);await db.query('insert into private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix) select $1,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix from private.external_packaging_decisions where import_id=$2',[id(41),IMPORT]);await db.query('insert into private.external_packaging_evidence select $1,piece_id,step_code,proven from private.external_packaging_evidence where import_id=$2',[id(41),IMPORT]);await actor();same((await rpc('2026-10-17','2026-10-18')).coverage.additive_piece_stage_operations,8,'reconciliation replay deduplicated by physical piece and stage');same((await rpc('2026-10-18')).entries.length,0,'later duplicate cannot move volume to another day');});
await transaction(async()=>{await db.exec("update public.pcp_piece_images set diagram_analysis=diagram_analysis||'{\"horizontal_mm\":900}'::jsonb where file_key='TEST1.BMP'");await actor();result=await rpc();same(result.coverage.edge_known_pieces,1,'dimension disagreement invalidates B1');same(result.coverage.edge_meters,0,'known reviewed zero stays distinct from unknown');});
await transaction(async()=>{await db.query('insert into public.pcp_import_rows select batch_id,barcode_normalized,99,normalized_payload from public.pcp_import_rows where row_number=1');await actor();same((await rpc()).coverage.edge_known_pieces,1,'ambiguous exact barcode origins cannot prove B1');});
await transaction(async()=>{await db.exec("update public.production_lot_items set edge_meters=9 where edge_meters>0");await actor();same((await rpc()).coverage.edge_known_pieces,1,'unproven or stale lot-item meters cannot pass measurement gate');});
await transaction(async()=>{await db.exec("update private.external_packaging_imports set state='applying'");await actor();same((await rpc()).entries.length,0,'partial unaccepted import excluded');});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set action='missing',result='replacement_requested'");await actor();same((await rpc()).entries.length,0,'missing pieces never completed by metric projection');});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set apply_before_state=jsonb_set(apply_before_state,'{material}','\"MDF AZUL 2000X1000X15MM\"')");await actor();result=await rpc();same(result.cutting[0].sheet_equivalents,null,'stock thickness disagreement suppresses sheet equivalence');same(result.cutting[0].area_m2,1,'structured piece area remains independently known');});
await transaction(async()=>{await db.exec("update private.ownership set sector_id='00000000-0000-4000-8000-000000000011' where relation='production_pieces'");await actor();same((await rpc()).entries.length,0,'cross-sector physical piece excluded despite import sector');});
await transaction(async()=>{const root=id(999);await db.query('insert into public.production_pieces values($1,$2,$3,null,\'OTHER-ROOT\')',[root,BATCH,LOT]);await ownResource('production_pieces',root,OTHER);await db.query('update private.external_packaging_decisions set root_piece_id=$1 where piece_id=$2',[root,id(301)]);await actor();same((await rpc()).coverage.additive_piece_stage_operations,5,'authorized replacement cannot lend evidence from a root owned by another sector');});

await transaction(async()=>{await db.query("update public.profiles set permissions='{\"view_dashboards\":false}' where id=$1",[ROOT]);await actor();await denied(rpc());});
await transaction(async()=>{await db.query('delete from private.grants where profile_id=$1 and sector_id=$2',[PACK,SECTOR]);await actor(PACK);await denied(rpc());});
await transaction(async()=>{await db.query('update private.grants set lot_id=null where profile_id=$1',[PACK]);await actor(PACK);same((await rpc()).entries.length,0,'page permission without readable-lot grant cannot expose a lot');});
for(const [column,path,value,note] of [
 ['apply_before_state','completed_steps','{}','malformed completed-before excluded'],
 ['after_state','completed_steps','{}','malformed completed-after excluded'],
 ['apply_before_state','route_steps','{}','malformed route excluded'],
 ['after_state','route_steps','["cut","packaging"]','changed after-route excluded'],
 ['apply_before_state','id',JSON.stringify(id(999)),'snapshot identity mismatch excluded'],
 ['after_state','id',JSON.stringify(id(999)),'after identity mismatch excluded'],
 ['apply_before_state','lot_id',JSON.stringify(id(999)),'snapshot child lot mismatch excluded'],
 ['after_state','pcp_import_batch_id',JSON.stringify(id(999)),'after batch mismatch excluded'],
 ['after_state','completed_steps','["cut","edge"]','missing final packaging excluded'],
]) await transaction(async()=>{await db.query(`update private.external_packaging_decisions set ${column}=jsonb_set(${column},$1::text[],$2::jsonb)`,[[path],value]);await actor();same((await rpc()).entries.length,0,note);});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set route_prefix=array['edge','packaging']");await actor();same((await rpc()).entries.length,0,'route must be the original leading prefix');});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set route_prefix=array['cut','edge']");await actor();same((await rpc()).entries.length,0,'route must end at packaging');});
await transaction(async()=>{await db.exec("delete from private.external_packaging_evidence where step_code='edge'");await actor();same((await rpc()).entries.length,0,'incomplete ledger proof cannot produce any stage');});
await transaction(async()=>{await db.exec("update private.external_packaging_evidence set proven=true where step_code='cut'");await actor();same((await rpc()).entries.some(e=>e.process_step==='cut'),false,'inferred upstream evidence cannot claim direct proof');});
await transaction(async()=>{await db.exec("update private.external_packaging_evidence set proven=false where step_code='packaging'");await actor();same((await rpc()).entries.some(e=>e.process_step==='packaging'),false,'direct identity requires matching packaging proof');});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set match_context='{\"unit_identity_proven\":false}'; update private.external_packaging_evidence set proven=false where step_code='packaging'");await actor();result=await rpc();same(result.coverage.proven_piece_stage_operations,0,'quantity-group matching never invents physical direct proof');same(result.coverage.inferred_piece_stage_operations,8,'valid quantity group retains inferred completion');});
await transaction(async()=>{await db.exec("update public.pcp_piece_images set diagram_analysis=jsonb_set(diagram_analysis,'{sides}','{}')");await actor();result=await rpc();same(result.coverage.edge_known_pieces,0,'malformed sides remain unknown without crashing');same(result.coverage.edge_meters,null,'all unknown meters are null, never zero');same(result.entries.some(e=>e.metric_unit==='meters'),false,'no measured series fabricated when coverage is absent');same(result.coverage.edge_pieces,3,'pieces remain counted independently of unknown meters');});
await transaction(async()=>{await db.exec("update public.pcp_piece_images set diagram_analysis=jsonb_set(diagram_analysis,'{status}','\"pending\"')");await actor();result=await rpc();same(result.coverage.edge_meters,null,'pending analyses never produce zero B1');});
await transaction(async()=>{await db.exec("update public.pcp_piece_images set diagram_analysis=diagram_analysis||'{\"status\":\"detected\",\"sides\":[]}'::jsonb");await actor();same((await rpc()).coverage.edge_known_pieces,0,'detected empty B1 is not a reviewed zero');});
await transaction(async()=>{await db.exec("update public.pcp_piece_images set file_key='FOREIGN'||file_key");await actor();same((await rpc()).coverage.edge_known_pieces,0,'a different source filename cannot lend B1 measurements');});
await transaction(async()=>{await db.query('update public.pcp_piece_images set batch_id=$1',[id(99)]);await actor();same((await rpc()).coverage.edge_known_pieces,0,'image from another batch cannot lend B1 measurements');});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set apply_before_state=jsonb_set(apply_before_state,'{material}','\"MDF AZUL 2000X1000X18MM / 2750X1850X18MM\"')");await actor();same((await rpc()).cutting[0].sheet_equivalents,null,'ambiguous multiple stock formats remain unknown');});
await transaction(async()=>{await db.exec("update private.external_packaging_decisions set apply_before_state=jsonb_set(apply_before_state,'{width}','\"invalid\"')");await actor();result=await rpc();same(result.cutting[0].area_m2,null,'malformed dimensions are unknown, not zero area');same(result.cutting[0].sheet_equivalents,null,'malformed dimensions do not become sheet consumption');});
await transaction(async()=>{await db.query("update public.production_lots set pcp_import_batch_id=$1",[id(99)]);await actor();same((await rpc()).entries.length,0,'actual child lot must belong to the declared batch');});
await transaction(async()=>{await db.exec("update public.routing_steps set cell_id=null where code='edge'");await actor();result=await rpc();same(result.entries.some(e=>e.process_step==='edge'),false,'no guessed cell for an unmapped custom route');same(result.coverage.unmapped_stage_operations,3,'global reader sees an unmapped-stage warning');await actor(CUT_ONLY);same((await rpc()).coverage.unmapped_stage_operations,0,'restricted reader cannot infer hidden unmapped stages');});
await actor(ROOT,SECTOR,'anon');await denied(rpc());
await actor(ROOT);for(const [from,to] of [[null,'2026-10-17'],['2026-10-17',null],['2000-01-01','2026-10-17']]){await assert.rejects(rpc(from,to),e=>e.code==='22023');checks++;}
const counts=async()=>{await own();return scalar("select jsonb_build_object('imports',(select count(*) from private.external_packaging_imports),'decisions',(select count(*) from private.external_packaging_decisions),'evidence',(select count(*) from private.external_packaging_evidence),'entries',(select count(*) from public.production_entries),'readings',(select count(*) from public.production_stage_readings)) value");};
const beforeCounts=await counts();await actor(ROOT);await rpc();same(await counts(),beforeCounts,'metrics perform no business or ledger writes');

for(const malformed of [null,'null','[]','[1,2]','"invalid"','42','true','{}']) {
 await transaction(async()=>{await db.query('update private.external_packaging_decisions set apply_before_state=$1::jsonb,after_state=$1::jsonb',[malformed]);await actor();same((await rpc()).entries.length,0,`malformed audit snapshots remain excluded without crashing: ${malformed}`);});
}

await transaction(async()=>{await db.exec("update public.pcp_piece_images set diagram_analysis=diagram_analysis||'{\"meters_per_piece\":1.5000000000000000000000000000}'::jsonb where file_key='TEST1.BMP'");await actor();same((await rpc()).coverage.edge_known_pieces,2,'legacy JSON numeric scale retains proven B1');same((await rpc()).coverage.edge_meters,1.5,'legacy trailing zero scale does not lose meters');});
await own();same(await scalar("select prosecdef value from pg_proc where oid='public.get_dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),false,'public wrapper invoker');
same(await scalar("select has_function_privilege('anon','public.get_dashboard_external_completion_metrics_v1(date,date)','EXECUTE') value"),false,'anon denied wrapper');same(await scalar("select has_function_privilege('service_role','private.dashboard_external_completion_metrics_v1(date,date)','EXECUTE') value"),false,'service role not granted private bypass');
same(await scalar("select has_function_privilege('authenticated','private.external_completion_metric_number_v1(text)','EXECUTE') value"),false,'numeric helper owner-only');

await transaction(async()=>{await actor();const before=await rpc();await own();await db.exec("update private.external_packaging_decisions set apply_before_state=apply_before_state||jsonb_build_object('irrelevant_large_audit_field',repeat('x',100000)),after_state=after_state||jsonb_build_object('irrelevant_large_audit_field',repeat('y',100000))");await actor();same(await rpc(),before,'irrelevant full-row audit fields never change projected metrics');});
const periods=[['2026-10-17','2026-10-17'],['2026-10-18','2026-10-18'],['2026-10-17','2026-10-18'],['2026-09-24','2026-10-19'],['2026-10-01','2026-10-31'],['2026-10-20','2026-10-20']];
const allPeriods=()=>Promise.all(periods.map(([from,to])=>rpc(from,to)));
await actor();const narrowResults=await allPeriods();
const compareOptimizedWithPrevious=async note=>{await actor();const current=await allPeriods();await own();await db.exec(optimizedPreviousFunction);await actor();same(await allPeriods(),current,note);};
const rawFallback=Array(24).fill(null);rawFallback[23]='folder\\nested\\TEST1.BMP';
await transaction(async()=>{
 await db.query("insert into private.external_packaging_evidence values($1,$2,'corte',false)",[IMPORT,id(301)]);
 await actor();same((await rpc()).coverage.additive_piece_stage_operations,8,'duplicate canonical evidence keeps the same deduplicated operational volume');
 await compareOptimizedWithPrevious('duplicate canonical evidence preserves complete JSON in all six periods');
});
await transaction(async()=>{
 await db.exec("create or replace function public.normalize_route_step_code(step text) returns text language sql immutable as $$select case lower(btrim(step)) when 'null-code' then null when 'corte' then 'cut' when 'bordo' then 'edge' when 'borda' then 'edge' else lower(btrim(step)) end$$");
 await db.query("insert into private.external_packaging_evidence values($1,$2,'null-code',false)",[IMPORT,id(301)]);
 await actor();same((await rpc()).coverage.additive_piece_stage_operations,8,'NULL canonical code does not invent an operational volume');
 await compareOptimizedWithPrevious('NULL canonical code preserves complete JSON in all six periods');
});
await transaction(async()=>{
 await db.exec('delete from private.external_packaging_evidence');await actor();const empty=await rpc();
 same(empty.coverage.additive_piece_stage_operations,0,'empty quantities retain zero operations');
 same(empty.coverage.edge_pieces,0,'empty quantities retain zero edge pieces');
 same(empty.coverage.edge_meters,null,'empty quantities retain unknown edge meters as NULL');
 await compareOptimizedWithPrevious('absent evidence preserves complete JSON in all six periods');
});
await transaction(async()=>{
 await db.exec("update public.pcp_piece_images set diagram_analysis='{\"status\":\"pending\"}'");await actor();const unknown=await rpc();
 same(unknown.coverage.edge_known_pieces,0,'all unknown B1 retains zero known pieces');
 same(unknown.coverage.edge_unmeasured_pieces,3,'all unknown B1 retains every unmeasured edge piece');
 same(unknown.coverage.edge_meters,null,'all unknown B1 retains NULL sum instead of zero');
 await compareOptimizedWithPrevious('unknown B1 preserves complete JSON in all six periods');
});
await transaction(async()=>{
 await db.query("update public.pcp_import_rows set normalized_payload=(normalized_payload-'imageFileName')||jsonb_build_object('raw_cells',$1::jsonb) where row_number=1",[JSON.stringify(rawFallback)]);
 await compareOptimizedWithPrevious('raw cell 23 filename fallback preserves complete JSON in all six periods');
});
await transaction(async()=>{
 await db.query("insert into public.pcp_import_rows select batch_id,barcode_normalized,99,normalized_payload||'{\"imageFileName\":\"OTHER.BMP\"}'::jsonb from public.pcp_import_rows where row_number=1");
 await compareOptimizedWithPrevious('multiple ordered origins preserve count, selection and complete JSON in all six periods');
});
await testSnapshotAuditProjection({db,own,actor,rpc,allPeriods,counts,same,ok,denied,transaction,id,ROOT,PACK,DENIED,INACTIVE,FOREIGN,CUT_ONLY,SECTOR,OTHER,BATCH,LOT,IMPORT});
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(genericRollback),e=>e.message.includes('EXTERNAL_METRICS_GENERIC_PLAN_ROLLBACK_SOURCE_CHANGED'));checks++;});
await own();await db.exec(genericRollback);await actor();
same(await allPeriods(),narrowResults,'function-local generic mode preserves complete JSON in all six periods');
await own();same(await scalar("select proconfig value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),['search_path=pg_catalog','statement_timeout=20s'],'generic rollback restores the exact preceding function configuration');
same(await scalar("select current_setting('plan_cache_mode') value"),callerPlanMode,'generic migration and rollback never change the caller plan policy');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(optimizedRollback),e=>e.message.includes('EXTERNAL_METRICS_COVERING_ROLLBACK_RPC_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('delete from private.external_completion_decision_projections');await compareOptimizedWithPrevious('covering RPC missing-cache fallback preserves complete JSON across all six periods');});
await transaction(async()=>{await db.exec('update private.external_completion_decision_projections set metadata_ready=false,import_id=null,piece_id=null,root_piece_id=null,route_prefix=null,match_context=null');await compareOptimizedWithPrevious('covering RPC unready-metadata fallback preserves complete JSON across all six periods');});
for(const field of ['piece_id','root_piece_id','route_prefix','match_context']) await transaction(async()=>{
 await db.exec(`update private.external_packaging_decisions set ${field}=null`);
 same(await scalar(`select bool_and(metadata_ready and ${field} is null) value from private.external_completion_decision_projections`),true,`ready metadata preserves the source NULL for ${field}`);
 await compareOptimizedWithPrevious(`source NULL ${field} preserves complete JSON across all six periods`);
});
await transaction(async()=>{await assert.rejects(db.exec(metadataRollback),e=>e.message.includes('EXTERNAL_METRICS_METADATA_RPC_CHANGED'));checks++;});
await rejectProjectionRelationDrift(optimizedRollback);
await own();const optimizedBusinessCounts=await counts();await db.exec(optimizedRollback);await actor();
same(await allPeriods(),narrowResults,'covering RPC rollback preserves complete JSON in all six periods');
await own();same(await counts(),optimizedBusinessCounts,'covering RPC rollback never changes business, evidence or derived rows');
await transaction(async()=>{await db.exec('grant select on private.external_completion_decision_projections to anon');await assert.rejects(db.exec(metadataRollback),e=>e.message.includes('EXTERNAL_METRICS_METADATA_PRIVACY_CHANGED'));checks++;});
await rejectProjectionRelationDrift(metadataRollback);
await db.exec(metadataRollback);
same(await scalar("select count(*)::int value from pg_attribute where attrelid='private.external_completion_decision_projections'::regclass and attname='metadata_ready' and not attisdropped"),0,'metadata rollback removes only the staged metadata columns');
same(await scalar('select count(*)::int value from private.external_completion_decision_projections'),3,'metadata rollback preserves existing narrow snapshot rows');
await transaction(async()=>{await db.exec('delete from private.external_completion_decision_projections');await actor();same(await allPeriods(),narrowResults,'missing derived rows preserve complete JSON across all six periods');});
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(projectionRollback),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_ROLLBACK_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('grant select on private.external_completion_decision_projections to anon');await assert.rejects(db.exec(projectionRollback),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_ROLLBACK_OBJECT_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('alter table private.external_packaging_decisions disable trigger external_completion_decision_projection_refresh');await assert.rejects(db.exec(projectionRollback),e=>e.message.includes('EXTERNAL_METRICS_PROJECTION_ROLLBACK_OBJECT_CHANGED'));checks++;});
await own();const derivedBusinessCounts=await counts();await db.exec(projectionRollback);await actor();
same(await allPeriods(),narrowResults,'derived projection rollback preserves complete JSON across all six periods');
await own();same(await scalar("select to_regclass('private.external_completion_decision_projections')::text value"),null,'rollback removes only the derived table');
same(await counts(),derivedBusinessCounts,'derived rollback never changes business or audit rows');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(arraysRollback),e=>e.message.includes('EXTERNAL_METRICS_ARRAYS_ROLLBACK_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('drop index private.external_packaging_decision_completed_dashboard;create index external_packaging_decision_completed_dashboard on private.external_packaging_decisions(import_id)');await assert.rejects(db.exec(arraysRollback),e=>e.message.includes('EXTERNAL_METRICS_ARRAYS_ROLLBACK_INDEX_CHANGED'));checks++;});
await own();await db.exec(arraysRollback);await actor();
same(await allPeriods(),narrowResults,'early stage arrays preserve complete JSON across day, empty day, history and calendar month');
await own();same(await scalar("select to_regclass('private.external_packaging_decision_completed_dashboard')::text value"),null,'rollback removes only the added completed decision index');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(snapshotRollback),e=>e.message.includes('EXTERNAL_METRICS_SNAPSHOT_ROLLBACK_SOURCE_CHANGED'));checks++;});
await own();await db.exec(snapshotRollback);await actor();
same(await allPeriods(),narrowResults,'single snapshot decoding preserves the entire response across dates and periods');
await own();await db.exec(fastRollback);await actor();
same(await allPeriods(),narrowResults,'fast projection preserves the entire response across dates and periods');
await own();await db.exec(narrowRollback);await actor();
same(await allPeriods(),narrowResults,'narrow snapshots preserve the entire response across dates and periods');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(ownershipRollback),e=>e.message.includes('EXTERNAL_METRICS_OWNERSHIP_ROLLBACK_SOURCE_CHANGED'));checks++;});
await own();await db.exec(ownershipRollback);
same(await scalar("select md5(prosrc) value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),'d938296fc223dbc04b86b51dc709be00','ownership rollback restores period optimization');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(periodRollback),e=>e.message.includes('EXTERNAL_METRICS_PERIOD_ROLLBACK_SOURCE_CHANGED'));checks++;});
await own();await db.exec(periodRollback);
same(await scalar("select md5(prosrc) value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),'85632dd452e4f318db944d762b76b862','period rollback restores preceding bounded source');
await transaction(async()=>{await db.exec('grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(boundedRollback),e=>e.message.includes('EXTERNAL_METRICS_BOUNDED_ROLLBACK_SOURCE_CHANGED'));checks++;});
await own();const optimizedCounts=await counts();await db.exec(boundedRollback);
same(await scalar("select md5(prosrc) value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure"),'14a07217406bd5091e2cfd8766835814','optimization rollback restores the exact previous body');
same(await counts(),optimizedCounts,'optimization rollback keeps business and audit records');
const rollback=await readFile(new URL(`../../supabase/rollbacks/${migrationName}`,import.meta.url),'utf8');
await transaction(async()=>{await db.exec("create or replace function public.get_dashboard_external_completion_metrics_v1(p_from date,p_to date) returns jsonb language sql stable security invoker set search_path=pg_catalog as $$select '{}'::jsonb$$");await assert.rejects(db.exec(rollback),e=>e.message.includes('EXTERNAL_METRICS_ROLLBACK_SOURCE_CHANGED'));checks++;});
await transaction(async()=>{await db.exec('grant execute on function public.get_dashboard_external_completion_metrics_v1(date,date) to anon');await assert.rejects(db.exec(rollback),e=>e.message.includes('EXTERNAL_METRICS_ROLLBACK_GRANTS_CHANGED'));checks++;});
await own();const retained=await counts();await db.exec(rollback);
same(await scalar("select to_regprocedure('public.get_dashboard_external_completion_metrics_v1(date,date)') value"),null,'guarded rollback removes public read projection');
same(await scalar("select to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)') value"),null,'guarded rollback removes private read projection');
same(await scalar("select to_regprocedure('private.external_completion_metric_number_v1(text)') value"),null,'guarded rollback removes owner-only numeric helper');
same(await counts(),retained,'rollback preserves business and audit ledger records');
same(await scalar("select to_regclass('private.external_packaging_completed_metrics_v1') is not null value"),true,'rollback intentionally retains harmless additive index');
await db.exec(migration);await actor();same((await rpc()).coverage.additive_piece_stage_operations,8,'migration reapplies after rollback without business changes');
console.log(JSON.stringify({passed:true,checks,read_only_projection:true,synthetic:true,capacity_claim:false}));
await db.close();

