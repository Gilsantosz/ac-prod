import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const root=new URL('../../',import.meta.url);
const read=name=>readFile(new URL(name,root),'utf8');
const signature='public.current_profile_readable_lot_ids()';
const oldHash='cbeccbbf968b7e613273d0025243004b';
const newHash='302558b0dc8d922ed9c382d4ab87f389';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks=0;
const check=async(label,fn)=>{await fn();checks++;console.log(`PASS ${label}`);};
const value=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
const readable=()=>value(`SELECT EXISTS(SELECT 1 FROM ${signature} item WHERE item=$1)`,[id(1)]);
const snapshot=()=>value(`SELECT jsonb_build_object('pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id)FROM public.production_pieces p),
 'imports',(SELECT jsonb_agg(to_jsonb(i))FROM private.external_packaging_imports i),'decisions',(SELECT jsonb_agg(to_jsonb(d))FROM private.external_packaging_decisions d),
 'evidence',(SELECT jsonb_agg(to_jsonb(e) ORDER BY step_code)FROM private.external_packaging_evidence e),'profiles',(SELECT jsonb_agg(to_jsonb(p))FROM public.profiles p))`);
const metadata=()=>value(`SELECT jsonb_build_object('hash',md5(pg_get_functiondef(oid)),'acl',proacl,'owner',proowner,'config',proconfig,'definer',prosecdef,'volatility',provolatile)
 FROM pg_proc WHERE oid='${signature}'::regprocedure`);
