import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
let checks = 0;
const equal = (a,b,label) => { assert.deepEqual(a,b,label); checks++; };
const scalar = async (sql,args=[]) => Object.values((await db.query(sql,args)).rows[0])[0];
const fixture = async name => fs.readFile(`tests/pcp-machining/fixtures/${name}`,'utf8');
const migrationName = (await fs.readdir('supabase/migrations')).find(name => name.endsWith('_pcp_machining_columns_pq.sql'));
const migration = await fs.readFile(`supabase/migrations/${migrationName}`,'utf8');
try {
  await db.exec(await fixture('schema.sql'));
  await db.exec(`CREATE SCHEMA private; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
    CREATE FUNCTION public.normalize_route_step_code(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT lower($1)$$;
    ALTER TABLE production_pieces ADD COLUMN original_piece_id uuid, ADD COLUMN is_replacement boolean DEFAULT false,
      ADD COLUMN completed_steps text[] DEFAULT '{}', ADD COLUMN grain_direction text, ADD COLUMN edge_front text,
      ADD COLUMN edge_back text, ADD COLUMN edge_left text, ADD COLUMN edge_right text, ADD COLUMN customer_name text,
      ADD COLUMN order_number text, ADD COLUMN environment_name text, ADD COLUMN general_lot_code text;
    ALTER TABLE production_lots ADD COLUMN general_lot_code text;
    ALTER TABLE pcp_import_rows ADD COLUMN id uuid DEFAULT gen_random_uuid();
    CREATE TABLE pcp_mapping_profiles(profile_name text,columns_mapping jsonb);
    INSERT INTO pcp_mapping_profiles VALUES('pcp_promob_semicolon_v2','{"pieceCode":13,"moduleName":15}');
    CREATE TABLE pcp_piece_images(batch_id uuid,file_key text,sha256 text);
    CREATE TABLE replacement_orders(id uuid DEFAULT gen_random_uuid(),original_piece_id uuid,replacement_piece_id uuid,
      replacement_barcode text,replacement_code text,reason text,lot_code text,general_lot_code text,order_number text,customer_name text);
    CREATE VIEW sector_workspace.production_pieces WITH(security_barrier=true,security_invoker=true) AS
      SELECT * FROM public.production_pieces WHERE coalesce(current_setting('test.lot_scope',true),'')='' OR lot_id=nullif(current_setting('test.lot_scope',true),'')::uuid;
    CREATE VIEW public.ws_data_production_pieces WITH(security_invoker=true) AS SELECT * FROM sector_workspace.production_pieces;
    GRANT SELECT ON public.ws_data_production_pieces TO authenticated;
  `);
  for (const table of ['production_orders','production_lots','promob_import_batches','production_lot_items','pcp_import_rows']) {
    await db.exec(`CREATE VIEW sector_workspace.${table} AS SELECT * FROM public.${table}`);
  }
  await db.exec(await fixture('route-before.sql'));
  await db.exec(await fixture('commit-before.sql'));
  await db.exec(await fixture('external-specification-before.sql'));
  await db.exec(await fixture('replacement-search-before.sql'));
  const batch = await scalar("INSERT INTO promob_import_batches(general_lot_code) VALUES('TEST-PQ') RETURNING id");
  const lot = await scalar("INSERT INTO production_lots(lot_code) VALUES('ORDER-1') RETURNING id");
  const cases = [['0000123A','0000123B'],['ONLY-A',''],['','ONLY-B'],['',''],['0000123A','0000123B']];
  const ids = [];
  const cells = (i,a,b) => Object.assign(Array(33).fill(''),{0:'PCP',11:'Lateral 700X500X15MM',12:String(i),13:`ITEM-N-${i}`,14:String(i).padStart(8,'0'),15:a,16:b,24:String(i).padStart(8,'0'),25:'TEST-PQ',26:'CORTAR-BORDEAR-FURAR',28:'ORDER-1'});
  for (const [i,[a,b]] of cases.entries()) {
    const raw=cells(i+1,a,b), payload={raw_cells:raw,pieceCode:raw[13],machiningCode:raw[13]};
    await db.query("INSERT INTO pcp_import_rows(batch_id,row_number,raw_cells,normalized_payload,barcode_normalized,validation_status) VALUES($1,$2,$3,$4,$5,'valid')",[batch,i+1,JSON.stringify(raw),JSON.stringify(payload),raw[14]]);
    ids.push(await scalar("INSERT INTO production_pieces(piece_uid,traceability_code,piece_code,pcp_import_batch_id,lot_id,piece_name,status,route_steps,completed_steps) VALUES($1,$1,$2,$3,$4,'Lateral','active',ARRAY['cut','edge','drill'],ARRAY['cut']) RETURNING id",[raw[14],raw[13],batch,lot]));
  }
  const replacement=await scalar("INSERT INTO production_pieces(piece_uid,traceability_code,piece_code,original_piece_id,is_replacement,lot_id,pcp_import_batch_id) VALUES('00000001.REP.X','00000001.REP.X','00000001',$1,true,$2,$3) RETURNING id",[ids[0],lot,batch]);
  const before=await scalar("SELECT jsonb_agg(to_jsonb(p)-'updated_at' ORDER BY id) FROM production_pieces p");
  const metadataSql="SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure";
  const metadata=await scalar(metadataSql);
  const viewMetadata=await db.query("SELECT relname,reloptions,relacl FROM pg_class WHERE oid IN ('sector_workspace.production_pieces'::regclass,'public.ws_data_production_pieces'::regclass) ORDER BY relname");
  await db.exec('BEGIN;'+migration+'COMMIT;');
  equal(await scalar(metadataSql),metadata,'RPC ownership, grants and security configuration preserved');
  equal((await db.query("SELECT relname,reloptions,relacl FROM pg_class WHERE oid IN ('sector_workspace.production_pieces'::regclass,'public.ws_data_production_pieces'::regclass) ORDER BY relname")).rows,viewMetadata.rows,'view ACL and security options preserved');
  equal(await scalar("SELECT jsonb_agg(to_jsonb(p)-ARRAY['updated_at','machining_side_a','machining_side_b','machining_code','machining_source'] ORDER BY id) FROM production_pieces p"),before,'product, traceability, route, status and completions unchanged');
  for(const [i,[a,b]] of cases.entries()) {
    equal((await db.query('SELECT machining_side_a,machining_side_b,machining_code FROM production_pieces WHERE id=$1',[ids[i]])).rows[0],{machining_side_a:a||null,machining_side_b:b||null,machining_code:a||b||null},`case ${i+1}: P/Q stored exactly`);
  }
  equal(await scalar('SELECT machining_side_b FROM production_pieces WHERE id=$1',[replacement]),'0000123B','existing replacement inherits program B');
  equal(await scalar("SELECT count(*)::int FROM private.pcp_machining_repair_v1"),11,'five sources, five originals and one replacement audited');
  equal(await scalar("SELECT count(*)::int FROM pcp_import_rows WHERE normalized_payload->>'machiningCode'=raw_cells->>13"),0,'N no longer mistaken for a program');
  await db.exec('BEGIN;'+migration+'COMMIT;');
  equal(await scalar("SELECT count(*)::int FROM private.pcp_machining_repair_v1"),11,'migration can replay without overwriting original audit');
  await db.query("UPDATE production_pieces SET machining_code='WRONG-N',machining_side_a='WRONG-N' WHERE id=$1",[ids[0]]);
  equal(await scalar('SELECT machining_code FROM production_pieces WHERE id=$1',[ids[0]]),'0000123A','incorrect client program overridden by source');
  const changed=cells(1,'','0000999B');
  await db.query("UPDATE pcp_import_rows SET raw_cells=$1,normalized_payload=normalized_payload||'{\"machiningCode\":\"WRONG-N\"}' WHERE batch_id=$2 AND row_number=1",[JSON.stringify(changed),batch]);
  equal(await scalar('SELECT machining_code FROM production_pieces WHERE id=$1',[ids[0]]),'0000999B','B becomes primary when P is empty');
  equal(await scalar('SELECT machining_side_b FROM production_pieces WHERE id=$1',[replacement]),'0000999B','source correction propagates to replacement');
  const freshReplacement=await scalar("INSERT INTO production_pieces(piece_uid,traceability_code,piece_code,original_piece_id,is_replacement,lot_id,pcp_import_batch_id) VALUES('00000001.REP.Y','00000001.REP.Y','00000001',$1,true,$2,$3) RETURNING id",[ids[0],lot,batch]);
  equal(await scalar('SELECT machining_code FROM production_pieces WHERE id=$1',[freshReplacement]),'0000999B','future replacements inherit canonical programs');
  await db.query('INSERT INTO replacement_orders(original_piece_id,replacement_code) VALUES($1,$2)',[ids[0],'REP-TEST']);
  equal(await scalar("SELECT count(*)::int FROM search_replacement_orders_by_name_v1('0000999b',true)"),1,'broad replacement search includes B');
  const spec=await scalar('SELECT private.external_packaging_specification($1,$1)',[ids[0]]);
  equal(spec.program_b,'0000999B','external matching signature includes side B');
  equal(spec.program,null,'external matching does not guess A from module/item');
  await db.query("SELECT set_config('test.actor','00000000-0000-4000-8000-000000000001',false),set_config('test.role','admin',false)");
  const rpcBatch=await scalar("INSERT INTO promob_import_batches(general_lot_code) VALUES('RPC-PQ') RETURNING id");
  const rpcRaw=cells(9,'RPC00009A','RPC00009B');rpcRaw[25]='RPC-PQ';rpcRaw[28]='RPC-ORDER';
  const row={row_number:1,raw_cells:rpcRaw,generalLotCode:'RPC-PQ',clientLotCode:'RPC-ORDER',orderCode:'RPC-ORDER',customer:'Fixture',projectName:'Room',barcode:rpcRaw[14],checkBarcode:rpcRaw[14],pieceCode:rpcRaw[13],machiningCode:'WRONG-N',pieceName:'Lateral',material:'MDF',width:700,height:500,thickness:15,route:'CORTAR-BORDEAR-FURAR'};
  const commit=()=>scalar('SELECT public.commit_pcp_import($1,$2,$3,$4,$5,$6,$7,$8,true)',[rpcBatch,'RPC-ORDER','RPC-PQ','Fixture','Room','pcp_promob_semicolon_v2',2,JSON.stringify([row])]);
  await commit();await commit();
  equal((await db.query('SELECT piece_code,traceability_code,machining_side_a,machining_side_b,machining_code FROM production_pieces WHERE pcp_import_batch_id=$1',[rpcBatch])).rows,[{piece_code:'ITEM-N-9',traceability_code:'00000009',machining_side_a:'RPC00009A',machining_side_b:'RPC00009B',machining_code:'RPC00009A'}],'real import RPC normalizes legacy payloads and remains idempotent');
  equal(await scalar('SELECT count(*)::int FROM pcp_import_rows WHERE batch_id=$1',[rpcBatch]),1,'retry keeps one origin');
  await db.exec("SELECT set_config('test.role','operator',false)");
  await assert.rejects(commit(),/sem permissão/);checks++;
  await db.query("SELECT set_config('test.lot_scope',$1,false)",[lot]);
  equal(await scalar('SELECT count(*)::int FROM ws_data_production_pieces'),7,'extended views still enforce scope predicate');
  equal(await scalar("SELECT columns_mapping->'machiningSideB' FROM pcp_mapping_profiles WHERE profile_name='pcp_promob_semicolon_v2'"),16,'Q is zero-based index 16');
  console.log(JSON.stringify({checks,status:'passed'}));
} catch (error) {
  console.error(JSON.stringify({ message: error.message, code: error.code, where: error.where }));
  process.exitCode = 1;
} finally { await db.close(); }
