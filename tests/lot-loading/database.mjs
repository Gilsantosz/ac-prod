import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const db = new PGlite();
const migration = await readFile('supabase/migrations/20261016022741_readable_lot_scope_index_binding.sql','utf8');
const rollback = await readFile('supabase/rollbacks/20261016022741_readable_lot_scope_index_binding.sql','utf8');
const baseline = await readFile('tests/lot-loading/fixtures/readable-lots-production.sql','utf8');
const signature = 'public.current_profile_readable_lot_ids()';
const oldHash = '689cc27ef530c43a6e8554e9e81a4183';
const newHash = 'c3ccb7a03b2c37fcc7976a3212c7f944';
let checks=0;
const same=(actual,expected,label)=>{assert.deepEqual(actual,expected,label);checks++;};
const value=async sql=>(await db.query(sql)).rows[0].value;
const apply=async sql=>{await db.exec('BEGIN');try{await db.exec(sql);await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}};
const ids=async()=> (await db.query('SELECT id::text FROM public.current_profile_readable_lot_ids() id ORDER BY id')).rows.map(x=>x.id);
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const cases=[
  {label:'anonymous',actor:'',sector:'LSM',cells:'Corte',global:false,expected:[]},
  {label:'one cell LSM',actor:id(90),sector:'LSM',cells:'Corte',global:false,expected:[1,2,3,4,5,6]},
  {label:'foreign sector CS',actor:id(90),sector:'CS',cells:'Corte',global:false,expected:[20]},
  {label:'empty scope',actor:id(90),sector:'LSM',cells:'',global:false,expected:[]},
  {label:'literal whitespace',actor:id(90),sector:'LSM',cells:' Corte',global:false,expected:[9]},
  {label:'case remains exact',actor:id(90),sector:'LSM',cells:'corte',global:false,expected:[]},
  {label:'punctuation',actor:id(90),sector:'LSM',cells:'Expedição !',global:false,expected:[10]},
  {label:'multiple and duplicate cells',actor:id(90),sector:'LSM',cells:'Corte|Furação|Corte',global:false,expected:[1,2,3,4,5,6,8]},
  {label:'admin retains scoped global read',actor:id(91),sector:'LSM',cells:'',global:true,expected:[1,2,3,4,5,6,7,8,9,10,11]},
  {label:'global still excludes other sector',actor:id(91),sector:'CS',cells:'',global:true,expected:[20]},
];
const setCase=async c=>{await db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector',$2,false),set_config('test.cells',$3,false),set_config('test.global',$4,false)",[c.actor,c.sector,c.cells,String(c.global)]);};
try {
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
 CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('test.global',true),'false')='true'$$;
 CREATE FUNCTION private.current_profile_authorized_cells() RETURNS SETOF text LANGUAGE sql STABLE AS $$SELECT unnest(string_to_array(nullif(current_setting('test.cells',true),''),'|'))$$;
 CREATE TABLE public.test_lots(id uuid PRIMARY KEY,current_cell text,production_order_id uuid,order_id uuid,sector text);
 CREATE TABLE public.test_items(lot_id uuid,current_cell text,sector text);
 CREATE TABLE public.test_routes(lot_id uuid,cell_name text,sector text);
 CREATE TABLE public.test_readings(lot_id uuid,cell_name text,sector text);
 CREATE TABLE public.test_events(lot_id uuid,cell_name text,sector text);
 CREATE TABLE public.test_entries(production_order_id uuid,cell text,sector text);
 CREATE VIEW sector_workspace.production_lots WITH(security_barrier=true) AS SELECT * FROM public.test_lots WHERE sector=current_setting('test.sector',true);
 CREATE VIEW sector_workspace.production_lot_items WITH(security_barrier=true) AS SELECT * FROM public.test_items WHERE sector=current_setting('test.sector',true);
 CREATE VIEW sector_workspace.production_routes WITH(security_barrier=true) AS SELECT * FROM public.test_routes WHERE sector=current_setting('test.sector',true);
 CREATE VIEW sector_workspace.production_stage_readings WITH(security_barrier=true) AS SELECT * FROM public.test_readings WHERE sector=current_setting('test.sector',true);
 CREATE VIEW sector_workspace.production_collection_events WITH(security_barrier=true) AS SELECT * FROM public.test_events WHERE sector=current_setting('test.sector',true);
 CREATE VIEW sector_workspace.production_entries WITH(security_barrier=true) AS SELECT * FROM public.test_entries WHERE sector=current_setting('test.sector',true);
 `);
 await db.exec(baseline);
 await db.exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;GRANT EXECUTE ON FUNCTION ${signature} TO service_role,anon,authenticated;`);
 // Preserve the real ACL order, which is part of this migration's source guard.
 await db.exec(`REVOKE EXECUTE ON FUNCTION ${signature} FROM service_role,anon,authenticated;GRANT EXECUTE ON FUNCTION ${signature} TO service_role;GRANT EXECUTE ON FUNCTION ${signature} TO anon;GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`);
 same(await value(`SELECT md5(pg_get_functiondef('${signature}'::regprocedure)) AS value`),oldHash,'exact live baseline');
 for(const n of [1,2,3,4,5,6,7,8,9,10,11,20]) await db.query('INSERT INTO public.test_lots VALUES($1,$2,$3,$4,$5)',[id(n),n===1||n===20?'Corte':null,n===6?id(66):null,n===11?id(77):null,n===20?'CS':'LSM']);
 for(const [n,cell,sector] of [[2,'Corte','LSM'],[8,'Furação','LSM'],[9,' Corte','LSM'],[10,'Expedição !','LSM'],[20,'Corte','CS'],[999,'Corte','LSM'],[null,'Corte','LSM']]) await db.query('INSERT INTO public.test_items VALUES($1,$2,$3)',[n===null?null:id(n),cell,sector]);
 await db.exec(`INSERT INTO public.test_routes VALUES('${id(3)}','Corte','LSM');INSERT INTO public.test_readings VALUES('${id(4)}','Corte','LSM');INSERT INTO public.test_events VALUES('${id(5)}','Corte','LSM');INSERT INTO public.test_entries VALUES('${id(66)}','Corte','LSM'),('${id(77)}','Furação','CS');
 INSERT INTO public.test_items VALUES('${id(2)}','Corte','LSM'),('${id(7)}',NULL,'LSM');`);
 for(const table of ['collection_piece_status_scope_contract_v1','collection_piece_details_contract_v1']){
  await db.exec(`CREATE TABLE private.${table}(singleton boolean PRIMARY KEY,contract jsonb,envelope jsonb);ALTER TABLE private.${table} ENABLE ROW LEVEL SECURITY;REVOKE ALL ON private.${table} FROM PUBLIC,anon,authenticated,service_role;`);
  await db.query(`INSERT INTO private.${table} VALUES(true,$1,$2)`,[JSON.stringify(table==='collection_piece_status_scope_contract_v1'?{untouched:'sector/rules',functions:[{signature:'unrelated()',body_md5:'preserved'},{signature,body_md5:oldHash,other:'unchanged'}]}:[{signature:'private.collection_piece_status_contract_valid_v1()',body_md5:'unchanged-validator'},{signature:'private.get_collection_piece_statuses_point_v1(uuid[])',body_md5:'unchanged-point-read'}]),JSON.stringify({untouched:'wrapper and metadata'})]);
 }
 await db.exec(`CREATE FUNCTION private.collection_piece_status_contract_valid_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT contract->>'untouched'='sector/rules' AND envelope='{"untouched":"wrapper and metadata"}'::jsonb AND (SELECT value->>'body_md5' FROM jsonb_array_elements(contract->'functions') WHERE value->>'signature'='${signature}')=md5(pg_get_functiondef('${signature}'::regprocedure)) FROM private.collection_piece_status_scope_contract_v1 WHERE singleton$$;
 CREATE FUNCTION private.collection_piece_details_contract_valid_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT contract='[{"signature":"private.collection_piece_status_contract_valid_v1()","body_md5":"unchanged-validator"},{"signature":"private.get_collection_piece_statuses_point_v1(uuid[])","body_md5":"unchanged-point-read"}]'::jsonb AND envelope='{"untouched":"wrapper and metadata"}'::jsonb FROM private.collection_piece_details_contract_v1 WHERE singleton$$;`);
 const metadata=await value(`SELECT jsonb_build_object('owner',proowner,'acl',proacl::text,'definer',prosecdef,'config',proconfig,'volatility',provolatile) AS value FROM pg_proc WHERE oid='${signature}'::regprocedure`);
 const contracts=await value("SELECT jsonb_build_object('status',(SELECT to_jsonb(t) FROM private.collection_piece_status_scope_contract_v1 t),'details',(SELECT to_jsonb(t) FROM private.collection_piece_details_contract_v1 t)) AS value");
 const original=[];
 for(const c of cases){await setCase(c);const result=await ids();same(result,c.expected.map(id),`${c.label}: original authority`);original.push(result);}
 await apply(migration);await apply(migration);
 same(await value(`SELECT md5(pg_get_functiondef('${signature}'::regprocedure)) AS value`),newHash,'new source exact');
 for(const [i,c] of cases.entries()){await setCase(c);same(await ids(),original[i],`${c.label}: exact equivalence`);}
 same(await value(`SELECT jsonb_build_object('owner',proowner,'acl',proacl::text,'definer',prosecdef,'config',proconfig,'volatility',provolatile) AS value FROM pg_proc WHERE oid='${signature}'::regprocedure`),metadata,'all function metadata preserved');
 same(await value('SELECT private.collection_piece_status_contract_valid_v1() AND private.collection_piece_details_contract_valid_v1() AS value'),true,'both point-read paths stay validated');
 await db.exec("UPDATE private.collection_piece_details_contract_v1 SET envelope='{}'");
 await assert.rejects(apply(migration),/CONTRACT_CHANGED/);checks++;
 await db.query('UPDATE private.collection_piece_details_contract_v1 SET envelope=$1',[JSON.stringify({untouched:'wrapper and metadata'})]);
 await apply(rollback);await apply(rollback);
 same(await value(`SELECT pg_get_functiondef('${signature}'::regprocedure) AS value`),baseline,'rollback restores exact source');
 same(await value("SELECT jsonb_build_object('status',(SELECT to_jsonb(t) FROM private.collection_piece_status_scope_contract_v1 t),'details',(SELECT to_jsonb(t) FROM private.collection_piece_details_contract_v1 t)) AS value"),contracts,'rollback restores full contract and envelope snapshots');
 await db.exec(baseline.replace('-- Bind the real scope','-- Concurrent source change\n  -- Bind the real scope'));
 await assert.rejects(apply(migration),/CONTRACT_CHANGED|SOURCE_CHANGED/);checks++;
 await db.exec(baseline);await apply(migration);
 same(await value('SELECT private.collection_piece_status_contract_valid_v1() AND private.collection_piece_details_contract_valid_v1() AS value'),true,'reapply and contracts');
 console.log(JSON.stringify({passed:true,checks,exactProductionBaseline:true,authorityEquivalent:true,metadataPreserved:true,pointReadContractsPreserved:true,exactRollback:true,newHash}));
} finally {await db.close();}
