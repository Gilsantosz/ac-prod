import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const file=name=>readFile(new URL('../../'+name,import.meta.url),'utf8');
const migration=await file('supabase/migrations/20261030151120_promob_batch_read_initplans_v1.sql');
const rollback=await file('supabase/rollbacks/20261030151120_promob_batch_read_initplans_v1.sql');
const baseline=JSON.parse(await file('tests/durable-file-jobs/fixtures/principal-baseline.json'));
const db=new PGlite();let checks=0;
const same=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.v;
const policy=()=>value("SELECT md5(pg_get_expr(polqual,polrelid)) v FROM pg_policy WHERE polrelid='public.promob_import_batches'::regclass AND polname='promob_batches_select'");
const reject=async(sql,pattern)=>{
 await assert.rejects(db.exec(sql),pattern);checks++;
 await db.exec('ROLLBACK;RESET ROLE;SET search_path=pg_catalog,public');
};
try{
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA private;
 CREATE SEQUENCE public.principal_call_counter;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,permissions jsonb,active boolean);
 CREATE TABLE public.promob_import_batches(id integer PRIMARY KEY,sector text);
 INSERT INTO public.promob_import_batches SELECT n,'A' FROM generate_series(1,100)n;
 CREATE TABLE private.file_job_contract_journal_v1(name text PRIMARY KEY,before_snapshot jsonb,after_snapshot jsonb);
 ALTER TABLE private.file_job_contract_journal_v1 ENABLE ROW LEVEL SECURITY;
 CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
 BEGIN PERFORM nextval('public.principal_call_counter');RETURN nullif(current_setting('probe.actor',true),'')::uuid;END$$;
 -- This small policy fixture isolates authorization evaluation counts. The
 -- integration suite and real staged postflight validate the actual seals.
 CREATE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('probe.trusted',true),'true')<>'false'$$;
 CREATE FUNCTION private.collection_piece_status_contract_valid_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('probe.status_seal',true),'true')<>'false'$$;
 CREATE FUNCTION private.collection_piece_details_contract_valid_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('probe.details_seal',true),'true')<>'false'$$;
 ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
 GRANT SELECT ON public.promob_import_batches TO authenticated;
 GRANT USAGE ON SCHEMA private TO authenticated;`);
 for(const identity of ['get_my_role()','has_permission(text)']){
  const entry=baseline.find(x=>x.identity===identity);assert.ok(entry);
  await db.exec(entry.definition.replaceAll('auth.uid()','private.file_job_actor_v1()'));
 }
 await db.exec(await file('supabase/migrations/20260719041050_allow_general_lot_tracking_read.sql'));
 await db.exec(`CREATE POLICY fixture_workspace ON public.promob_import_batches AS RESTRICTIVE FOR SELECT TO authenticated
 USING(sector=current_setting('probe.sector',true));
 CREATE POLICY fixture_write ON public.promob_import_batches FOR UPDATE TO authenticated USING(false) WITH CHECK(false);`);
 const initialCatalog=await value(`SELECT jsonb_build_object('table',(SELECT to_jsonb(c)-'reltuples'-'relpages' FROM pg_class c WHERE c.oid='public.promob_import_batches'::regclass),
 'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY polname) FROM pg_policy p WHERE polrelid='public.promob_import_batches'::regclass)) v`);
 const identities=await value(`SELECT jsonb_agg(to_jsonb(p) ORDER BY p.proname) v FROM pg_proc p WHERE oid IN('public.has_permission(text)'::regprocedure,'public.get_my_role()'::regprocedure)`);
 const cases=[];let index=0;
 for(const role of ['admin','manager','operator',null])for(const active of [true,false,null])
 for(const permissions of [{},{view_traceability:true},{view_pcp:true},{view_traceability:false,view_pcp:false}]){
  const actor='00000000-0000-4000-8000-'+String(++index).padStart(12,'0');
  await db.query('INSERT INTO public.profiles VALUES($1,$2,$3,$4)',[actor,role,JSON.stringify(permissions),active]);
  for(const sector of ['A','B'])cases.push({actor,role,active,permissions,sector});
 }
 const read=async test=>{
  await db.exec('RESET ROLE;ALTER SEQUENCE public.principal_call_counter RESTART WITH 1;SET ROLE authenticated');
  await db.query("SELECT set_config('probe.actor',$1,false),set_config('probe.sector',$2,false)",[test.actor,test.sector]);
  const ids=await value('SELECT coalesce(array_agg(id ORDER BY id),ARRAY[]::integer[]) v FROM public.promob_import_batches');
  await db.exec('RESET ROLE');
  const counter=(await db.query('SELECT last_value::int,is_called FROM public.principal_call_counter')).rows[0];
  return {ids,calls:counter.is_called?counter.last_value:0};
 };
 const before=[];for(const test of cases)before.push(await read(test));
 same(await policy(),'88325deb16bc7841136b2e5c98b704e4','exact canonical before qualification');
 await db.exec(migration);
 same(await policy(),'ce8997ab91af82d6b68459b75676b928','only scalar InitPlans replace direct grant calls');
 const after=[];for(const [i,test] of cases.entries()){
  after.push(await read(test));same(after[i].ids,before[i].ids,JSON.stringify(test));
 }
 const sample=cases.findIndex(t=>t.role==='operator'&&t.active===true&&t.permissions.view_pcp===true&&t.sector==='A');
 same({before:before[sample].calls,after:after[sample].calls},{before:402,after:4},'100 visible rows reduce principal evaluations100.5x');
 // A single reused connection must rebind identity, grants and current sector.
 const allowed=cases[sample],denied=cases.find(t=>t.role==='operator'&&t.active===false&&t.sector==='A');
 same((await read(denied)).ids,[],'revoked profile cannot inherit a preceding permitted principal');
 same((await read({...allowed,sector:'B'})).ids,[],'sector switch cannot inherit a preceding scope');
 same((await read(allowed)).ids.length,100,'returning authorized principal observes its current grant');
 await db.query("UPDATE public.profiles SET permissions='{}' WHERE id=$1",[allowed.actor]);
 same((await read(allowed)).ids,[],'grant revocation is effective on the next statement');
 await db.query('UPDATE public.profiles SET permissions=$2 WHERE id=$1',[allowed.actor,JSON.stringify(allowed.permissions)]);
 for(const actor of ['', 'ffffffff-ffff-4fff-8fff-ffffffffffff'])same((await read({actor,sector:'A'})).ids,[],'missing principal/profile denied');
 await db.exec(migration);
 same(await policy(),'ce8997ab91af82d6b68459b75676b928','identical reapply is idempotent');
 same(await value(`SELECT jsonb_agg(to_jsonb(p) ORDER BY p.proname) v FROM pg_proc p WHERE oid IN('public.has_permission(text)'::regprocedure,'public.get_my_role()'::regprocedure)`),identities,'canonical helper source and metadata untouched');
 await db.exec(rollback);
 same(await policy(),'88325deb16bc7841136b2e5c98b704e4','rollback restores exact original policy');
 same(await value(`SELECT jsonb_build_object('table',(SELECT to_jsonb(c)-'reltuples'-'relpages' FROM pg_class c WHERE c.oid='public.promob_import_batches'::regclass),
 'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY polname) FROM pg_policy p WHERE polrelid='public.promob_import_batches'::regclass)) v`),initialCatalog,'complete table ACL/owner/RLS and all policies restored');
 await db.exec(rollback);await db.exec(migration);
 same(await policy(),'ce8997ab91af82d6b68459b75676b928','rollback is idempotent and exact before may be reapplied');
 await db.exec("ALTER POLICY promob_batches_select ON public.promob_import_batches TO anon");
 await reject(rollback,/ROLLBACK_DRIFT/);
 await db.exec('ALTER POLICY promob_batches_select ON public.promob_import_batches TO authenticated');
 await db.exec(rollback);
 for(const setting of ['trusted','status_seal','details_seal']){
  await db.query('SELECT set_config($1,$2,false)',['probe.'+setting,'false']);
  await reject(migration,/AUTHORITY_DRIFT/);
  await db.query('SELECT set_config($1,$2,false)',['probe.'+setting,'true']);
 }
 await db.exec("ALTER POLICY promob_batches_select ON public.promob_import_batches USING(true)");
 await reject(migration,/REAPPLY_DRIFT|QUAL_DRIFT/);
 await db.exec(`ALTER POLICY promob_batches_select ON public.promob_import_batches USING(has_permission('view_traceability') OR has_permission('view_pcp') OR get_my_role() IN('admin','manager'))`);
 await db.exec('ALTER TABLE public.promob_import_batches DISABLE ROW LEVEL SECURITY');
 await reject(migration,/TABLE_METADATA_DRIFT/);
 await db.exec('ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY');
 await db.exec('ALTER POLICY promob_batches_select ON public.promob_import_batches TO anon');
 await reject(migration,/POLICY_METADATA_DRIFT/);
 await db.exec('ALTER POLICY promob_batches_select ON public.promob_import_batches TO authenticated');
 await db.exec('BEGIN;ALTER TABLE public.promob_import_batches OWNER TO authenticated');
 await reject(migration,/TABLE_METADATA_DRIFT/);
 // reject rolls the isolated transaction back, restoring exact owner ACLs.
 await db.exec(migration);await db.exec(rollback);
 console.log(JSON.stringify({checks,equivalence_cases:cases.length,identical_visibility:true,
  principal_evaluations:{rows:100,before:before[sample].calls,after:after[sample].calls,reduction:before[sample].calls/after[sample].calls},
  scope:'Local PGlite canonical grant bodies; instrumented principal and isolated seal fixture. Actual seals require integrated/staging postflight.'},null,2));
}catch(error){console.error({status:'FAIL',checks,message:error.message,code:error.code});process.exitCode=1;}
finally{await db.close();}
