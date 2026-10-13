import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db=new PGlite(), actor='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const scalar=async sql=>Object.values((await db.query(sql)).rows[0])[0];
try {
 await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.uid',true),'')::uuid$$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.role',true)$$;
 CREATE FUNCTION public.can_manage_replacement_actions() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.manager',true)='true'$$;
 CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,original_piece_id uuid,is_replacement boolean,status text,completed_steps text[]);
 CREATE TABLE public.production_stage_readings(piece_id uuid,user_id uuid,status text,event_type text,step_name text,created_at timestamptz);
 CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,status text,replacement_piece_id uuid,original_piece_id uuid,completed_at timestamptz,updated_at timestamptz,notes text);
 CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces;
 CREATE VIEW sector_workspace.production_stage_readings AS SELECT * FROM public.production_stage_readings;
 -- Simulate the real reading-trigger update followed by the collector update.
 -- The permission trigger itself below is the exact captured production body.
 CREATE FUNCTION public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
 DECLARE scenario text:=$6->>'scenario'; BEGIN
   INSERT INTO public.production_stage_readings VALUES($3,CASE WHEN scenario='foreign' THEN '${other}'::uuid ELSE auth.uid() END,'approved','replacement_approval','packaging',CASE WHEN scenario='stale' THEN now()-interval '1 day' ELSE clock_timestamp() END);
   UPDATE public.production_pieces SET status=CASE WHEN scenario='incomplete' THEN 'in_progress' ELSE 'completed' END,completed_steps=ARRAY['packaging'] WHERE id=$3;
   UPDATE public.replacement_orders SET status='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE replacement_piece_id=$3;
   UPDATE public.replacement_orders SET status=CASE WHEN scenario='regress' THEN 'in_production' ELSE 'completed' END,notes=CASE WHEN scenario='tamper' THEN 'Changed approval data' ELSE notes END,updated_at=clock_timestamp() WHERE replacement_piece_id=$3;
   RETURN '{"success":true}'::jsonb;
 END $$;
 GRANT USAGE ON SCHEMA public,auth,sector_workspace TO authenticated,anon;
 GRANT UPDATE,SELECT ON public.replacement_orders TO authenticated;
 GRANT SELECT ON sector_workspace.production_pieces,sector_workspace.production_stage_readings TO authenticated;
 GRANT EXECUTE ON FUNCTION public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb) TO authenticated;
 INSERT INTO public.production_pieces VALUES('${other}','${actor}',true,'in_progress','{}');
 INSERT INTO public.replacement_orders VALUES('${actor}','in_production','${other}','${actor}',null,null,'Original');`);
 await db.exec(await readFile(new URL('./replacement-station-guard-baseline.sql',import.meta.url),'utf8'));
 await db.exec(`REVOKE ALL ON FUNCTION public.enforce_replacement_approval_permission() FROM PUBLIC,anon,authenticated;
 CREATE TRIGGER permission BEFORE UPDATE OF status ON public.replacement_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_replacement_approval_permission();`);
 const metadata=()=>scalar("SELECT jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl::text,'definer',prosecdef,'config',proconfig) FROM pg_proc WHERE oid='public.enforce_replacement_approval_permission()'::regprocedure");
 const before=await metadata();
 const scope=async(uid=actor)=>{await db.exec(`RESET ROLE; SELECT set_config('fixture.uid','${uid}',false),set_config('fixture.role','authenticated',false),set_config('fixture.manager','false',false); SET ROLE authenticated;`);};
 const collect=scenario=>db.query(`SELECT public.collect_replacement_stage_v2('synthetic','12345678','${other}','device',now(),'${JSON.stringify({scenario})}'::jsonb)`);
 await scope();
 await assert.rejects(()=>collect('complete'),/REPLACEMENT_APPROVAL_PERMISSION_REQUIRED/);checks++;
 await db.exec('RESET ROLE'); eq(await scalar('SELECT status FROM public.replacement_orders'),'in_production');eq(await scalar('SELECT count(*)::int FROM public.production_stage_readings'),0);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261013033100_replacement_station_completion_idempotent_guard.sql',import.meta.url),'utf8'));
 eq(await metadata(),before);
 const reset=async()=>{await db.exec(`RESET ROLE; SELECT set_config('fixture.manager','true',false); UPDATE public.replacement_orders SET status='in_production',notes='Original',completed_at=null; UPDATE public.production_pieces SET status='in_progress',completed_steps='{}'; DELETE FROM public.production_stage_readings;`);await scope();};
 await scope(); eq((await collect('complete')).rows[0].collect_replacement_stage_v2.success,true);
 await db.exec('RESET ROLE');eq(await scalar('SELECT status FROM public.replacement_orders'),'completed');eq(await scalar('SELECT count(*)::int FROM public.production_stage_readings'),1);
 for(const scenario of ['foreign','stale','incomplete','tamper','regress']){await reset();await assert.rejects(()=>collect(scenario),/REPLACEMENT_APPROVAL_PERMISSION_REQUIRED/);checks++;await db.exec('RESET ROLE');eq(await scalar('SELECT status FROM public.replacement_orders'),'in_production');}
 await reset();await assert.rejects(()=>db.exec("UPDATE public.replacement_orders SET status='completed'"),/REPLACEMENT_APPROVAL_PERMISSION_REQUIRED/);checks++;
 await db.exec('RESET ROLE');await db.exec("SELECT set_config('fixture.manager','true',false);UPDATE public.replacement_orders SET status='requested'");await scope();await assert.rejects(()=>collect('complete'),/REPLACEMENT_APPROVAL_PERMISSION_REQUIRED/);checks++;
 await reset();await scope('');await assert.rejects(()=>collect('complete'),/REPLACEMENT_APPROVAL_PERMISSION_REQUIRED/);checks++;
 await db.exec('RESET ROLE');const after=await metadata();await db.exec(await readFile(new URL('../../supabase/migrations/20261013033100_replacement_station_completion_idempotent_guard.sql',import.meta.url),'utf8'));eq(await metadata(),after);
 console.log(JSON.stringify({passed:true,checks,rollback_reproduced:true,authorization_preserved:true}));
} finally {await db.close();}
