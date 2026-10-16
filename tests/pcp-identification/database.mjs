import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
let checks = 0;
const same = (a,b,label) => { assert.deepEqual(a,b,label); checks++; };
const scalar = async (sql,params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
const files = ['commit-before','route-before'];
try {
 await db.exec(`CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
 CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('test.role',true)$$;
 CREATE TABLE public.production_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_code text UNIQUE,system_order_number text,order_number text,customer_name text,customer_legal_name text,promob_project_name text,status text,created_by uuid,updated_at timestamptz);
 CREATE TABLE public.production_lots(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_code text,order_id uuid,production_order_id uuid,order_number text,customer_name text,status text,created_by uuid,pcp_import_batch_id uuid,actual_start timestamptz,planned_quantity numeric,pending_quantity numeric,progress_percent numeric,updated_at timestamptz);
 CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),general_lot_code text,status text,imported_at timestamptz,validated_at timestamptz,customer_name text,promob_project_name text,order_code text,generated_op_id uuid,total_parts integer,client_lots_count integer,customers_count integer,source_format text,mapping_profile text,mapping_version integer,total_lines integer,valid_lines integer,empty_lines integer,duplicate_lines integer,notes text,error_message text);
 CREATE TABLE public.production_pieces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),piece_uid text UNIQUE,traceability_code text,piece_code text,production_order_id uuid,lot_id uuid,module_name text,environment text,piece_name text,material text,color text,thickness numeric,width numeric,height numeric,length numeric,requires_joinery boolean,manual_joinery boolean,manual_joinery_reason text,current_stage text,status text,source_origin text,legacy_production_lot_item_id uuid,route_steps text[],pcp_import_batch_id uuid,created_by uuid,created_at timestamptz DEFAULT now(),updated_at timestamptz);
 CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,item_code text,product_code text,product_name text,current_step text,status text,lot_code text,load_number text,order_number text,customer_name text,environment_name text,pieces_quantity integer);
 CREATE TABLE public.pcp_import_rows(batch_id uuid,row_number integer,raw_cells jsonb,normalized_payload jsonb,barcode_raw text,barcode_normalized text,validation_status text,validation_errors jsonb,mapping_version integer,row_hash text,PRIMARY KEY(batch_id,row_number));
 CREATE TABLE public.production_events(piece_id uuid,traceability_code text,production_order_id uuid,event_type text,from_stage text,to_stage text,notes text,metadata jsonb,operator_id uuid,legacy_stage_reading_id uuid);
 CREATE TABLE public.production_tags(lot_id uuid,item_id uuid,piece_id uuid,tag_value text,tag_type text,active boolean);
 CREATE TABLE public.pcp_import_logs(import_file_id uuid,user_id uuid,action text,message text,severity text,metadata_json jsonb);
 CREATE FUNCTION public.refresh_pcp_batch_progress(uuid) RETURNS void LANGUAGE sql AS $$SELECT$$;
 CREATE FUNCTION public.create_customer_covers_for_batch(uuid) RETURNS void LANGUAGE sql AS $$SELECT$$;
 `);
 for(const t of ['production_orders','production_lots','promob_import_batches','production_pieces','production_lot_items','pcp_import_rows']) await db.exec(`CREATE VIEW sector_workspace.${t} AS SELECT * FROM public.${t}`);
 for(const f of files) {const json=f==='route-before';const source=await fs.readFile(`tests/pcp-identification/fixtures/${f}.${json?'json':'sql'}`,'utf8');await db.exec(json?JSON.parse(source):source);}
 same(await scalar("SELECT md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))"),'64d054289f076bab43ebe9225efe3510','exact production baseline');
 await db.exec(await fs.readFile('supabase/migrations/20261016042120_pcp_unlabelled_file_routes.sql','utf8'));
 same(await scalar("SELECT md5(pg_get_functiondef('public.parse_pcp_route_tokens(text)'::regprocedure))"),'d36e889804284ff973ef7271bc2e4d3a','matches applied route function');
 same(await scalar("SELECT md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))"),'56e3462492a7ef18881a531ea725476b','matches applied commit function');
 await db.exec(await fs.readFile('supabase/migrations/20261016043047_pcp_unlabelled_route_file_order.sql','utf8'));
 same(await scalar("SELECT public.parse_pcp_route_tokens('CORTAR-BORDEAR-RASGO')"),['cut','edge','canal','separation','packaging'],'rasgo is not lost');
 await db.query("SELECT set_config('test.actor',$1,false),set_config('test.role','admin',false)",['00000000-0000-4000-8000-000000000001']);
 const batch = await scalar("INSERT INTO public.promob_import_batches(general_lot_code) VALUES('TEST-PDF') RETURNING id");
 const row=(n,name,route,extra={})=>({row_number:n,generalLotCode:'TEST-PDF',clientLotCode:'TEST-ORDER',orderCode:'TEST-ORDER',customer:'Fixture',pieceCode:'000123.USI',pieceName:name,barcode:`PCP-SEM-ETIQUETA-TEST-${n}`,physicalBarcode:'',route,manualJoinery:true,sourceFormat:'csv',...extra});
 const commit=async rows=>scalar('SELECT public.commit_pcp_import($1,$2,$3,$4,$5,$6,$7,$8,$9)',[batch,'TEST-ORDER','TEST-PDF','Fixture','Fixture','csv',3,JSON.stringify(rows),true]);
 for(const [i,name] of ['Paileo','régua paileo','painel','painel edi','regua painel','regua painel edi'].entries()) {
   const route=i%2?'CORTAR-BORDEAR':'CORTAR-BORDEAR-USINAR';
   await commit([row(i+1,name,route)]);
   const p=(await db.query('SELECT piece_code,manual_joinery,route_steps,current_stage FROM public.production_pieces WHERE piece_uid=$1',[`PCP-SEM-ETIQUETA-TEST-${i+1}`])).rows[0];
   same(p,{piece_code:'000123.USI',manual_joinery:false,route_steps:['cut','edge',...(i%2?[]:['cnc']),'separation','packaging'],current_stage:'cut'},name);
 }
 same(await scalar("SELECT count(*)::int FROM public.production_tags WHERE tag_type='manual'"),6,'no false physical barcode tags');
 await db.exec("INSERT INTO public.production_pieces(piece_uid) VALUES('MARCENARIA-TEST-PDF-TEST-ORDER-000123-USI')");
 await assert.rejects(commit([row(74,'PAINEL','CORTAR-BORDEAR')]),/já cadastrada/);checks++;
 await db.exec("DELETE FROM public.production_pieces WHERE piece_uid='MARCENARIA-TEST-PDF-TEST-ORDER-000123-USI'");
 await commit([row(61,'PaiLeo','CORTAR-BORDEAR-RASGO-USINAR')]);
 same(await scalar("SELECT route_steps FROM public.production_pieces WHERE piece_uid='PCP-SEM-ETIQUETA-TEST-61'"),['cut','edge','canal','cnc','separation','packaging'],'explicit Rasgo before machining');
 await commit([row(62,'regua painel edi','BORDEAR-CORTAR-BORDEAR')]);
 same(await scalar("SELECT route_steps FROM public.production_pieces WHERE piece_uid='PCP-SEM-ETIQUETA-TEST-62'"),['edge','cut','separation','packaging'],'file order and deduplication');
 const before=await scalar('SELECT count(*) FROM public.production_pieces');
 for(const r of [row(70,'PaiLeo',''),row(71,'painel','INVALID'),row(72,'regua painel','CORTAR',{pieceCode:''}),row(73,'painel','CORTAR',{checkBarcode:'123'})]) {
   await assert.rejects(commit([r]),/exige|conferência/); checks++;
 }
 same(await scalar('SELECT count(*) FROM public.production_pieces'),before,'invalid import leaves no pieces');
 await commit([row(79,'PAINEL GALLARDO ZERO','CORTAR',{barcode:'MARCENARIA-TEST-79'})]);
 same(await scalar("SELECT route_steps[1] FROM public.production_pieces WHERE piece_uid='MARCENARIA-TEST-79'"),'joinery','special product precedence');
 await commit([row(80,'Tamburato','CORTAR',{barcode:'MARCENARIA-TEST-80'})]);
 same(await scalar("SELECT route_steps[1] FROM public.production_pieces WHERE piece_uid='MARCENARIA-TEST-80'"),'joinery','legacy manual joinery unchanged');
 await commit([row(81,'Painel','CORTAR-BORDEAR',{barcode:'09907876',physicalBarcode:'09907876',checkBarcode:'09907876',manualJoinery:false})]);
 same(await scalar("SELECT tag_type FROM public.production_tags WHERE tag_value='09907876'"),'barcode','physical barcode unchanged');
 await commit([row(81,'Painel','CORTAR-BORDEAR',{barcode:'09907876',physicalBarcode:'09907876',checkBarcode:'09907876',manualJoinery:false})]);
 same(await scalar("SELECT count(*)::int FROM public.production_pieces WHERE piece_uid='09907876'"),1,'retry idempotence');
 await db.query("SELECT set_config('test.role','operator',false)");
 await assert.rejects(commit([row(90,'PaiLeo','CORTAR')]),/sem permissão/); checks++;
 await db.exec(await fs.readFile('supabase/rollbacks/20261016043047_pcp_unlabelled_route_file_order.sql','utf8'));
 same(await scalar("SELECT md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))"),'56e3462492a7ef18881a531ea725476b','ordered route rollback exact');
 await db.exec(await fs.readFile('supabase/rollbacks/20261016042120_pcp_unlabelled_file_routes.sql','utf8'));
 same(await scalar("SELECT md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))"),'64d054289f076bab43ebe9225efe3510','exact rollback');
 console.log(JSON.stringify({passed:true,checks,actualProductionFunctionExecuted:true,productionWrites:false}));
} finally { await db.close(); }
