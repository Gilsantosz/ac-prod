const FIXTURE_SQL = "\nCREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;\nCREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NOT NULL AND coalesce(nullif(current_setting('test.authorized',true),''),'true')::boolean$$;\nCREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;\nCREATE FUNCTION private.sector_can_read(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=private.ws_requested_sector() AND public.can_view_order_consultation()$$;\nCREATE FUNCTION private.ws_matches_in_sector(uuid,text,jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=(($3)->>'test_sector')::uuid AND private.sector_can_read($1)$$;\nCREATE TABLE public.production_pieces(__PIECE_COLUMNS__,test_sector uuid NOT NULL);\nCREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,general_lot_code text,file_name text,created_at timestamptz,production_archived boolean DEFAULT false,production_closed_at timestamptz,documented_missing_parts bigint DEFAULT 0,test_sector uuid NOT NULL);\nCREATE TABLE public.production_lots(id uuid PRIMARY KEY,lot_code text,order_number text,production_order_id uuid,order_id uuid,pcp_import_batch_id uuid,general_lot_code text,customer_name text,created_at timestamptz,detail_archived_at timestamptz,status text,current_status text,test_sector uuid NOT NULL);\nCREATE TABLE public.production_orders(id uuid PRIMARY KEY,order_code text,order_number text,customer_order_number text,system_order_number text,customer_name text,created_at timestamptz,test_sector uuid NOT NULL);\nCREATE TABLE public.production_lot_items(id uuid PRIMARY KEY,lot_id uuid,product_code text);\nCREATE TABLE public.profiles(id uuid PRIMARY KEY,active boolean,role text,permissions jsonb);\nCREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,PRIMARY KEY(relation_name,resource_id));\nCREATE TABLE private.external_packaging_imports(id uuid PRIMARY KEY,batch_id uuid,sector_id uuid,file_name text,state text,created_at timestamptz DEFAULT now(),completed_at timestamptz,summary jsonb,is_active boolean,source_kind text);\nCREATE TABLE private.external_packaging_decisions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,import_id uuid,root_piece_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,source_description text,source_customer text,source_quantity integer,match_method text,action text,processed boolean,result text,match_context jsonb);\nCREATE FUNCTION private.external_packaging_authorize(uuid,boolean) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$\nDECLARE selected uuid:=private.ws_requested_sector(); BEGIN\n IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=$1 AND b.test_sector=selected)\n THEN RAISE EXCEPTION 'ACCESS_DENIED' USING errcode='42501'; END IF; RETURN selected; END$$;\nGRANT USAGE ON SCHEMA public,private,auth TO authenticated;\nGRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;\n";
import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { buildConsultationView, decorateConsultationPieces } from '../../src/lib/orderConsultationModel.mjs';
process.on('uncaughtException', error => { const position=Number(error.position || error.internalPosition);console.error(JSON.stringify({message:error.message,code:error.code,where:error.where,position,context:position?(error.query || error.internalQuery || '').slice(Math.max(0,position-180),position+180):undefined})); process.exit(1); });

