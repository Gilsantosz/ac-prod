import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();let checks=0;
const value=async sql=>Object.values((await db.query(sql)).rows[0])[0];
const check=async(name,fn)=>{await fn();checks++;console.log(`PASS ${name}`);};
try {
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE SCHEMA auth;GRANT USAGE ON SCHEMA auth TO anon,authenticated;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb);
 ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
 CREATE POLICY self_read ON public.profiles FOR SELECT TO authenticated USING (id=auth.uid());
 GRANT SELECT ON public.profiles TO authenticated;
 CREATE TABLE public.promob_import_batches(id int,sector text);
 ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
 GRANT SELECT ON public.promob_import_batches TO authenticated;
 CREATE POLICY legacy_read ON public.promob_import_batches FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND permissions->'view_traceability'='true'));
 CREATE POLICY workspace_selected_read ON public.promob_import_batches AS RESTRICTIVE FOR SELECT TO authenticated USING(sector=current_setting('test.sector',true));
 INSERT INTO public.promob_import_batches VALUES(1,'A'),(2,'B');
 INSERT INTO public.profiles VALUES
 ('00000000-0000-4000-8000-000000000001','operator',true,'{"view_traceability":true}'),
 ('00000000-0000-4000-8000-000000000002','viewer',true,'{"view_traceability":false}'),
 ('00000000-0000-4000-8000-000000000003','manager',true,'{"view_traceability":true,"view_order_consultation":false}'),
 ('00000000-0000-4000-8000-000000000004','admin',true,'{}'),
 ('00000000-0000-4000-8000-000000000005','operator',false,'{"view_traceability":true}'),
 ('00000000-0000-4000-8000-000000000006','operator',true,'{"view_traceability":false,"view_order_consultation":true}');`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261015155356_order_consultation_page_access.sql',import.meta.url),'utf8'));
 const scope=async n=>{await db.exec('RESET ROLE');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('test.sector','A',false)",[n?`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`:'']);await db.exec('SET ROLE authenticated');};
 for(const [n,expected] of [[1,true],[2,false],[3,false],[4,true],[5,false],[6,true],[null,false]]) await check(`server permission ${n}: ${expected}`,async()=>{await scope(n);assert.equal(await value('SELECT public.can_view_order_consultation()'),expected);});
 await check('consultation-only permission remains bounded by restrictive sector RLS',async()=>{await scope(6);assert.deepEqual((await db.query('SELECT id FROM public.promob_import_batches')).rows,[{id:1}]);});
 await check('legacy negative and explicit choices survive backfill',async()=>{await db.exec('RESET ROLE');const r=(await db.query('SELECT permissions FROM public.profiles ORDER BY id')).rows;assert.equal(r[1].permissions.view_order_consultation,false);assert.equal(r[2].permissions.view_order_consultation,false);assert.equal(r[5].permissions.view_order_consultation,true);});
 await check('function uses invoker privileges with fixed search path',async()=>{const r=(await db.query("SELECT prosecdef,proconfig FROM pg_proc WHERE oid='public.can_view_order_consultation()'::regprocedure")).rows[0];assert.equal(r.prosecdef,false);assert.deepEqual(r.proconfig,['search_path=pg_catalog']);});
 await check('anonymous execution denied',async()=>{await db.exec('SET ROLE anon');await assert.rejects(db.query('SELECT public.can_view_order_consultation()'),/permission denied/);});
 console.log(`${checks} database checks passed`);
}finally{await db.close();}
