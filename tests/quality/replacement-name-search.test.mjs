import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
let checks = 0;
const same = (a,b) => { assert.deepEqual(a,b); checks++; };
const scalar = async (sql,args=[]) => Object.values((await db.query(sql,args)).rows[0])[0];
const root = new URL('../../', import.meta.url);
const read = name => readFile(new URL(name,root),'utf8');
try {
 await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
 CREATE TABLE public.production_pieces(id int PRIMARY KEY,sector text,piece_name text,traceability_code text,piece_uid text,piece_code text);
 CREATE TABLE public.replacement_orders(id int PRIMARY KEY,sector text,original_piece_id int,replacement_piece_id int,
  replacement_code text,reason text,lot_code text,general_lot_code text,order_number text,customer_name text,replacement_barcode text,status text,priority text);
 ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
 ALTER TABLE public.replacement_orders ENABLE ROW LEVEL SECURITY;
 CREATE POLICY piece_read ON public.production_pieces FOR SELECT TO authenticated USING(sector=current_setting('test.sector',true) AND current_setting('test.allowed',true)='true');
 CREATE POLICY order_read ON public.replacement_orders FOR SELECT TO authenticated USING(sector=current_setting('test.sector',true) AND current_setting('test.allowed',true)='true');
 GRANT SELECT ON public.production_pieces,public.replacement_orders TO authenticated;
 INSERT INTO public.production_pieces VALUES(1,'LSM','RÉGUA DE ACABAMENTO', 'TRACE-7','UID-7','REG.0007'),
  (2,'CS','RÉGUA DE OUTRO SETOR','OTHER','OTHER','OTHER'),(3,'LSM','PORTA ORIGINAL','DOOR','DOOR','DOOR'),
  (4,'LSM','REGUA SUBSTITUTA','SUB','SUB','SUB'),(5,'CS','REGUA OCULTA','HIDDEN','HIDDEN','HIDDEN');
 INSERT INTO public.replacement_orders(id,sector,original_piece_id,replacement_piece_id,replacement_code,general_lot_code,order_number,status,priority)
 VALUES(1,'LSM',1,null,'REP-1','15926','146390','requested','normal'),(2,'CS',2,null,'REP-2','15926','146390','requested','normal'),
 (3,'LSM',3,4,'REP-3','15926','146390','released','high'),(4,'LSM',5,null,'REP-4','15926','146390','released','normal');
 INSERT INTO public.replacement_orders(id,sector,original_piece_id,replacement_code,status,priority)
 SELECT n,'LSM',1,'REP-'||n,'requested','normal' FROM generate_series(10,90) n;
 SELECT set_config('test.sector','LSM',false),set_config('test.allowed','true',false);`);
 await db.exec(await read('supabase/migrations/20261019032725_replacement_name_search.sql'));
 same(await scalar("select prosecdef from pg_proc where oid='public.search_replacement_orders_by_name_v1(text,boolean)'::regprocedure"),false);
 same(await scalar("select has_function_privilege('anon','public.search_replacement_orders_by_name_v1(text,boolean)','EXECUTE')"),false);
 same(await scalar("select has_function_privilege('service_role','public.search_replacement_orders_by_name_v1(text,boolean)','EXECUTE')"),false);
 await db.exec('SET ROLE authenticated');
 for (const name of ['regua','RÉGUA',' régua de ']) {
  const count = await scalar('select count(*)::int from public.search_replacement_orders_by_name_v1($1,false)',[name]);
  same(count,name.includes(' de ')?82:83);
 }
 same(await scalar("select array_agg(id) from (select id from public.search_replacement_orders_by_name_v1('regua',false) order by id limit 2 offset 1) p"),[3,10]);
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('regua',false) where status='released' and priority='high'"),1);
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('146390',false)"),0);
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('146390',true)"),3);
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('TRACE-7',true)"),82);
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('TRACE-',true)"),0);
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('reg.0007',true)"),82);
 for (const name of ['%','_','regua),status.eq.released', '', ' '.repeat(4),'x'.repeat(81)])
  same(await scalar('select count(*)::int from public.search_replacement_orders_by_name_v1($1,true)',[name]),0);
 await db.query("select set_config('test.sector','CS',false)");
 same(await scalar("select array_agg(id) from public.search_replacement_orders_by_name_v1('regua',false)"),[2]);
 await db.query("select set_config('test.allowed','false',false)");
 same(await scalar("select count(*)::int from public.search_replacement_orders_by_name_v1('regua',true)"),0);
 await assert.rejects(db.exec("DELETE FROM public.replacement_orders"),/permission denied/);checks++;
 await db.exec('RESET ROLE');
 same(await scalar('select count(*)::int from public.replacement_orders'),85);
 await db.exec(await read('supabase/rollbacks/20261019032725_replacement_name_search.sql'));
 same(await scalar("select to_regprocedure('public.search_replacement_orders_by_name_v1(text,boolean)')"),null);
 same(await scalar('select count(*)::int from public.replacement_orders'),85);
 console.log(JSON.stringify({passed:true,checks,isolatedPostgreSQL:true,invokerRls:true,productionWrites:0}));
} finally { await db.close(); }