const migrationName = (await readdir(new URL('../../supabase/migrations/', import.meta.url))).find(name => name.endsWith('_leoflow_consultation_paging_v2.sql'));
const migration = await readFile(new URL('../../supabase/migrations/' + migrationName, import.meta.url), 'utf8');
const zeroSourceName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_zero_source_projection_v2.sql'));
const zeroSourceMigration=await readFile(new URL('../../supabase/migrations/'+zeroSourceName,import.meta.url),'utf8');
const db = new PGlite();
const id = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const batch=id(9001), sector=id(9002), otherSector=id(9003), lot=id(9004), order=id(9005), actor=id(9006), official=id(9007);
let checks=0;
const eq = (a,b,note) => { assert.deepEqual(a,b,note); checks++; };
const value = async (sql,args=[]) => Object.values((await db.query(sql,args)).rows[0])[0];
const fields = 'id,traceability_code,piece_code,machining_code,machining_side_a,machining_side_b,machining_source,piece_name,description,material,color,length,width,thickness,height,quantity,lot_id,production_order_id,pcp_import_batch_id,is_active,is_rework,is_replacement,is_blocked,block_reason,status,current_stage,updated_at,route_steps,completed_steps,manual_joinery,manual_joinery_reason,requires_joinery,environment,environment_name,order_number,lot_code,general_lot_code,customer_name,module_name,grain_direction,edge_front,edge_back,edge_left,edge_right,sequence_number,total_in_lot,legacy_production_lot_item_id'.split(',');
const uuidFields=new Set(['id','lot_id','production_order_id','pcp_import_batch_id','legacy_production_lot_item_id']);
const boolFields=new Set(['is_active','is_rework','is_replacement','is_blocked','manual_joinery','requires_joinery']);
const numbers=new Set(['length','width','thickness','height','quantity','sequence_number','total_in_lot']);
const columns=fields.map(name => name+' '+(uuidFields.has(name)?'uuid':boolFields.has(name)?'boolean':numbers.has(name)?'numeric':name==='updated_at'?'timestamptz':['route_steps','completed_steps'].includes(name)?'text[]':'text')+(name==='id'?' PRIMARY KEY':'')).join(',');
await db.exec("CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA private;CREATE SCHEMA auth;");
await db.exec(FIXTURE_SQL.replace('__PIECE_COLUMNS__',columns));
await db.exec("CREATE FUNCTION private.ws_infer_sector(text,jsonb) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT (($2)->>'test_sector')::uuid$$; ALTER TABLE private.external_packaging_imports ADD COLUMN fingerprint text NOT NULL DEFAULT 'fixture-fingerprint';");
for (const table of ['production_pieces','production_lots','production_orders','promob_import_batches']) {
 await db.exec('ALTER TABLE public.'+table+' ENABLE ROW LEVEL SECURITY;CREATE POLICY scoped_read ON public.'+table+' FOR SELECT TO authenticated USING(test_sector=private.ws_requested_sector() AND public.can_view_order_consultation());');
}
await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,'015940','composition.csv',now(),$2)",[batch,sector]);
await db.query("INSERT INTO public.production_orders(id,order_number,created_at,test_sector) VALUES($1,'000143352',now(),$2)",[order,sector]);
await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,'015940.1',$2,$3,now(),$4)",[lot,order,batch,sector]);
const specimens=Array.from({length:120},(_,n)=>({
 id:id(n+1),traceability_code:String(n+1).padStart(8,'0'),piece_code:'TAMB01.00014226',piece_name:n%3===0?'RÉGUA SORRENTO 500X150.75X18MM':'PRATELEIRA 600X250X18MM',
 description:n%5===0?'Mão francesa':'',material:'MDF',length:n%10===0?1300:500,width:n%10===0?1301:150.75,thickness:18,
 quantity:n===119?0:1,is_active:true,is_replacement:n>=110,is_blocked:n===15,
 route_steps:n===2?[]:['cut','edge','packaging'],completed_steps:n%4===0?['cut','edge']:['cut'],
 lot_id:lot,production_order_id:order,pcp_import_batch_id:batch,test_sector:sector,
}));
for(const row of specimens) {
 const keys=Object.keys(row);
 await db.query('INSERT INTO public.production_pieces('+keys.join(',')+') VALUES('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row));
}
await db.exec(migration);
await db.exec(zeroSourceMigration);
await db.exec(zeroSourceMigration); // Safe repeat preserves owner, settings and ACL.
await assert.rejects(value("SELECT public.get_order_consultation_revision_v2('general_lot',$1)",[batch]), /ORDER_CONSULTATION_ACCESS_DENIED/); checks++;
await db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector',$2,false)",[actor,sector]);
await assert.rejects(value("SELECT public.get_order_consultation_revision_v2('general_lot',$1)",[batch]), /CONSULTATION_PAGING_DISABLED/); checks++;
await db.exec('SELECT private.start_consultation_projection_v2()');
await assert.rejects(value('SELECT private.activate_consultation_paging_v2()'), /CONSULTATION_PROJECTION_INCOMPLETE/); checks++;
await db.exec('SELECT private.backfill_consultation_projection_v2(250)');
await db.exec('SELECT private.activate_consultation_paging_v2()');
await db.exec('SET ROLE authenticated');
const summary = await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
eq(summary.found,true,'authorized batch');
eq(summary.context.record.general_lot_code,'015940','codes retain zero prefix');
for(const population of ['original','replacement']) {
 const expected=buildConsultationView({found:true,rows:decorateConsultationPieces(specimens)},{population}).summary;
 eq(summary.summary_by_population[population],expected,'SQL global classification/progress matches frontend '+population);
}
const revision=summary.revision;
const page = async (args={}) => value("SELECT public.list_order_consultation_pieces_v2('general_lot',$1,$2,$3,$4,$5,$6)",[batch,args.revision||revision,args.after||null,args.size||50,args.filters||{},args.totals!==false]);
const first=await page();
eq(first.rows.length,50);eq(first.filtered_records,110);eq(first.filtered_quantity,110);eq(first.has_more,true);
const second=await page({after:first.next_after,totals:false});
eq(second.rows.length,50);eq(second.filtered_records,null,'later pages skip global aggregation');
eq(new Set([...first.rows,...second.rows].map(r=>r.id)).size,100,'keyset pages do not overlap');
const filter={population:'original',category:'sorrento',descriptionSearch:'régua',measure:{completed:[500],prefix:'150.7'}};
const filtered=await page({filters:filter});
eq(filtered.filtered_records,specimens.filter(p=>!p.is_replacement && p.piece_name.includes('SORRENTO')).length,'server text/accent/measure prefix');
const exact=await page({filters:{measure:{completed:[150.75,18],prefix:null}}});
eq(exact.filtered_records,specimens.filter(p=>!p.is_replacement && p.piece_name.includes('SORRENTO')).length,'consecutive partial measures preserve source description');
await assert.rejects(page({filters:{category:'invalid'}}),/CONSULTATION_FILTER_INVALID/);checks++;
await db.exec('RESET ROLE');
await db.query('UPDATE public.production_pieces SET quantity=2 WHERE id=$1',[id(1)]);
await db.exec('SET ROLE authenticated');
await assert.rejects(page({after:first.next_after}),/CONSULTATION_REVISION_CHANGED/);checks++;
const updated=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
eq(updated.summary_by_population.original.quantity,111);
await db.exec('RESET ROLE');
await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,state,completed_at,summary,is_active,source_kind) VALUES($1,$2,$3,'official.csv','completed',now(),$4,true,'official_csv')",[official,batch,sector,{source_row_count:2,declared_missing_quantity:4}]);
await db.query("INSERT INTO private.external_packaging_decisions(import_id,root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity,match_method,action,processed,result,match_context) VALUES($1,$2,$2,2,'00000002','TAMB01.00014226','SORRENTO 500X150.75X18MM','Synthetic',1,'barcode','missing',true,'missing',$3),($1,NULL,NULL,3,NULL,'PRODUCT.000009999','PRODUTO 2600X120X18MM','Synthetic',3,'order_scope','external',true,'external_missing',$3)",[official,id(2),{source_order:'000143352'}]);
await db.query("SELECT set_config('test.actor','',false)");
const preparationOne=await value('SELECT private.prepare_consultation_source_features_v2($1,1)',[official]);
eq(preparationOne.prepared,1);eq(preparationOne.remaining,1);eq(preparationOne.ready,false);
const preparationTwo=await value('SELECT private.prepare_consultation_source_features_v2($1,1)',[official]);
eq(preparationTwo.prepared,2);eq(preparationTwo.remaining,0);eq(preparationTwo.ready,true);
await db.query("SELECT set_config('test.actor',$1,false)",[actor]);
await db.exec('SET ROLE authenticated');
const officialSummary=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
eq(officialSummary.official_import.id,official);
eq(officialSummary.missing_summary_by_population.original.quantity,4,'documented quantities counted once, outside PCP retained');
eq(officialSummary.missing_summary_by_population.original.records,2,'source rows kept distinct from physical units');
const missing=await value("SELECT public.list_order_consultation_missing_v2($1,$2,NULL,1,'{}',true)",[batch,officialSummary.revision]);
eq(missing.rows.length,1);eq(missing.filtered_records,2);eq(missing.filtered_quantity,4);eq(missing.has_more,true);
const sourceOnly=await value("SELECT public.list_order_consultation_missing_v2($1,$2,$3,50,'{}',false)",[batch,officialSummary.revision,missing.next_after]);
eq(sourceOnly.rows[0].source_quantity,3);eq(sourceOnly.rows[0].physical_piece_ids,[]);eq(sourceOnly.rows[0].physical_identity_available,false);
const sourcesMeasures=await value('SELECT public.list_order_consultation_missing_v2($1,$2,NULL,50,$3,true)',[batch,officialSummary.revision,{measure:{completed:[2600],prefix:'12'}}]);
eq(sourcesMeasures.filtered_quantity,3,'unlinked source uses its own description dimensions');
await db.exec('RESET ROLE');
await db.query('UPDATE public.production_pieces SET width=777 WHERE id=$1',[id(2)]);
await db.exec('SET ROLE authenticated');
const afterReference=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
const refreshedReference=await value("SELECT public.list_order_consultation_missing_v2($1,$2,NULL,50,'{}',true)",[batch,afterReference.revision]);
eq(refreshedReference.rows[0].width,777,'strong physical enrichment updates in the same commit as source piece');
eq(afterReference.missing_summary_by_population.original.quantity,4,'physical enrichment does not alter declared source quantity');
await db.exec('RESET ROLE');
await db.exec('UPDATE private.consultation_paging_config_v2 SET enabled=false,capture_enabled=false WHERE id');
await db.query('UPDATE public.production_pieces SET quantity=5 WHERE id=$1',[id(1)]);
await db.exec('SELECT private.start_consultation_projection_v2()');
await db.exec('SELECT private.backfill_consultation_projection_v2(250)');
await assert.rejects(value('SELECT private.activate_consultation_paging_v2()'),/CONSULTATION_SOURCE_PROJECTION_INCOMPLETE/);checks++;
await db.query('SELECT private.prepare_consultation_source_features_v2($1,250)',[official]);
await db.exec('SELECT private.activate_consultation_paging_v2()');
await db.exec('SET ROLE authenticated');
const restarted=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
eq(restarted.revision!==afterReference.revision,true,'projection generation fences mutations while capture was disabled');
await assert.rejects(page({revision:afterReference.revision}),/CONSULTATION_REVISION_CHANGED/);checks++;
// A persisted, valid official zero-source declaration still needs a versioned
// head. Mix it with a non-empty source so maintenance cannot finish early.
await db.exec('RESET ROLE');
const zeroImport=id(9910),mixedImport=id(9911),mixedBatch=id(9912),mixedLot=id(9913);
await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,'MIXED','mixed.csv',now(),$2)",[mixedBatch,sector]);
await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,'MIXED.1',$2,$3,now(),$4)",[mixedLot,order,mixedBatch,sector]);
await db.query("INSERT INTO public.production_pieces(id,piece_name,quantity,is_active,is_replacement,length,width,thickness,route_steps,completed_steps,lot_id,production_order_id,pcp_import_batch_id,test_sector) VALUES($1,'PECA TESTE',1,true,false,500,200,18,ARRAY['cut','packaging'],ARRAY['cut'],$2,$3,$4,$5)",[id(9914),mixedLot,order,mixedBatch,sector]);
await db.query('UPDATE private.external_packaging_imports SET is_active=false WHERE id=$1',[official]);
await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,state,completed_at,summary,is_active,source_kind,fingerprint) VALUES($1,$2,$3,'official-zero.csv','completed',now(),$4,true,'official_csv','zero-fingerprint'),($5,$6,$3,'official-mixed.csv','completed',now(),$7,true,'official_csv','mixed-fingerprint')",[zeroImport,batch,sector,{source_row_count:0,declared_missing_quantity:0},mixedImport,mixedBatch,{source_row_count:1,declared_missing_quantity:1}]);
await db.query("INSERT INTO private.external_packaging_decisions(import_id,source_row,source_machining,source_description,source_quantity,match_method,action,processed,result,match_context) VALUES($1,2,'EXTERNAL.0001','PRODUTO 500X200X18MM',1,'order_scope','external',true,'external_missing',$2)",[mixedImport,{source_order:'000143352'}]);
await db.exec('UPDATE private.consultation_paging_config_v2 SET enabled=false,capture_enabled=false WHERE id');
await db.exec('SELECT private.start_consultation_projection_v2()');
await db.exec('SELECT private.backfill_consultation_projection_v2(250)');
await assert.rejects(value('SELECT private.activate_consultation_paging_v2()'),/CONSULTATION_SOURCE_PROJECTION_INCOMPLETE/);checks++;
const mixedStep=await value('SELECT private.backfill_consultation_sources_v2(250)');
eq(mixedStep.import_id,mixedImport);eq(mixedStep.ready,false,'non-empty source does not finish a mixed backfill');
const zeroStep=await value('SELECT private.backfill_consultation_sources_v2(250)');
eq(zeroStep.import_id,zeroImport);eq(zeroStep.prepared,0);eq(zeroStep.remaining,0);eq(zeroStep.ready,false,'zero row source persists its head before the final scan');
eq((await value('SELECT private.backfill_consultation_sources_v2(250)')).ready,true);
await db.exec('SELECT private.activate_consultation_paging_v2()');
await db.exec('SET ROLE authenticated');
const zeroSummary=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
eq(zeroSummary.missing_summary_by_population.original.quantity,0);eq(zeroSummary.missing_summary_by_population.original.records,0);
const zeroPage=await value("SELECT public.list_order_consultation_missing_v2($1,$2,NULL,50,'{}',true)",[batch,zeroSummary.revision]);
eq(zeroPage.rows,[]);eq(zeroPage.filtered_records,0);eq(zeroPage.filtered_quantity,0);
await db.query("SELECT set_config('test.sector',$1,false)",[otherSector]);
eq((await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch])).found,false,'different sector denied');
await assert.rejects(value('SELECT public.list_order_consultation_missing_v2($1,$2)',[batch,officialSummary.revision]),/CONSULTATION_REVISION_CHANGED/);checks++;
await db.query("SELECT set_config('test.sector',$1,false),set_config('test.authorized','false',false)",[sector]);
await assert.rejects(value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]),/ORDER_CONSULTATION_ACCESS_DENIED/);checks++;
await db.exec('RESET ROLE');
const leaks=await db.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('private','public') AND p.proname LIKE '%consultation%v2' AND has_function_privilege('anon',p.oid,'EXECUTE')");
eq(leaks.rows,[],'anon cannot call any V2 helper or RPC');
const evidence={checks,engine:'PGlite/PostgreSQL',scope:'synthetic RLS and live-compatible schema fixture; not a 100-session deployment certificate',migration:migrationName};
if(process.env.LEOFLOW_BENCHMARK==='1') {
 await db.exec(await readFile(new URL('../../supabase/tests/fixtures/general_lot_consultation_before.sql',import.meta.url),'utf8'));
 await db.query("SELECT set_config('test.authorized','true',false)");
 evidence.volumes=[];
 const measure=async fn=>{const start=performance.now();const result=await fn();return {result,ms:performance.now()-start,bytes:Buffer.byteLength(JSON.stringify(result))};};
 for(const count of (process.env.LEOFLOW_BENCHMARK_VOLUMES || '1000,5000,10000,20000').split(',').map(Number)) {
  console.log(JSON.stringify({benchmark_start:count}));
  const b=id(100000+count),l=id(200000+count),o=id(300000+count);
  await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,$2,'synthetic.csv',now(),$3)",[b,String(count),sector]);
  await db.query("INSERT INTO public.production_orders(id,order_number,created_at,test_sector) VALUES($1,$2,now(),$3)",[o,String(count),sector]);
  await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,$2,$3,$4,now(),$5)",[l,String(count),o,b,sector]);
  const seed=await measure(()=>db.query("INSERT INTO public.production_pieces(id,traceability_code,piece_code,piece_name,material,length,width,thickness,quantity,is_active,is_replacement,is_blocked,route_steps,completed_steps,lot_id,production_order_id,pcp_import_batch_id,test_sector) SELECT md5($1::text||n::text)::uuid,lpad(n::text,8,'0'),'TAMB01.00014226',CASE WHEN n%3=0 THEN 'RÉGUA SORRENTO 500X150.75X18MM' ELSE 'PRATELEIRA 600X250X18MM' END,'MDF',500,150.75,18,1,true,false,false,ARRAY['cut','edge','packaging'],ARRAY['cut'],$2::uuid,$3::uuid,$1::uuid,$4::uuid FROM generate_series(1,$5::integer) n",[b,l,o,sector,count]));
  await db.exec('SET ROLE authenticated');
  console.log(JSON.stringify({rows:count,step:'seed',ms:seed.ms}));
  const full=await measure(()=>value('SELECT public.get_general_lot_consultation_v1($1)',[b]));
  console.log(JSON.stringify({rows:count,step:'v1_full',ms:full.ms,bytes:full.bytes}));
  const summary=await measure(()=>value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[b]));
  console.log(JSON.stringify({rows:count,step:'v2_summary',ms:summary.ms,bytes:summary.bytes}));
  const rev=summary.result.revision;
  const first=await measure(()=>value("SELECT public.list_order_consultation_pieces_v2('general_lot',$1,$2,NULL,50,'{}',true)",[b,rev]));
  console.log(JSON.stringify({rows:count,step:'v2_first',ms:first.ms,bytes:first.bytes}));
  const next=await measure(()=>value("SELECT public.list_order_consultation_pieces_v2('general_lot',$1,$2,$3,50,'{}',false)",[b,rev,first.result.next_after]));
  const cursor=await measure(()=>value("SELECT public.get_order_consultation_revision_v2('general_lot',$1)",[b]));
  let missingBench;
  if(process.env.LEOFLOW_MISSING_BENCHMARK==='1') {
   await db.exec('RESET ROLE');
   const source=id(400000+count);
   await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,state,summary,is_active,source_kind,fingerprint) VALUES($1,$2,$3,'synthetic-official.csv','applying',$4,false,'official_csv',$5)",[source,b,sector,{source_row_count:count,declared_missing_quantity:count},'synthetic-'+count]);
   await db.query("INSERT INTO private.external_packaging_decisions(import_id,source_row,source_machining,source_description,source_customer,source_quantity,match_method,action,processed,result,match_context) SELECT $1::uuid,n,'EXTERNAL.0000000000000'||n,'SORRENTO 500X150.75X18MM','Synthetic',1,'order_scope','external',true,'external_missing',jsonb_build_object('source_order',$2::text) FROM generate_series(1,$3::integer) n",[source,String(count),count]);
   const prepareStart=performance.now();let prepared;
   do { prepared=await value('SELECT private.prepare_consultation_source_features_v2($1,250)',[source]); } while(!prepared.ready);
   const prepareMs=performance.now()-prepareStart;
   console.log(JSON.stringify({rows:count,step:'source_features_prepared',ms:prepareMs}));
   await db.query("UPDATE private.external_packaging_imports SET state='completed',is_active=true,completed_at=now() WHERE id=$1",[source]);
   await db.exec('SET ROLE authenticated');
   const missingSummary=await measure(()=>value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[b]));
   const missingRevision=missingSummary.result.revision;
   const missingFirst=await measure(()=>value("SELECT public.list_order_consultation_missing_v2($1,$2,NULL,50,'{}',true)",[b,missingRevision]));
   const missingNext=await measure(()=>value("SELECT public.list_order_consultation_missing_v2($1,$2,$3,50,'{}',false)",[b,missingRevision,missingFirst.result.next_after]));
   eq(missingSummary.result.missing_summary_by_population.original.quantity,count,'benchmark source totals independent of loaded physical page');
   missingBench={source_rows:count,preparation_ms:prepareMs,summary:{ms:missingSummary.ms,bytes:missingSummary.bytes},first_with_exact_totals:{ms:missingFirst.ms,bytes:missingFirst.bytes},next_without_recount:{ms:missingNext.ms,bytes:missingNext.bytes}};
  }
  if(process.env.LEOFLOW_PLAN==='1') {
   let body=await value("SELECT private.consultation_feature_query_v2('general_lot')");
   for(const [index,type] of ['text','uuid','uuid','integer','jsonb'].entries()) body=body.replaceAll('$'+(index+1),'$'+(index+1)+'::'+type);
   body+=' OFFSET CASE WHEN $1::text IS NULL THEN 0 ELSE 0 END';
   await db.exec('BEGIN;SET LOCAL enable_bitmapscan=off;SET LOCAL enable_sort=off');
   const plans=await db.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+body,['general_lot',b,null,51,{population:'original',category:'all',status:'all',descriptionSearch:'',measure:{completed:[],prefix:null}}]);
   await db.exec('COMMIT');
   const simplify=p=>({node:p['Node Type'],index:p['Index Name'],relation:p['Relation Name'],rows:p['Actual Rows'],loops:p['Actual Loops'],ms:p['Actual Total Time'],removed:p['Rows Removed by Filter'],children:p.Plans?.map(simplify)});
   const nodes=p=>[p,...(p.Plans || []).flatMap(nodes)];
   const directScans=nodes(plans.rows[0]['QUERY PLAN'][0].Plan).filter(p=>p['Index Name']==='consultation_batch_cursor_v2_idx');
   eq(directScans.some(p=>p['Actual Rows']===51),true,'cursor plan fetches exactly one bounded direct candidate page');
   eq(directScans.every(p=>p['Actual Rows']<=51),true,'cursor plan never expands the direct batch before limiting');
   console.log(JSON.stringify({rows:count,plan:simplify(plans.rows[0]['QUERY PLAN'][0].Plan)}));
   const dir=new URL('../../docs/performance/evidence-20261029-100-machines/',import.meta.url);await mkdir(dir,{recursive:true});await writeFile(new URL('consultation-cursor-plan-'+count+'.json',dir),JSON.stringify(plans.rows[0]['QUERY PLAN'],null,2)+'\n');
  }
  evidence.volumes.push({rows:count,seed_with_enabled_revision_triggers_ms:seed.ms,v1_full:{ms:full.ms,bytes:full.bytes},v2_summary:{ms:summary.ms,bytes:summary.bytes},v2_first_with_exact_totals:{ms:first.ms,bytes:first.bytes},v2_next_without_recount:{ms:next.ms,bytes:next.bytes},v2_revision:{ms:cursor.ms,bytes:cursor.bytes},missing:missingBench});
  await db.exec('RESET ROLE');
 }
 evidence.performance_limit='Single-process local WASM PostgreSQL. No network, pool, mixed jobs or authenticated-session concurrency. Not a deployment SLO.';
}
evidence.checks=checks;
if(process.env.LEOFLOW_WRITE_EVIDENCE==='1') {
 const dir=new URL('../../docs/performance/evidence-20261029-100-machines/',import.meta.url);
 await mkdir(dir,{recursive:true});await writeFile(new URL('consultation-contracts.json',dir),JSON.stringify(evidence,null,2)+'\n');
}
console.log(JSON.stringify(evidence));
await db.close();
