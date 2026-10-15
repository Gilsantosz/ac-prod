import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE);
const db=new PGlite();
const repo=new URL('../../',import.meta.url), readRepo=p=>fs.readFile(new URL(p,repo),'utf8');
const readFixture=p=>fs.readFile(new URL('./fixtures/'+p,import.meta.url),'utf8');
const baseline=await readFixture('collection-kanban-baseline.sql');
const candidate=await readFixture('collection-kanban-optimized.sql');
const metadata=JSON.parse(await readFixture('collection-kanban-metadata.json'));
const policyContract=JSON.parse(await readFixture('collection-kanban-policy-contract.json'));
const columns=JSON.parse(await readFixture('collection-history-columns.json'));
const sourceHelpers=JSON.parse(await readFixture('collection-workspace-read-helpers.json'));
let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const admin='00000000-0000-0000-0000-000000000001',actorA='00000000-0000-0000-0000-000000000002',actorB='00000000-0000-0000-0000-000000000003',multi='00000000-0000-0000-0000-000000000004';
const id=(prefix,n)=>`${prefix}0000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function scope(uid,sector,sqlRole='authenticated',claimRole=sqlRole){
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[uid||'',claimRole||'',sector?JSON.stringify({'x-client-info':'acprod-workspace/1/'+sector}):'{}']);
 if(sqlRole)await db.exec('SET ROLE '+sqlRole);
}
async function maintenance(){await scope(null,null,null,null);}
function normalize(value){
 if(value.denied)return value;
 const out={...value};
 for(const key of ['groups','rejected','latest_approved'])out[key]=[...out[key]].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 return out;
}
async function call(lots){
 await db.exec('SAVEPOINT kanban_case');
 try{const value=normalize((await db.query('SELECT public.get_traceability_piece_groups_v1($1::uuid[]) AS value',[lots])).rows[0].value);await db.exec('RELEASE SAVEPOINT kanban_case');return value;}
 catch(error){await db.exec('ROLLBACK TO SAVEPOINT kanban_case');await db.exec('RELEASE SAVEPOINT kanban_case');return {denied:error.code,message:error.message};}
}
try{
 await db.exec(await readRepo('tests/sectors/workspace-fixture.sql'));
 await db.exec('CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid());CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cell text,resolved boolean);GRANT ALL ON public.production_collection_events,public.alert_logs TO authenticated,service_role');
 const existing=(await db.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'")).rows;
 const known=new Set(existing.map(c=>c.table_name+'.'+c.column_name));
 for(const c of columns)if(!known.has(c.table_name+'.'+c.column_name))await db.exec(`ALTER TABLE public.${c.table_name} ADD COLUMN ${c.column_name} ${c.column_type}`);
 for(const name of ['20261001135844_sector_profile_grants_editor_v1.sql','20261001171651_sector_workspace_isolation_v1.sql','20261001173446_sector_legacy_import_assignment_v1.sql','20261002130410_sector_workspace_review_guards.sql','20261012013020_workspace_read_scope_performance.sql','20261013161500_workspace_relational_read_scope.sql','20261013182600_workspace_trusted_maintenance_reads.sql'])await db.exec(await readRepo('supabase/migrations/'+name));
 for(const helper of sourceHelpers)await db.exec(helper.definition);
 for(const view of metadata.views.filter(v=>['production_pieces','production_stage_readings'].includes(v.name))){
  await db.exec('DROP VIEW sector_workspace.'+view.name+' CASCADE');
  await db.exec('CREATE VIEW sector_workspace.'+view.name+' WITH(security_barrier=true,security_invoker=true) AS '+view.definition);
  await db.exec('GRANT SELECT ON sector_workspace.'+view.name+' TO authenticated,service_role');
 }
 // The exact existing policy expressions are executed. Their legacy read helpers
 // use explicit synthetic grants, allowing negative permissive-policy cases too.
 await db.exec(`CREATE TABLE public.fixture_legacy_grants(profile_id uuid,kind text,resource_id uuid);
 CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active AND p.role='admin')$$;
 CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT f.resource_id FROM public.fixture_legacy_grants f JOIN public.profiles p ON p.id=f.profile_id AND p.active WHERE f.profile_id=auth.uid() AND f.kind='lot'$$;
 CREATE FUNCTION public.current_profile_readable_order_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT f.resource_id FROM public.fixture_legacy_grants f JOIN public.profiles p ON p.id=f.profile_id AND p.active WHERE f.profile_id=auth.uid() AND f.kind='order'$$;
 CREATE FUNCTION public.current_profile_readable_recorded_piece_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT f.resource_id FROM public.fixture_legacy_grants f JOIN public.profiles p ON p.id=f.profile_id AND p.active WHERE f.profile_id=auth.uid() AND f.kind='piece'$$;
 CREATE FUNCTION public.current_profile_readable_cell_names() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT c.name FROM public.fixture_legacy_grants f JOIN public.profiles p ON p.id=f.profile_id AND p.active JOIN public.cells c ON c.id=f.resource_id WHERE f.profile_id=auth.uid() AND f.kind='cell'$$;
 CREATE FUNCTION public.can_access_production_piece(piece uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.id=piece AND p.lot_id IN(SELECT public.current_profile_readable_lot_ids()))$$;
 CREATE FUNCTION public.can_access_production_lot(lot uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT lot IN(SELECT public.current_profile_readable_lot_ids())$$;
 CREATE FUNCTION private.sector_readable_cell_keys() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT lower(regexp_replace(btrim(c.name),'\\s+',' ','g')) FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id WHERE private.sector_can_read(sc.sector_id)$$;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,private TO authenticated,service_role;
 INSERT INTO public.fixture_legacy_grants VALUES
 ('${actorA}','lot','${id('3',1)}'),('${actorA}','cell','${id('1',1)}'),
 ('${actorB}','lot','${id('3',2)}'),('${actorB}','cell','${id('1',2)}'),
 ('${multi}','lot','${id('3',1)}'),('${multi}','lot','${id('3',2)}'),('${multi}','cell','${id('1',1)}'),('${multi}','cell','${id('1',2)}');`);
 for(const table of ['production_pieces','production_stage_readings']){
  const policies=(await db.query('SELECT polname FROM pg_policy WHERE polrelid=$1::regclass',['public.'+table])).rows;
  for(const p of policies)await db.exec(`DROP POLICY ${p.polname} ON public.${table}`);
 }
 for(const p of policyContract.policy_kind)await db.exec(`CREATE POLICY ${p.policy} ON public.${p.table} AS ${p.permissive} FOR SELECT TO ${p.roles.join(',')} USING(${p.qual})`);
 await maintenance();
 await db.exec(`UPDATE public.production_pieces SET status='in_progress',route_steps=ARRAY['cut','edge'],completed_steps=ARRAY['cut'],production_order_id=CASE WHEN lot_id='${id('3',1)}' THEN '${id('2',1)}'::uuid ELSE '${id('2',2)}'::uuid END;
 INSERT INTO public.production_pieces(id,lot_id,piece_code,status,route_steps,completed_steps) VALUES('${id('4',3)}','${id('3',1)}','LEGACY-A','planned',ARRAY['cut','edge'],'{}'),('${id('4',4)}','${id('3',2)}','LEGACY-B','completed',ARRAY['cut'],ARRAY['cut']),('${id('4',5)}','${id('3',1)}','OWNER-B','blocked',ARRAY['cut'],'{}');
 DELETE FROM private.ws_ownership WHERE relation_name='production_pieces' AND resource_id IN('${id('4',3)}','${id('4',4)}');
 UPDATE private.ws_ownership SET sector_id='${B}' WHERE relation_name='production_pieces' AND resource_id='${id('4',5)}';
 INSERT INTO public.production_lots(id,order_id,lot_code,current_cell) VALUES('${id('3',4)}','${id('2',1)}','PERMISSIVE-DENIED','Corte LSM');
 INSERT INTO public.production_pieces(id,lot_id,piece_code,status) VALUES('${id('4',7)}','${id('3',4)}','NO-LEGACY-GRANT','planned');
 UPDATE public.production_stage_readings SET status='approved',step_name='cut',created_at='2026-10-14T10:00:00Z',notes='initial',pipeline_version=3;`);
 for(let n=1;n<=12;n++){
  const side=n%2?1:2,stamp=n>=9?'2026-10-14T15:00:00Z':`2026-10-14T12:00:${String(n).padStart(2,'0')}Z`;
  await db.query('INSERT INTO public.production_stage_readings(id,lot_id,piece_id,cell_name,status,step_name,created_at,notes,quantity,pipeline_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,3)',[id('9',n),id('3',side),n===11?null:id('4',side),side===1?'Corte LSM':'Corte CS',n%4===0?'rejected':'approved',n%3===0?'edge':'cut',stamp,'Synthetic notes '+n,n]);
 }
 await db.exec(`DELETE FROM private.ws_ownership WHERE relation_name='production_stage_readings' AND resource_id='${id('9',3)}';
 UPDATE private.ws_ownership SET sector_id='${B}' WHERE relation_name='production_stage_readings' AND resource_id='${id('9',5)}';`);
 await db.exec(baseline);
 await db.exec('REVOKE ALL ON FUNCTION public.get_traceability_piece_groups_v1(uuid[]) FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION public.get_traceability_piece_groups_v1(uuid[]) TO authenticated,service_role');
 const functionMetadata=async()=>(await db.query("SELECT proowner,proacl,proconfig,prosecdef,provolatile FROM pg_proc WHERE oid='public.get_traceability_piece_groups_v1(uuid[])'::regprocedure")).rows;
 const beforeMetadata=await functionMetadata();
 const functionBody=async()=>(await db.query("SELECT pg_get_functiondef('public.get_traceability_piece_groups_v1(uuid[])'::regprocedure) body")).rows[0].body;
 const originalBody=await functionBody();
 const migration=await readRepo('supabase/migrations/20261014184223_kanban_authenticated_rls_read.sql');
 const rollback=await readRepo('supabase/rollbacks/20261014184223_kanban_authenticated_rls_read.sql');
 await db.exec(migration);eq(await functionMetadata(),beforeMetadata);eq((await functionBody()).trim(),candidate.trim().replace(/;$/,''));
 const optimizedBody=await functionBody();await db.exec(migration);eq(await functionBody(),optimizedBody);
 const reject=async(sql,pattern)=>{let error;try{await db.exec(sql);}catch(e){error=e;}assert.ok(error);assert.match(error.message,pattern);checks++;};
 await db.exec('ALTER VIEW sector_workspace.production_pieces SET (security_barrier=false)');
 await reject(migration,/KANBAN.*DRIFT/);
 await db.exec('ALTER VIEW sector_workspace.production_pieces SET (security_barrier=true)');
 await db.exec('GRANT EXECUTE ON FUNCTION public.get_traceability_piece_groups_v1(uuid[]) TO anon');
 await reject(migration,/KANBAN_FUNCTION_ACL_DRIFT/);await reject(rollback,/KANBAN_AUTH_RLS_ROLLBACK_DRIFT/);
 await db.exec('REVOKE EXECUTE ON FUNCTION public.get_traceability_piece_groups_v1(uuid[]) FROM anon');
 await db.exec(optimizedBody.replace('BEGIN\n','BEGIN\n-- Test-only body drift\n'));
 await reject(migration,/KANBAN_AUTH_RLS_BASELINE_DRIFT/);await reject(rollback,/KANBAN_AUTH_RLS_ROLLBACK_DRIFT/);
 await db.exec(optimizedBody);await db.exec(rollback);eq(await functionBody(),originalBody);eq(await functionMetadata(),beforeMetadata);
 await db.exec(migration);
 const scenarios=[null,[],[id('3',1)],[id('3',2)],[id('3',1),id('3',2),id('3',4)],[id('3',1),id('3',1),null],[id('3',999)],Array(500).fill(id('3',1)),Array(501).fill(id('3',1))];
 const contexts=[[actorA,A],[actorB,B],[actorA,B],[actorA,null],[multi,A],[multi,B],[multi,null],[admin,A],[admin,null],[null,A,'service_role'],[null,null,'service_role'],[actorA,A,null,'authenticated'],[null,null,null,null]];
 const modes=[['normal',null],['view_piece_select_revoked','REVOKE SELECT ON sector_workspace.production_pieces FROM authenticated'],['view_reading_select_revoked','REVOKE SELECT ON sector_workspace.production_stage_readings FROM authenticated'],['table_piece_select_revoked','REVOKE SELECT ON public.production_pieces FROM authenticated'],['table_reading_select_revoked','REVOKE SELECT ON public.production_stage_readings FROM authenticated'],['piece_rls_disabled','ALTER TABLE public.production_pieces DISABLE ROW LEVEL SECURITY'],['reading_rls_disabled','ALTER TABLE public.production_stage_readings DISABLE ROW LEVEL SECURITY'],['auth_owns_piece','ALTER TABLE public.production_pieces OWNER TO authenticated'],['auth_bypass_rls','ALTER ROLE authenticated BYPASSRLS'],['uid_inactive',`UPDATE public.profiles SET active=false WHERE id='${actorA}'`],['uid_revoked',`DELETE FROM public.sector_profiles WHERE profile_id='${actorA}'`],['permissive_grant_revoked',`DELETE FROM public.fixture_legacy_grants WHERE profile_id='${actorA}'`]];
 const results=[];
 for(const [mode,change] of modes){
  const selectedContexts=mode==='normal'?contexts:[[actorA,A],[actorB,B],[null,A,'service_role'],[actorA,A,null,'authenticated']];
  const args=mode==='normal'?scenarios:[[id('3',1),id('3',2),id('3',4)]];
  await maintenance();await db.exec('BEGIN');if(change)await db.exec(change);
  const pair=[];
  for(const body of [baseline,candidate]){
   await maintenance();await db.exec(body);const outcomes=[];
   for(const context of selectedContexts){
    await scope(...context);
    for(const ids of args)outcomes.push({context,ids,value:await call(ids)});
   }
   pair.push(outcomes);
  }
  eq(pair[0],pair[1]);
  results.push({mode,outcomes:pair[1]});
  await db.exec('ROLLBACK');
 }
 const normal=results.find(r=>r.mode==='normal').outcomes;
 const selectedA=normal.find(r=>r.context[0]===actorA&&r.context[1]===A&&JSON.stringify(r.ids)===JSON.stringify([id('3',1),id('3',2),id('3',4)])).value;
 eq(selectedA.piece_count,2);eq(selectedA.groups.reduce((n,g)=>n+g.piece_count,0),2);
 eq(selectedA.latest_approved.length,1);eq(selectedA.latest_approved[0].id,id('9',11));
 eq(Object.keys(selectedA.latest_approved[0]).length,58);
 eq(normal.find(r=>r.context[0]===actorA&&r.context[1]===B&&JSON.stringify(r.ids)===JSON.stringify([id('3',1),id('3',2),id('3',4)])).value.denied,'42501');
 for(const ids of [null,[]])eq(normal.find(r=>r.context[0]===actorA&&r.context[1]===A&&JSON.stringify(r.ids)===JSON.stringify(ids)).value,{version:1,piece_count:0,groups:[],rejected:[],latest_approved:[]});
 for(const context of contexts){
  const rejected=normal.find(r=>JSON.stringify(r.context)===JSON.stringify(context)&&r.ids?.length===501).value;
  assert.ok(['22023','42501'].includes(rejected.denied));checks++;
 }
 for(const mode of ['view_piece_select_revoked','view_reading_select_revoked','table_piece_select_revoked','table_reading_select_revoked'])eq(results.find(r=>r.mode===mode).outcomes.find(r=>r.context[0]===actorA&&r.context[1]===A).value.denied,'42501');
 eq(results.find(r=>r.mode==='uid_inactive').outcomes.find(r=>r.context[0]===actorA&&r.context[1]===A).value.denied,'42501');
 eq(results.find(r=>r.mode==='uid_revoked').outcomes.find(r=>r.context[0]===actorA&&r.context[1]===A).value.denied,'42501');
 eq(results.find(r=>r.mode==='permissive_grant_revoked').outcomes.find(r=>r.context[0]===actorA&&r.context[1]===A).value.piece_count,0);
 console.log(JSON.stringify({passed:true,checks,comparisons:results.reduce((n,r)=>n+r.outcomes.length,0),exactPolicyExpressions:true,legacyPermissionFixtures:true,ownedUnownedAndForeignEquivalent:true,roleAclRlsFallbackEquivalent:true,allDtoFieldsEquivalent:true,outerArraysComparedAsMultisets:true}));
}catch(error){console.error(JSON.stringify({passed:false,checks,message:error.message,code:error.code,detail:error.detail,where:error.where,query:error.query?.slice(-400),stack:error.stack}));process.exitCode=1;}
finally{await db.close();}
