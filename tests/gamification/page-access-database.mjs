import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const baseline = await readFile('tests/gamification/fixtures/production-function-20261015.sql','utf8');
const migration = await readFile('supabase/migrations/20261015165707_gamification_explicit_page_access.sql','utf8');
const rollback = await readFile('supabase/rollbacks/20261015165707_gamification_explicit_page_access.sql','utf8');
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks++; };
const scalar = async sql => (await db.query(sql)).rows[0].value;
try {
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
    CREATE TABLE public.profiles(id uuid primary key, role text, active boolean, permissions jsonb);
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY self_profile ON public.profiles FOR SELECT TO authenticated USING(id=auth.uid());
    CREATE VIEW sector_workspace.profiles WITH(security_invoker=true) AS SELECT * FROM public.profiles;
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.production_entries(id uuid,cell text,shift text,date date,created_at timestamptz,operator_id uuid,operator_name_snapshot text,operator text,client_event_id text,approval_status text);
    CREATE TABLE public.collection_work_teams(id uuid,operator_session_id uuid,cell_name text,leader_operator_id uuid,member_ids uuid[],members jsonb,cell_id uuid,machine_name text,shift text,started_at timestamptz,expires_at timestamptz,ended_at timestamptz);
    CREATE TABLE public.production_collection_events(client_event_id text,operator_session_id uuid);
    CREATE TABLE public.manual_production_records(id uuid,production_entry_id uuid,metadata jsonb,created_at timestamptz);
    CREATE VIEW sector_workspace.production_entries AS SELECT * FROM public.production_entries;
    CREATE VIEW sector_workspace.collection_work_teams AS SELECT * FROM public.collection_work_teams;
    CREATE VIEW sector_workspace.production_collection_events AS SELECT * FROM public.production_collection_events;
    CREATE VIEW sector_workspace.manual_production_records AS SELECT * FROM public.manual_production_records;
    CREATE FUNCTION public.gamification_quantity_v1(public.production_entries) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"unit":"pieces","quantity":1}'::jsonb $$;
    GRANT USAGE ON SCHEMA public,auth,sector_workspace TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace TO authenticated;
  `);
  await db.exec(baseline);
  await db.exec('REVOKE ALL ON FUNCTION public.get_gamification_production_v1(date,date) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_gamification_production_v1(date,date) TO authenticated,service_role;');
  const originalHash = await scalar("SELECT md5(pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure)) AS value");
  ok(originalHash === 'f9a074a772b9b75b4a7ab49a5de7c4e1','exact production baseline reproduced');
  const metadata = await scalar("SELECT jsonb_build_object('definer',prosecdef,'config',proconfig,'acl',proacl::text) AS value FROM pg_proc WHERE oid='public.get_gamification_production_v1(date,date)'::regprocedure");
  await db.exec(migration); await db.exec(migration);
  for (const [index, role, active, permissions, allowed] of [
    [1,'operator',true,{view_dashboards:true,view_gamification:false},false],
    [2,'operator',true,{view_dashboards:false,view_gamification:true},true],
    [3,'viewer',true,{view_dashboards:true},true],
    [4,'viewer',true,{view_dashboards:false},false],
    [5,'manager',true,{view_gamification:false,view_dashboards:true},false],
    [6,'admin',true,{view_gamification:false},true],
    [7,'admin',false,{view_gamification:true},false],
    [8,'operator',true,{view_gamification:'false',view_dashboards:true},false],
  ]) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
    await db.query('INSERT INTO public.profiles VALUES($1,$2,$3,$4)',[id,role,active,JSON.stringify(permissions)]);
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.user','${id}',false);`);
    ok(await scalar('SELECT public.can_view_gamification() AS value') === allowed,`permission decision ${index}`);
    if (allowed) ok((await scalar("SELECT public.get_gamification_production_v1('2026-10-01','2026-11-01') AS value")).attribution_policy === 'equal_share_v1',`permitted RPC ${index}`);
    else { await assert.rejects(db.query("SELECT public.get_gamification_production_v1('2026-10-01','2026-11-01')"), e => e.code === '42501'); checks++; }
    await db.exec('RESET ROLE');
  }
  const afterMetadata = await scalar("SELECT jsonb_build_object('definer',prosecdef,'config',proconfig,'acl',proacl::text) AS value FROM pg_proc WHERE oid='public.get_gamification_production_v1(date,date)'::regprocedure");
  assert.deepEqual(afterMetadata,metadata); checks++;
  await db.exec("SET ROLE authenticated; SELECT set_config('test.user','',false);");
  ok(await scalar('SELECT public.can_view_gamification() AS value') === false,'no identity is denied');
  await db.exec('RESET ROLE; SET ROLE anon;');
  await assert.rejects(db.query('SELECT public.can_view_gamification()'), e => e.code === '42501'); checks++;
  await db.exec('RESET ROLE;'); await db.exec(rollback);
  ok(await scalar("SELECT md5(pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure)) AS value") === originalHash,'rollback restores exact complete function');
  await db.exec(migration);
  // A future query change must not be overwritten by an old migration.
  await db.exec(rollback);
  await db.exec(baseline.replace('DECLARE result jsonb;','DECLARE result jsonb; -- changed later'));
  await assert.rejects(db.exec(migration), /GAMIFICATION_FUNCTION_CHANGED/); checks++;
  console.log(JSON.stringify({passed:true,checks,exactBaseline:true,metadataPreserved:true,explicitDenials:true,exactRollback:true}));
} finally { await db.close(); }
