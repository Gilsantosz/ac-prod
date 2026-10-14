import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
// Test-only engine; CI pins it outside application dependencies.
const engine=process.env.PGLITE_MODULE || '/tmp/quality-test-engine/node_modules/@electric-sql/pglite/dist/index.js';
const {PGlite}=await import(engine);
const db=new PGlite();
const read=p=>fs.readFile(new URL('./fixtures/'+p,import.meta.url),'utf8');
const repo=p=>fs.readFile(new URL('../../'+p,import.meta.url),'utf8');
const contract=JSON.parse(await read('collection-piece-status-contract.json'));
const extra=JSON.parse(await read('collection-piece-status-helper-sources.json'))[0].functions;
const views=JSON.parse(await read('collection-piece-status-workspace-views.json'));
const guardContract=JSON.parse(await read('collection-piece-status-guard-contract.json'));
const privateViews=JSON.parse(await read('collection-piece-status-private-views.json'))[0].views;
let checks=0,comparisons=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const id=(prefix,n)=>`${prefix}0000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const actor=id('0',2),admin=id('0',1),foreign=id('0',3);
async function scope(who,sector,sqlRole='authenticated',claimRole=sqlRole,headers){await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[who||'',claimRole||'',headers??(sector?JSON.stringify({'x-client-info':'acprod-workspace/1/'+sector}):'{}')]);if(sqlRole)await db.exec('SET ROLE '+sqlRole);}
const maintenance=()=>scope(null,null,null,null);
const fields='id,status,replacement_status,lot_id,lot_code,order_number,customer_name,current_stage,piece_uid,traceability_code,piece_name,route_steps,completed_steps';
async function outcome(kind,ids){await db.exec('SAVEPOINT compare');try{const q=kind==='old'?`SELECT ${fields} FROM public.production_pieces WHERE id=ANY($1::uuid[])`:'SELECT * FROM public.get_collection_piece_statuses_v1($1::uuid[])';const rows=(await db.query(q,[ids])).rows.sort((a,b)=>a.id.localeCompare(b.id));await db.exec('RELEASE SAVEPOINT compare');return {rows};}catch(e){await db.exec('ROLLBACK TO SAVEPOINT compare');await db.exec('RELEASE SAVEPOINT compare');return {error:e.code,message:e.message};}}
const sqlQuote=s=>"'"+s.replaceAll("'","''")+"'";
async function capture(){
 const functions=[];
 for(const f of guardContract.functions){const sig=f.signature.includes('.')?f.signature:'public.'+f.signature;functions.push((await db.query("SELECT jsonb_build_object('signature',$1::text,'body_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) value FROM pg_proc p WHERE p.oid=to_regprocedure($1)",[sig])).rows[0].value);}
 const capturedViews=[];
 for(const v of guardContract.views)capturedViews.push((await db.query("SELECT jsonb_build_object('name',$1::text,'body_md5',md5(pg_get_viewdef(c.oid,true)),'owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions) value FROM pg_class c WHERE c.oid=to_regclass($1)",[v.name])).rows[0].value);
 const table=(await db.query("SELECT jsonb_build_object('name','public.production_pieces','owner',pg_get_userbyid(relowner),'acl',relacl,'rls',relrowsecurity,'forced',relforcerowsecurity) value FROM pg_class WHERE oid='public.production_pieces'::regclass")).rows[0].value;
 const policies=(await db.query("SELECT jsonb_agg(jsonb_build_object('name',policyname,'roles',roles,'command',cmd,'permissive',permissive,'qual',qual,'with_check',with_check) ORDER BY policyname) value FROM pg_policies WHERE schemaname='public' AND tablename='production_pieces' AND cmd IN('SELECT','ALL')")).rows[0].value;
 functions.sort((a,b)=>a.signature.localeCompare(b.signature));capturedViews.sort((a,b)=>a.name.localeCompare(b.name));return {functions,views:capturedViews,table,policies};
}
try{
 await db.exec(await repo('tests/sectors/workspace-fixture.sql'));
 await db.exec('CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid());CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cell text,resolved boolean);CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid());GRANT ALL ON public.production_collection_events,public.alert_logs,public.production_lot_items TO authenticated,service_role');
 const columns=[...JSON.parse(await read('collection-history-columns.json')),...JSON.parse(await read('collection-piece-status-extra-columns.json'))];
 const existing=(await db.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'")).rows;
 const seen=new Set(existing.map(x=>x.table_name+'.'+x.column_name));
 for(const c of columns)if(!seen.has(c.table_name+'.'+c.column_name)){await db.exec(`ALTER TABLE public.${c.table_name} ADD COLUMN ${c.column_name} ${c.column_type}`);seen.add(c.table_name+'.'+c.column_name);}
 for(const file of ['20261001135844_sector_profile_grants_editor_v1.sql','20261001171651_sector_workspace_isolation_v1.sql','20261001173446_sector_legacy_import_assignment_v1.sql','20261002130410_sector_workspace_review_guards.sql','20261012013020_workspace_read_scope_performance.sql','20261013161500_workspace_relational_read_scope.sql','20261013182600_workspace_trusted_maintenance_reads.sql'])await db.exec(await repo('supabase/migrations/'+file));
 for(const h of JSON.parse(await read('collection-workspace-read-helpers.json')))await db.exec(h.definition);
 await db.exec(await repo('tests/sectors/sector-can-read-actor-point-candidate.sql'));
 await db.exec('CREATE TABLE private.sector_access_control(singleton boolean PRIMARY KEY,enforced boolean);INSERT INTO private.sector_access_control VALUES(true,true)');
 await db.exec('CREATE OR REPLACE FUNCTION private.sector_legacy_profile_can_access_cell(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$');
 for(const h of extra)await db.exec(h.definition);
 for(const name of ['current_profile_has_global_cell_access','current_profile_readable_lot_ids','current_profile_readable_order_ids','current_profile_readable_recorded_piece_ids','can_access_production_lot','can_access_production_order','can_access_production_piece'])await db.exec(contract.functions.find(h=>h.signature.startsWith(name+'(')).definition);
 // Same relational view predicates and column projections; no synthetic permission sets.
 for(const v of privateViews){await db.exec('DROP VIEW IF EXISTS '+v.name+' CASCADE');await db.exec('CREATE VIEW '+v.name+' WITH(security_barrier=true,security_invoker=false) AS '+v.definition);await db.exec('GRANT SELECT ON '+v.name+' TO authenticated,service_role');}
 for(const v of views){await db.exec('DROP VIEW IF EXISTS '+v.name+' CASCADE');await db.exec('CREATE VIEW '+v.name+' WITH(security_barrier=true,security_invoker=true) AS '+v.definition);await db.exec('GRANT SELECT ON '+v.name+' TO authenticated,service_role');}
 await db.exec('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,private TO authenticated,service_role');
 for(const p of (await db.query("SELECT polname FROM pg_policy WHERE polrelid='public.production_pieces'::regclass")).rows)await db.exec('DROP POLICY '+p.polname+' ON public.production_pieces');
 for(const p of contract.policies.filter(x=>['SELECT','ALL'].includes(x.command)))await db.exec(`CREATE POLICY ${p.name} ON public.production_pieces AS ${p.permissive} FOR ${p.command} TO ${p.roles.join(',')} USING(${p.qual})`);
 await maintenance();
 const own=async(rel,resource,sector=A)=>{await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES($1,$2,$3,'linked') ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id",[rel,resource,sector]);};
 const pieces=[];
 for(let n=11;n<=18;n++){
  await db.query('INSERT INTO public.production_orders(id,order_number) VALUES($1,$2)',[id('2',n),'SYN-'+n]);await own('production_orders',id('2',n));
  await db.query('INSERT INTO public.production_lots(id,order_id,lot_code,current_cell) VALUES($1,$2,$3,$4)',[id('3',n),id('2',n),'LOT-'+n,n===11?'Corte LSM':null]);await own('production_lots',id('3',n));
  await db.query("INSERT INTO public.production_pieces(id,lot_id,piece_code,status,route_steps,completed_steps) VALUES($1,$2,$3,'planned',ARRAY['cut','edge'],ARRAY['cut'])",[id('4',n),id('3',n),'PIECE-'+n]);await own('production_pieces',id('4',n));pieces.push(id('4',n));
 }
 // One independent lot per each of six original paths, with exact cell spelling.
 await db.query('INSERT INTO public.production_lot_items(id,lot_id,current_cell) VALUES($1,$2,$3)',[id('7',12),id('3',12),'Corte LSM']);await own('production_lot_items',id('7',12));
 await db.query('INSERT INTO public.production_routes(id,lot_id,cell_name) VALUES($1,$2,$3)',[id('7',13),id('3',13),'Corte LSM']);await own('production_routes',id('7',13));
 await db.query('INSERT INTO public.production_stage_readings(id,lot_id,cell_name) VALUES($1,$2,$3)',[id('7',14),id('3',14),'Corte LSM']);await own('production_stage_readings',id('7',14));
 await db.query('INSERT INTO public.production_collection_events(id,lot_id,cell_name) VALUES($1,$2,$3)',[id('7',15),id('3',15),'Corte LSM']);await own('production_collection_events',id('7',15));
 await db.query('INSERT INTO public.production_entries(id,production_order_id,cell) VALUES($1,$2,$3)',[id('7',16),id('2',16),'Corte LSM']);await own('production_entries',id('7',16));
 await db.query('INSERT INTO public.production_stage_readings(id,piece_id,cell_name) VALUES($1,$2,$3)',[id('7',17),id('4',17),'Corte LSM']);await own('production_stage_readings',id('7',17));
 await db.query('INSERT INTO public.production_stage_readings(id,piece_id,cell_name) VALUES($1,$2,$3)',[id('7',18),id('4',18),' corte lsm ']);await own('production_stage_readings',id('7',18));
 // An authorized sibling lot may authorize a piece through its order.
 await db.query("INSERT INTO public.production_lots(id,order_id,lot_code,current_cell) VALUES($1,$2,'SIBLING','Corte LSM')",[id('3',19),id('2',18)]);await own('production_lots',id('3',19));
 await db.query('UPDATE public.production_pieces SET production_order_id=$1 WHERE id=$2',[id('2',18),id('4',18)]);
 // An orphan order is excluded even when an entry references its identifier.
 await db.query('UPDATE public.production_pieces SET lot_id=NULL,production_order_id=$1 WHERE id=$2',[id('2',99),id('4',17)]);
 await db.query('UPDATE public.production_stage_readings SET cell_name=NULL WHERE id=$1',[id('7',17)]);
 await db.query('INSERT INTO public.production_entries(id,production_order_id,cell) VALUES($1,$2,$3)',[id('7',99),id('2',99),'Corte LSM']);await own('production_entries',id('7',99));
 await db.exec(`DELETE FROM private.ws_ownership WHERE relation_name='production_pieces' AND resource_id='${id('4',12)}'`);
 await own('production_pieces',id('4',13),B);
 // Fixture metadata is synthetic; source function/view bodies and policies are real.
 // Capture the fixture's baseline contract so runtime drift checks remain meaningful.
 const canonicalSource=await repo('supabase/migrations/20261014202005_collection_piece_status_point_read.sql');const captured=await capture();
 const realSource=canonicalSource.split("VALUES(true,'")[1].split("'::jsonb,'[]'::jsonb)")[0];
 const fixtureSource=JSON.stringify(captured).replaceAll("'","''");
 const migration=canonicalSource.replaceAll(realSource,fixtureSource);
 const rollback=(await repo('supabase/rollbacks/20261014202005_collection_piece_status_point_read.sql')).replaceAll(realSource,fixtureSource);
 const reject=async(sql,message,inTransaction=false)=>{let error;if(inTransaction)await db.exec('SAVEPOINT reject_case');try{await db.exec(sql);}catch(e){error=e;}if(inTransaction){await db.exec('ROLLBACK TO SAVEPOINT reject_case');await db.exec('RELEASE SAVEPOINT reject_case');}assert.ok(error);eq(error.message,message);};
 await db.exec('CREATE FUNCTION private.collection_piece_status_contract_valid_v1() RETURNS boolean LANGUAGE sql AS $$SELECT false$$');
 await reject(migration,'COLLECTION_PIECE_STATUS_OBJECT_COLLISION');await db.exec('DROP FUNCTION private.collection_piece_status_contract_valid_v1()');
 await db.exec('CREATE TABLE private.collection_piece_status_scope_contract_v1(singleton boolean PRIMARY KEY,contract jsonb,envelope jsonb)');
 await reject(migration,'COLLECTION_PIECE_STATUS_JOURNAL_DRIFT');await db.exec('DROP TABLE private.collection_piece_status_scope_contract_v1');
 await db.exec('BEGIN');await db.exec('REVOKE SELECT ON sector_workspace.production_lots FROM authenticated');
 await reject(migration,'COLLECTION_PIECE_STATUS_SOURCE_DRIFT',true);await db.exec('ROLLBACK');
 await db.exec(migration);eq((await db.query('SELECT private.collection_piece_status_contract_valid_v1() value')).rows,[{value:true}]);
 const envelope=(await db.query('SELECT envelope FROM private.collection_piece_status_scope_contract_v1 WHERE singleton')).rows[0].envelope;
 await db.exec(migration);eq((await db.query('SELECT envelope FROM private.collection_piece_status_scope_contract_v1 WHERE singleton')).rows[0].envelope,envelope);
 for(const change of ["REVOKE EXECUTE ON FUNCTION private.get_collection_piece_statuses_point_v1(uuid[]) FROM authenticated", "UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{policies}','[]')"]){await db.exec('BEGIN');await db.exec(change);await reject(migration,'COLLECTION_PIECE_STATUS_INSTALLATION_DRIFT',true);await db.exec('ROLLBACK');}
 await db.exec('BEGIN');await db.exec('GRANT SELECT ON private.collection_piece_status_scope_contract_v1 TO authenticated');await reject(migration,'COLLECTION_PIECE_STATUS_JOURNAL_DRIFT',true);await reject(rollback,'COLLECTION_PIECE_STATUS_ROLLBACK_DRIFT',true);await db.exec('ROLLBACK');
 const pointBody=(await db.query("SELECT pg_get_functiondef('private.get_collection_piece_statuses_point_v1(uuid[])'::regprocedure) body")).rows[0].body;
 await db.exec(pointBody.replace('BEGIN\n','BEGIN\n-- Meaningful body drift\n'));await reject(migration,'COLLECTION_PIECE_STATUS_INSTALLATION_DRIFT');await reject(rollback,'COLLECTION_PIECE_STATUS_ROLLBACK_DRIFT');await db.exec(pointBody);
 await db.exec(rollback);eq(await capture(),captured);eq((await db.query("SELECT to_regclass('private.collection_piece_status_scope_contract_v1') journal,to_regprocedure('public.get_collection_piece_statuses_v1(uuid[])') endpoint")).rows,[{journal:null,endpoint:null}]);await db.exec(rollback);checks++;
 await db.exec(migration);

 const live=JSON.parse(await fs.readFile(new URL('./fixtures/collection-piece-details-live-columns.json',import.meta.url),'utf8')).proof;
 for(const c of live.piece_table.columns){
  const exists=(await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='production_pieces' AND column_name=$1",[c.name])).rows.length;
  if(!exists)await db.exec(`ALTER TABLE public.production_pieces ADD COLUMN ${c.name} ${c.type}`);
 }
 await db.query("UPDATE public.production_pieces SET piece_name='Painel físico',piece_uid='UID-LEGACY',traceability_code='CODE-NEW',piece_code='CODE-OLD',material='MDF18',width=450,height=720,thickness=18 WHERE id=$1",[id('4',11)]);
 const sourceSigs=['private.collection_piece_status_contract_valid_v1()','private.get_collection_piece_statuses_point_v1(uuid[])'];
 const ownSigs=['private.collection_piece_details_contract_valid_v1()','private.get_collection_piece_details_point_v1(uuid)','public.get_collection_piece_details_v1(uuid)'];
 const fnMetadata=async signature=>(await db.query("SELECT jsonb_build_object('signature',$1::text,'body_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'returns_set',p.proretset,'return_type',pg_get_function_result(p.oid)) value FROM pg_proc p WHERE p.oid=to_regprocedure($1)",[signature])).rows[0].value;
 const detailsSource=await Promise.all(sourceSigs.map(fnMetadata));
 const sealed=JSON.parse(await fs.readFile(new URL('./fixtures/collection-piece-details-sealed-source.json',import.meta.url),'utf8'));
 const detailsCanonicalSource=await repo('supabase/migrations/20261014224645_collection_piece_details_point_read.sql');
 const detailsMigration=detailsCanonicalSource.replace(JSON.stringify(sealed.source),JSON.stringify(detailsSource));
 const detailsRollback=(await repo('supabase/rollbacks/20261014224645_collection_piece_details_point_read.sql')).replace(JSON.stringify(sealed.source),JSON.stringify(detailsSource));
 assert.notEqual(detailsMigration,detailsCanonicalSource,'Only synthetic fixture source metadata is substituted; new bodies/envelope/guards remain exact.');
 const rejectDetails=async(sql,message)=>{let error;try{await db.exec(sql);}catch(e){error=e;}await db.exec('ROLLBACK');eq(error?.message,message);};
 await db.exec('CREATE FUNCTION public.get_collection_piece_details_v1(uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT NULL::jsonb$$');
 await rejectDetails(detailsMigration,'COLLECTION_PIECE_DETAILS_OBJECT_COLLISION');await db.exec('DROP FUNCTION public.get_collection_piece_details_v1(uuid)');
 await db.exec('CREATE TABLE private.collection_piece_details_contract_v1(singleton boolean PRIMARY KEY)');
 await rejectDetails(detailsMigration,'COLLECTION_PIECE_DETAILS_JOURNAL_DRIFT');await db.exec('DROP TABLE private.collection_piece_details_contract_v1');
 await db.exec(detailsMigration);
 const detailsEnvelope=await Promise.all(ownSigs.map(fnMetadata));
 eq(detailsEnvelope,sealed.envelope);eq((await db.query('SELECT private.collection_piece_details_contract_valid_v1() value')).rows,[{value:true}]);
 await db.exec(detailsMigration);eq(await Promise.all(ownSigs.map(fnMetadata)),detailsEnvelope);
 const oldStatusEnvelope=(await db.query('SELECT envelope FROM private.collection_piece_status_scope_contract_v1 WHERE singleton')).rows[0].envelope;
 async function detailOutcome(kind,piece){
  await db.exec('SAVEPOINT details_compare');
  try{const sql=kind==='old'?'SELECT to_jsonb(p) value FROM public.production_pieces p WHERE p.id=$1::uuid':'SELECT public.get_collection_piece_details_v1($1::uuid) value';const rows=(await db.query(sql,[piece])).rows;await db.exec('RELEASE SAVEPOINT details_compare');return{value:rows[0]?.value??null};}
  catch(e){await db.exec('ROLLBACK TO SAVEPOINT details_compare');await db.exec('RELEASE SAVEPOINT details_compare');return{error:e.code};}
 }
 const detailContexts=[[actor,A],[foreign,B],[actor,B],[actor,null],[admin,A],[admin,null],[id('0',4),A],[id('0',4),null],[null,A,'service_role'],[null,null,'service_role'],[actor,A,null,'authenticated'],[null,null,null,null],[actor,A,'authenticated','service_role'],[null,A],[actor,A,'authenticated','authenticated','{broken'],['invalid-uid',A],[null,null,'anon','anon']];
 const targets=[null,id('4',999),id('4',11),id('4',12),id('4',13),id('4',14),id('4',15),id('4',16),id('4',17),id('4',18),id('4',1),id('4',2)];
 const detailModes=[['normal',null],
 ['profile_inactive',`UPDATE public.profiles SET active=false WHERE id='${actor}'`],
 ['profile_null',`UPDATE public.profiles SET active=NULL WHERE id='${actor}'`],
 ['scope_revoked',`DELETE FROM public.sector_profiles WHERE profile_id='${actor}'`],
 ['table_select_revoked','REVOKE SELECT ON public.production_pieces FROM authenticated'],
 ['workspace_parent_select_revoked','REVOKE SELECT ON sector_workspace.production_lots FROM authenticated'],
 ['new_point_execute_revoked','REVOKE EXECUTE ON FUNCTION private.get_collection_piece_details_point_v1(uuid) FROM authenticated'],
 ['new_guard_execute_revoked','REVOKE EXECUTE ON FUNCTION private.collection_piece_details_contract_valid_v1() FROM authenticated'],
 ['existing_point_execute_revoked','REVOKE EXECUTE ON FUNCTION private.get_collection_piece_statuses_point_v1(uuid[]) FROM authenticated'],
 ['existing_guard_execute_revoked','REVOKE EXECUTE ON FUNCTION private.collection_piece_status_contract_valid_v1() FROM authenticated'],
 ['new_point_missing','DROP FUNCTION private.get_collection_piece_details_point_v1(uuid)'],
 ['new_guard_missing','DROP FUNCTION private.collection_piece_details_contract_valid_v1()'],
 ['existing_point_missing','DROP FUNCTION private.get_collection_piece_statuses_point_v1(uuid[])'],
 ['existing_guard_missing','DROP FUNCTION private.collection_piece_status_contract_valid_v1()'],
 ['new_journal_missing','DROP TABLE private.collection_piece_details_contract_v1'],
 ['new_journal_acl_drift','GRANT SELECT ON private.collection_piece_details_contract_v1 TO authenticated'],
 ['new_journal_rls_drift','ALTER TABLE private.collection_piece_details_contract_v1 DISABLE ROW LEVEL SECURITY'],
 ['new_journal_policy_drift','CREATE POLICY unsafe ON private.collection_piece_details_contract_v1 USING(true)'],
 ['existing_journal_acl_drift','GRANT SELECT ON private.collection_piece_status_scope_contract_v1 TO authenticated'],
 ['piece_rls_disabled','ALTER TABLE public.production_pieces DISABLE ROW LEVEL SECURITY'],
 ['piece_force_rls','ALTER TABLE public.production_pieces FORCE ROW LEVEL SECURITY'],
 ['auth_owns_table','ALTER TABLE public.production_pieces OWNER TO authenticated'],
 ['auth_bypass_rls','ALTER ROLE authenticated BYPASSRLS'],
 ['policy_expansion_drift','CREATE POLICY details_additional ON public.production_pieces FOR ALL TO PUBLIC USING(true) WITH CHECK(true)'],
 ['policy_restriction_drift',"CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT NULL::uuid WHERE false$$"],
 ['future_full_row_column',"ALTER TABLE public.production_pieces ADD COLUMN future_full_row_field text DEFAULT 'must-be-preserved'"]];
 const normal=[];
 for(const[mode,change]of detailModes){
  await maintenance();await db.exec('BEGIN');if(change)await db.exec(change);
  for(const ctx of mode==='normal'?detailContexts:[[actor,A],[foreign,B],[null,null,'service_role'],[actor,A,null,'authenticated']]){
   await scope(...ctx);
   for(const target of mode==='normal'?targets:[null,id('4',999),id('4',11),id('4',13),id('4',18)]){
    const old=await detailOutcome('old',target),now=await detailOutcome('new',target);eq(now,old);comparisons++;
    if(mode==='normal')normal.push({ctx,target,result:now});
   }
  }await db.exec('ROLLBACK');
 }
 const full=normal.find(r=>r.ctx[0]===actor&&r.ctx[1]===A&&r.target===id('4',11)).result.value;
 for(const key of live.piece_table.columns.map(c=>c.name))eq(Object.hasOwn(full,key),true);
 eq(full.piece_uid,'UID-LEGACY');eq(full.traceability_code,'CODE-NEW');eq(full.piece_code,'CODE-OLD');eq(full.width,450);eq(full.height,720);eq(full.thickness,18);
 // A source metadata drift that makes the private helper unsafe must never be
 // called. Public RLS still hides the foreign-owned fixture piece.
 await maintenance();await db.exec('BEGIN');
 const body=(await db.query("SELECT pg_get_functiondef('private.get_collection_piece_details_point_v1(uuid)'::regprocedure) body")).rows[0].body;
 await db.exec("CREATE OR REPLACE FUNCTION private.get_collection_piece_details_point_v1(p_piece_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT to_jsonb(p) FROM public.production_pieces p WHERE p.id=$1$$");
 await scope(actor,A);eq(await detailOutcome('new',id('4',13)),await detailOutcome('old',id('4',13)));comparisons++;await db.exec('ROLLBACK');
 for(const sig of ['private.get_collection_piece_details_point_v1(uuid)','private.get_collection_piece_statuses_point_v1(uuid[])']){
  await maintenance();await db.exec('BEGIN');await scope(actor,null);await db.exec('SAVEPOINT direct_private');let denied;try{await db.query(`SELECT ${sig.startsWith('private.get_collection_piece_details')?'private.get_collection_piece_details_point_v1($1::uuid)':'private.get_collection_piece_statuses_point_v1(ARRAY[$1::uuid])'}`,[id('4',11)]);}catch(e){denied=e;}await db.exec('ROLLBACK TO SAVEPOINT direct_private');eq(denied?.code,'42501');await db.exec('ROLLBACK');
 }
 await maintenance();eq((await db.query('SELECT envelope FROM private.collection_piece_status_scope_contract_v1 WHERE singleton')).rows[0].envelope,oldStatusEnvelope);
 eq((await db.query("SELECT prosecdef FROM pg_proc WHERE oid='public.get_collection_piece_details_v1(uuid)'::regprocedure")).rows,[{prosecdef:false}]);
 for(const change of [
  'GRANT SELECT ON private.collection_piece_details_contract_v1 TO authenticated',
  'ALTER TABLE private.collection_piece_details_contract_v1 DISABLE ROW LEVEL SECURITY',
  'CREATE POLICY unknown ON private.collection_piece_details_contract_v1 USING(true)',
  "UPDATE private.collection_piece_details_contract_v1 SET envelope='[]'::jsonb",
  'ALTER FUNCTION public.get_collection_piece_details_v1(uuid) VOLATILE',
  'REVOKE EXECUTE ON FUNCTION private.get_collection_piece_details_point_v1(uuid) FROM authenticated',
  "CREATE OR REPLACE FUNCTION private.get_collection_piece_details_point_v1(p_piece_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT to_jsonb(p) FROM public.production_pieces p WHERE p.id=$1$$"
 ]){
  await maintenance();await db.exec('BEGIN');await db.exec(change);
  let failedApply,failedRollback;
  for(const[k,sql]of[['apply',detailsMigration],['rollback',detailsRollback]]){
   await db.exec('SAVEPOINT own_drift');try{await db.exec(sql);}catch(e){if(k==='apply')failedApply=e;else failedRollback=e;}
   await db.exec('ROLLBACK TO SAVEPOINT own_drift');await db.exec('RELEASE SAVEPOINT own_drift');
  }
  eq(!!failedApply,true);eq(!!failedRollback,true);await db.exec('ROLLBACK');
 }
 await maintenance();await db.exec(detailsRollback);
 eq((await db.query("SELECT to_regclass('private.collection_piece_details_contract_v1') journal,to_regprocedure('public.get_collection_piece_details_v1(uuid)') endpoint")).rows,[{journal:null,endpoint:null}]);
 eq((await db.query('SELECT envelope FROM private.collection_piece_status_scope_contract_v1 WHERE singleton')).rows[0].envelope,oldStatusEnvelope);
 await db.exec(detailsRollback);checks++;await db.exec(detailsMigration);eq(await Promise.all(ownSigs.map(fnMetadata)),detailsEnvelope);
 console.log(JSON.stringify({passed:true,checks,comparisons,sourceFixture:'canonical collection-piece-status real policies/helpers/views + current67 public columns',publicFullRowFieldsChecked:live.piece_table.columns.length,originalStatusEnvelopeUnchanged:true,newRPCInvoker:true,privateAuthorizationBeforePKRead:true,normalRolesHeadersNullOutscopeAclRlsAndDriftFallback:true,remoteCalls:0,canonicalApplyReapplyDriftRollbackAndOriginalStatusUnchanged:true}));
}catch(e){console.error(JSON.stringify({passed:false,checks,comparisons,message:e.message,code:e.code,detail:e.detail,where:e.where,query:e.query?.slice(-700),stack:e.stack}));process.exitCode=1;}
finally{await db.close();}
