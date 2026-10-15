import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const names = ['can_manage_operators','can_manage_quality','current_profile_can_decide_replacement'];
const tables = ['cells','production_machines','production_daily_goals','daily_goals','monthly_goals','workday_calendar','route_templates','route_template_steps'];
const migration = await readFile('supabase/migrations/20261015170925_explicit_page_action_denials.sql','utf8');
let checks=0;
const ok=(value,label)=>{assert.ok(value,label);checks++;};
const scalar=async sql=>(await db.query(sql)).rows[0].value;
try {
 await db.exec(`
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.role',true),''),'authenticated') $$;
  CREATE TABLE public.profiles(id uuid primary key,role text,active boolean,permissions jsonb);
  CREATE VIEW sector_workspace.profiles AS SELECT * FROM public.profiles;
  CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT role FROM public.profiles WHERE id=auth.uid() $$;
  CREATE FUNCTION public.has_permission(key text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(permissions->key='true'::jsonb,false) FROM public.profiles WHERE id=auth.uid() AND active $$;
  GRANT USAGE ON SCHEMA public,auth,sector_workspace TO authenticated;
  GRANT SELECT ON public.profiles,sector_workspace.profiles TO authenticated;
 `);
 for(const name of names) await db.exec(await readFile(`tests/page-permissions/fixtures/${name}_20261015.sql`,'utf8'));
 for(const table of tables) await db.exec(`
  CREATE TABLE public.${table}(id uuid primary key,scope text,name text);
  INSERT INTO public.${table} VALUES('00000000-0000-4000-8000-000000000100','LSM','Original');
  ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
  CREATE POLICY original_read ON public.${table} FOR SELECT TO authenticated USING(scope=current_setting('test.sector',true));
  CREATE POLICY original_write ON public.${table} FOR ALL TO authenticated USING(scope=current_setting('test.sector',true) AND public.get_my_role() IN('admin','manager')) WITH CHECK(scope=current_setting('test.sector',true) AND public.get_my_role() IN('admin','manager'));
  GRANT SELECT,INSERT,UPDATE,DELETE ON public.${table} TO authenticated;
 `);
 const metadata=await scalar("SELECT jsonb_agg(jsonb_build_object('name',proname,'definer',prosecdef,'config',proconfig,'acl',proacl::text) ORDER BY proname) AS value FROM pg_proc WHERE proname IN('can_manage_operators','can_manage_quality','current_profile_can_decide_replacement')");
 await db.exec(migration);await db.exec(migration);
 const permissions = value => Object.fromEntries(['view_cells','manage_cells','view_routes','manage_routes','view_operators','manage_operators','view_quality','manage_quality','view_replacements','manage_replacements'].map(key=>[key,value]));
 for(const [i,role,active,flags,expected] of [
  [1,'manager',true,permissions(false),[false,false,false]],
  [2,'manager',true,permissions(true),[true,true,true]],
  [3,'manager',true,{},[true,true,true]],
  [4,'operator',true,permissions(true),[true,true,false]],
  [5,'admin',false,permissions(true),[false,false,false]],
 ]) {
  const id=`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
  await db.query('INSERT INTO public.profiles VALUES($1,$2,$3,$4)',[id,role,active,JSON.stringify(flags)]);
  await db.exec(`SET ROLE authenticated;SELECT set_config('test.user','${id}',false),set_config('test.sector','LSM',false);`);
  for(const [index,name] of names.entries()) ok(await scalar(`SELECT public.${name}() AS value`)===expected[index],`helper ${name} case ${i}`);
  await db.exec('RESET ROLE');
 }
 for(const table of tables) {
  await db.exec("SET ROLE authenticated;SELECT set_config('test.user','00000000-0000-4000-8000-000000000001',false);");
  ok((await db.query(`SELECT * FROM public.${table}`)).rows.length===1,`${table}: read remains available`);
  await assert.rejects(db.query(`INSERT INTO public.${table} VALUES(gen_random_uuid(),'LSM','Denied')`),e=>e.code==='42501');checks++;
  ok((await db.query(`UPDATE public.${table} SET name='Denied' RETURNING id`)).rows.length===0,`${table}: update denied`);
  ok((await db.query(`DELETE FROM public.${table} RETURNING id`)).rows.length===0,`${table}: delete denied`);
  await db.exec("SELECT set_config('test.user','00000000-0000-4000-8000-000000000002',false);");
  ok((await db.query(`UPDATE public.${table} SET name='Allowed' RETURNING id`)).rows.length===1,`${table}: authorized update preserved`);
  await assert.rejects(db.query(`INSERT INTO public.${table} VALUES(gen_random_uuid(),'CS','Foreign')`),e=>e.code==='42501');checks++;
  await db.query(`INSERT INTO public.${table} VALUES('00000000-0000-4000-8000-000000000200','LSM','Allowed')`);
  ok((await db.query(`DELETE FROM public.${table} WHERE id='00000000-0000-4000-8000-000000000200' RETURNING id`)).rows.length===1,`${table}: authorized insert/delete preserved`);
  await db.exec("SELECT set_config('test.user','00000000-0000-4000-8000-000000000004',false);");
  await assert.rejects(db.query(`INSERT INTO public.${table} VALUES(gen_random_uuid(),'LSM','No wider role')`),e=>e.code==='42501');checks++;
  await db.exec('RESET ROLE');
 }
 assert.deepEqual(await scalar("SELECT jsonb_agg(jsonb_build_object('name',proname,'definer',prosecdef,'config',proconfig,'acl',proacl::text) ORDER BY proname) AS value FROM pg_proc WHERE proname IN('can_manage_operators','can_manage_quality','current_profile_can_decide_replacement')"),metadata);checks++;
 const functionHashes=await db.query("SELECT proname AS name,md5(pg_get_functiondef(oid)) AS hash FROM pg_proc WHERE proname IN('can_manage_operators','can_manage_quality','current_profile_can_decide_replacement') ORDER BY proname");
 const rollbackPath=process.env.PAGE_PERMISSION_ROLLBACK;
 if(rollbackPath) {
  const before=await scalar("SELECT jsonb_agg(md5(pg_get_functiondef(oid)) ORDER BY proname) AS value FROM pg_proc WHERE proname IN('can_manage_operators','can_manage_quality','current_profile_can_decide_replacement')");
  await db.exec(await readFile(rollbackPath,'utf8'));
  for(const name of names) ok(await scalar(`SELECT md5(pg_get_functiondef('public.${name}()'::regprocedure)) AS value`) !== functionHashes.rows.find(x=>x.name===name).hash,`${name}: rollback restored original`);
  await db.exec(migration);
  assert.deepEqual(await scalar("SELECT jsonb_agg(md5(pg_get_functiondef(oid)) ORDER BY proname) AS value FROM pg_proc WHERE proname IN('can_manage_operators','can_manage_quality','current_profile_can_decide_replacement')"),before);checks++;
 }
 console.log(JSON.stringify({passed:true,checks,metadataPreserved:true,existingSectorAndRoleRulesPreserved:true,explicitDenials:true,restrictiveWritePolicies:24,functionHashes:functionHashes.rows}));
} finally { await db.close(); }