const reset=async()=>{
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector',$2,false),set_config('test.cells','Corte',false),set_config('test.global','false',false)",[id(90),id(1000)]);
 await db.exec(`TRUNCATE public.production_pieces,private.external_packaging_imports,private.external_packaging_decisions,private.external_packaging_evidence,private.ws_ownership;
 UPDATE public.profiles SET active=true,permissions='{"view_order_consultation":true}';
 UPDATE public.test_lots SET pcp_import_batch_id='${id(10)}',current_cell=NULL WHERE id='${id(1)}';`);
 await db.query("INSERT INTO public.production_pieces(id,lot_id,pcp_import_batch_id,is_active,status,packaging_status,current_stage,route_steps,completed_steps) VALUES($1,$2,$3,true,'completed','packed','Concluída',ARRAY['cut','edge','packaging'],ARRAY['cut','edge','packaging'])",[id(100),id(1),id(10)]);
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,state,is_active,file_bytes)VALUES($1,$2,$3,'completed',true,decode('616263','hex'))",[id(500),id(10),id(1000)]);
 await db.query("INSERT INTO private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,route_prefix)VALUES($1,$2,$2,true,'complete','externally_completed',ARRAY['cut','edge','packaging'])",[id(500),id(100)]);
 await db.query("INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code)SELECT $1,$2,unnest(ARRAY['cut','edge','packaging'])",[id(500),id(100)]);
 await db.query("INSERT INTO private.ws_ownership VALUES('production_lots',$1,$3),('production_pieces',$2,$3)",[id(1),id(100),id(1000)]);
 await db.exec('SET ROLE authenticated');
};
try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;
 CREATE FUNCTION auth.uid()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,active boolean,permissions jsonb);
 INSERT INTO public.profiles VALUES('${id(90)}',true,'{"view_order_consultation":true}');
 CREATE FUNCTION public.can_view_order_consultation()RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce((SELECT active IS TRUE AND permissions->>'view_order_consultation'='true' FROM public.profiles WHERE id=auth.uid()),false)$$;
 CREATE FUNCTION public.current_profile_has_global_cell_access()RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.global',true)='true'$$;
 CREATE FUNCTION private.current_profile_authorized_cells()RETURNS SETOF text LANGUAGE sql STABLE AS $$SELECT unnest(string_to_array(nullif(current_setting('test.cells',true),''),'|')) WHERE EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid()AND active IS TRUE)$$;
 CREATE FUNCTION public.canonical_production_stage_name(name text)RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT CASE lower(btrim(name))WHEN 'corte'THEN 'cut' WHEN 'cut'THEN 'cut' WHEN 'borda'THEN 'edge' WHEN 'edge'THEN 'edge' WHEN 'embalagem'THEN 'packaging' WHEN 'packaging'THEN 'packaging' WHEN 'expedição'THEN 'shipping' WHEN 'shipping'THEN 'shipping' WHEN 'furação'THEN 'drill' ELSE NULL END$$;
 CREATE FUNCTION public.normalize_route_step_code(name text)RETURNS text LANGUAGE sql STABLE AS $$SELECT coalesce(public.canonical_production_stage_name(name),lower(btrim(name)))$$;
 CREATE TABLE public.test_lots(id uuid PRIMARY KEY,current_cell text,production_order_id uuid,order_id uuid,sector_id uuid,pcp_import_batch_id uuid);
 INSERT INTO public.test_lots VALUES('${id(1)}',NULL,NULL,NULL,'${id(1000)}','${id(10)}'),('${id(2)}','Corte',NULL,NULL,'${id(1000)}','${id(11)}'),('${id(20)}',NULL,NULL,NULL,'${id(2000)}','${id(20)}');
 CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,lot_id uuid,pcp_import_batch_id uuid,is_active boolean,status text,packaging_status text,current_stage text,route_steps text[],completed_steps text[]);
 CREATE TABLE public.test_items(lot_id uuid,current_cell text,sector_id uuid);CREATE TABLE public.test_routes(lot_id uuid,cell_name text,sector_id uuid);
 CREATE TABLE public.test_readings(lot_id uuid,cell_name text,sector_id uuid);CREATE TABLE public.test_events(lot_id uuid,cell_name text,sector_id uuid);
 CREATE TABLE public.test_entries(production_order_id uuid,cell text,sector_id uuid);
 CREATE VIEW sector_workspace.production_lots AS SELECT * FROM public.test_lots WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
 CREATE VIEW sector_workspace.production_lot_items AS SELECT * FROM public.test_items WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
 CREATE VIEW sector_workspace.production_routes AS SELECT * FROM public.test_routes WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
 CREATE VIEW sector_workspace.production_stage_readings AS SELECT * FROM public.test_readings WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
 CREATE VIEW sector_workspace.production_collection_events AS SELECT * FROM public.test_events WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
 CREATE VIEW sector_workspace.production_entries AS SELECT * FROM public.test_entries WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
 CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid);
 CREATE TABLE private.external_packaging_imports(id uuid,batch_id uuid,sector_id uuid,state text,is_active boolean,file_bytes bytea);
 CREATE TABLE private.external_packaging_decisions(import_id uuid,piece_id uuid,root_piece_id uuid,processed boolean,action text,result text,route_prefix text[]);
 CREATE TABLE private.external_packaging_evidence(import_id uuid,piece_id uuid,step_code text);
 GRANT USAGE ON SCHEMA public,auth,private,sector_workspace TO authenticated,anon,service_role;
 GRANT SELECT ON public.profiles TO authenticated,anon,service_role;
 REVOKE ALL ON ALL TABLES IN SCHEMA private FROM PUBLIC,anon,authenticated,service_role;
 `);
 const baseline=await read('tests/lot-loading/fixtures/readable-lots-official-baseline.sql');await db.exec(baseline);
 await db.exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;GRANT EXECUTE ON FUNCTION ${signature} TO service_role;GRANT EXECUTE ON FUNCTION ${signature} TO anon;GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`);
 await db.exec(`CREATE TABLE private.collection_piece_status_scope_contract_v1(singleton boolean PRIMARY KEY,contract jsonb,envelope jsonb);
 CREATE TABLE private.collection_piece_details_contract_v1(singleton boolean PRIMARY KEY,contract jsonb,envelope jsonb);
 INSERT INTO private.collection_piece_status_scope_contract_v1 VALUES(true,'{"unrelated":"preserved","functions":[{"signature":"other()","body_md5":"untouched"},{"signature":"${signature}","body_md5":"${oldHash}","acl":"sealed-acl"}]}','{"guard":"unchanged"}');
 INSERT INTO private.collection_piece_details_contract_v1 VALUES(true,'{"unrelated":"details"}','{"envelope":"unchanged"}');
 CREATE FUNCTION private.collection_piece_status_contract_valid_v1()RETURNS boolean LANGUAGE sql STABLE AS $$SELECT envelope='{"guard":"unchanged"}'::jsonb AND contract->>'unrelated'='preserved' AND(SELECT value->>'body_md5' FROM jsonb_array_elements(contract->'functions')WHERE value->>'signature'='${signature}')=md5(pg_get_functiondef('${signature}'::regprocedure))FROM private.collection_piece_status_scope_contract_v1 WHERE singleton$$;
 CREATE FUNCTION private.collection_piece_details_contract_valid_v1()RETURNS boolean LANGUAGE sql STABLE AS $$SELECT contract='{"unrelated":"details"}'::jsonb AND envelope='{"envelope":"unchanged"}'::jsonb FROM private.collection_piece_details_contract_v1 WHERE singleton$$;`);
 const before=await metadata();assert.equal(before.hash,oldHash);
 const contracts=await value("SELECT jsonb_build_object('status',(SELECT to_jsonb(c)FROM private.collection_piece_status_scope_contract_v1 c),'details',(SELECT to_jsonb(c)FROM private.collection_piece_details_contract_v1 c))");
 await reset();
 await check('real baseline loses an officially completed order while current-cell order remains readable',async()=>{
  assert.equal(await readable(),false);assert.equal(await value(`SELECT EXISTS(SELECT 1 FROM ${signature} item WHERE item=$1)`,[id(2)]),true);
 });
 await db.exec('RESET ROLE');const beforeRows=await snapshot();
 const name=(await readdir(new URL('supabase/migrations/',root))).filter(n=>n.endsWith('_official_completed_lot_read_scope.sql')).sort().at(-1);
 assert.ok(name);const migration=await read(`supabase/migrations/${name}`),rollback=await read(`supabase/rollbacks/${name}`);
 await db.exec(migration);await db.exec(migration);
 await check('exact source, ACL, owner, search path and collection contracts are preserved',async()=>{
  const after=await metadata();assert.equal(after.hash,newHash);assert.deepEqual({...after,hash:oldHash},before);
  assert.equal(await value('SELECT private.collection_piece_status_contract_valid_v1()AND private.collection_piece_details_contract_valid_v1()'),true);
  assert.deepEqual(await snapshot(),beforeRows);
 });
 await db.exec('SET ROLE authenticated');
 await check('completed official order retains its previously authorized route access',async()=>assert.equal(await readable(),true));
 const negative=[
  ['inactive profile',`UPDATE public.profiles SET active=false`],
  ['page not permitted',`UPDATE public.profiles SET permissions='{"view_order_consultation":false}'`],
  ['anonymous identity',"SELECT set_config('test.actor','',false)"],
  ['other selected sector',`SELECT set_config('test.sector','${id(2000)}',false)`],
  ['unrelated authorized cell',"SELECT set_config('test.cells','Furação',false)"],
  ['empty authorized cells',"SELECT set_config('test.cells','',false)"],
  ['preview is not evidence',"UPDATE private.external_packaging_imports SET state='preview'"],
  ['unprocessed decision',"UPDATE private.external_packaging_decisions SET processed=false"],
  ['missing action is never completion',"UPDATE private.external_packaging_decisions SET action='missing'"],
  ['missing import',"DELETE FROM private.external_packaging_imports"],
  ['missing prefix evidence',"DELETE FROM private.external_packaging_evidence WHERE step_code='edge'"],
  ['prefix not completed',"UPDATE public.production_pieces SET completed_steps=ARRAY['cut','packaging']"],
  ['piece not active',"UPDATE public.production_pieces SET is_active=false"],
  ['piece not completed',"UPDATE public.production_pieces SET status='blocked',current_stage='blocked'"],
  ['piece not packed',"UPDATE public.production_pieces SET packaging_status='pending'"],
  ['foreign piece ownership',`UPDATE private.ws_ownership SET sector_id='${id(2000)}'WHERE relation_name='production_pieces'`],
  ['foreign import sector',`UPDATE private.external_packaging_imports SET sector_id='${id(2000)}'`],
  ['different import batch',`UPDATE private.external_packaging_imports SET batch_id='${id(11)}'`],
  ['different parent batch',`UPDATE public.test_lots SET pcp_import_batch_id='${id(11)}'WHERE id='${id(1)}'`],
  ['noncanonical result',"UPDATE private.external_packaging_decisions SET result='already_completed'"],
  ['unrelated original route',"UPDATE public.production_pieces SET route_steps=ARRAY['cnc','packaging']"],
 ];
 for(const[label,sql]of negative){await reset();await db.exec('RESET ROLE');await db.exec(sql);await db.exec('SET ROLE authenticated');await check(label,async()=>assert.equal(await readable(),false));}
 await reset();await db.exec('RESET ROLE');
 await db.exec("UPDATE public.production_pieces SET route_steps=ARRAY['cut','edge','packaging','shipping'],completed_steps=ARRAY['cut','edge','packaging','shipping']; SELECT set_config('test.cells','Expedição',false)");
 await db.exec('SET ROLE authenticated');
 await check('future shipping in original route does not grant unaudited shipping-only access',async()=>assert.equal(await readable(),false));
 await db.exec('RESET ROLE');await db.exec("SELECT set_config('test.cells','Corte',false)");await db.exec('SET ROLE authenticated');
 await check('authorized audited prefix remains readable when an unaudited later stage exists',async()=>assert.equal(await readable(),true));
 await reset();await db.exec('RESET ROLE');await db.exec('UPDATE private.external_packaging_imports SET is_active=false');await db.exec('SET ROLE authenticated');
 await check('retained accepted historical import is still legitimate route evidence',async()=>assert.equal(await readable(),true));
 await check('caller cannot read private source file bytes or write evidence',async()=>{
  await assert.rejects(db.query('SELECT file_bytes FROM private.external_packaging_imports'),/permission denied/);
  await assert.rejects(db.query('DELETE FROM private.external_packaging_evidence'),/permission denied/);
 });
 await db.exec('RESET ROLE');
 await check('rollback restores exact source and the sealed contract idempotently without deleting records',async()=>{
  const rows=await snapshot();await db.exec(rollback);await db.exec(rollback);assert.deepEqual(await metadata(),before);assert.deepEqual(await snapshot(),rows);
  assert.deepEqual(await value("SELECT jsonb_build_object('status',(SELECT to_jsonb(c)FROM private.collection_piece_status_scope_contract_v1 c),'details',(SELECT to_jsonb(c)FROM private.collection_piece_details_contract_v1 c))"),contracts);
 });
 await check('migration rejects contract drift atomically',async()=>{
  await db.exec("UPDATE private.collection_piece_details_contract_v1 SET envelope='{}'");
  await assert.rejects(db.exec(migration),/OFFICIAL_COMPLETED_LOT_CONTRACT_CHANGED/);await db.exec('ROLLBACK');assert.equal((await metadata()).hash,oldHash);
 });
 console.log(JSON.stringify({passed:true,checks,oldHash,newHash,isolatedPostgreSQL:true,productionMutations:0}));
}finally{await db.close();}
