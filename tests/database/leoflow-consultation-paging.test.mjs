import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { buildConsultationView, classifyConsultationPiece, decorateConsultationPieces } from '../../src/lib/orderConsultationModel.mjs';
import { CONSULTATION_CATEGORY_CASES, CURVED_EDGE_CATEGORY_CASES } from '../../src/lib/consultationCategoryCases.fixture.mjs';
process.on('uncaughtException', error => { const position=Number(error.position || error.internalPosition);console.error(JSON.stringify({message:error.message,code:error.code,where:error.where,position,context:position?(error.query || error.internalQuery || '').slice(Math.max(0,position-180),position+180):undefined})); process.exit(1); });

const migrationName = (await readdir(new URL('../../supabase/migrations/', import.meta.url))).find(name => name.endsWith('_leoflow_consultation_paging_v2.sql'));
const migration = await readFile(new URL('../../supabase/migrations/' + migrationName, import.meta.url), 'utf8');
const zeroSourceName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_zero_source_projection_v2.sql'));
const zeroSourceMigration=await readFile(new URL('../../supabase/migrations/'+zeroSourceName,import.meta.url),'utf8');
const parentReadName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_parent_reads_v2.sql'));
const parentReadMigration=await readFile(new URL('../../supabase/migrations/'+parentReadName,import.meta.url),'utf8');
const parentReadRollback=await readFile(new URL('../../supabase/rollbacks/'+parentReadName,import.meta.url),'utf8');
const workspaceReadName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_workspace_predicate_v2.sql'));
const workspaceReadMigration=await readFile(new URL('../../supabase/migrations/'+workspaceReadName,import.meta.url),'utf8');
const arrayReadName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_parent_id_arrays_v2.sql'));
const arrayReadMigration=await readFile(new URL('../../supabase/migrations/'+arrayReadName,import.meta.url),'utf8');
const arrayReadRollback=await readFile(new URL('../../supabase/rollbacks/'+arrayReadName,import.meta.url),'utf8');
const initialName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_initial_page_v2.sql'));
const initialMigration=await readFile(new URL('../../supabase/migrations/'+initialName,import.meta.url),'utf8');
const initialRollback=await readFile(new URL('../../supabase/rollbacks/'+initialName,import.meta.url),'utf8');
const contextName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_context_id_arrays_v2.sql'));
const contextMigration=await readFile(new URL('../../supabase/migrations/'+contextName,import.meta.url),'utf8');
const contextRollback=await readFile(new URL('../../supabase/rollbacks/'+contextName,import.meta.url),'utf8');
const fileteName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_filete_miranda_v1.sql'));
const fileteMigration=await readFile(new URL('../../supabase/migrations/'+fileteName,import.meta.url),'utf8');
const fileteRollback=await readFile(new URL('../../supabase/rollbacks/'+fileteName,import.meta.url),'utf8');
const db = new PGlite();
const FIXTURE_SQL=await readFile(new URL('./fixtures/leoflow-consultation-core.sql',import.meta.url),'utf8');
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
// Capture the complete DTO through the original body for every supported target,
// including the unchanged full path. The correction only batches parent reads.
const parentCases=['general_lot','lot','order'].flatMap(kind=>[null,[id(1),id(2),id(120)]].map(ids=>({kind,target:kind==='general_lot'?batch:kind==='lot'?lot:order,ids})));
const physicalRows=async item=>(await db.query('SELECT piece_id,body FROM private.consultation_physical_rows_v2($1,$2,$3) ORDER BY piece_id',[item.kind,item.target,item.ids])).rows;
const originalParentRows=await Promise.all(parentCases.map(physicalRows));
await db.exec('RESET ROLE');
const originalParentMetadata=await value("SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='private.consultation_physical_rows_v2(text,uuid,uuid[])'::regprocedure");
await db.exec(parentReadMigration);await db.exec(parentReadMigration);
eq(await value("SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='private.consultation_physical_rows_v2(text,uuid,uuid[])'::regprocedure"),originalParentMetadata,'parent read correction preserves ACL/owner/invoker/metadata');
await db.exec('SET ROLE authenticated');
for(const [index,item] of parentCases.entries()) eq(await physicalRows(item),originalParentRows[index],'all parent DTO values preserved '+item.kind+' '+(item.ids?'bounded':'full'));
await db.query("SELECT set_config('test.sector',$1,false)",[otherSector]);
eq(await physicalRows(parentCases[1]),[],'batched parents preserve current selected-sector RLS');
await db.query("SELECT set_config('test.sector',$1,false),set_config('test.authorized','false',false)",[sector]);
eq(await physicalRows(parentCases[1]),[],'batched parents preserve revocation RLS');
await db.query("SELECT set_config('test.authorized','true',false)");
await db.exec('RESET ROLE');
await db.exec(parentReadRollback);await db.exec(parentReadRollback);
eq(await value("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_physical_rows_v2(text,uuid,uuid[])'::regprocedure"),'2432dd664f411600a41072fce6cc1082','parent read rollback restores exact original body');
await db.exec(parentReadMigration);
await db.exec(workspaceReadMigration);await db.exec(workspaceReadMigration);
await db.exec(arrayReadMigration);await db.exec(arrayReadMigration);
await db.exec(arrayReadRollback);await db.exec(arrayReadRollback);await db.exec(arrayReadMigration);
await db.exec(initialMigration);await db.exec(initialMigration);
await db.exec('SET ROLE authenticated');
const contextCases=[['general_lot',batch],['lot',lot],['order',order]];
const contextsBefore=[];
for(const[k,target]of contextCases)contextsBefore.push(await value('SELECT private.consultation_context_v2($1,$2)',[k,target]));
await db.exec('RESET ROLE');await db.exec(contextMigration);await db.exec(contextMigration);
await db.exec(contextRollback);await db.exec(contextRollback);await db.exec(contextMigration);
// Filete Miranda category: idempotent, reversible, applied over the current consultation functions.
await db.exec(fileteMigration);await db.exec(fileteMigration);await db.exec(fileteRollback);await db.exec(fileteMigration);
await db.exec('SET ROLE authenticated');
for(const[index,[k,target]]of contextCases.entries())eq(await value('SELECT private.consultation_context_v2($1,$2)',[k,target]),contextsBefore[index],'all context header values preserved '+k);
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),false,'simplified fixture fails closed to the original workspace predicate');
for(const [index,item] of parentCases.entries()) eq(await physicalRows(item),originalParentRows[index],'parent ID arrays preserve every original DTO '+item.kind+' '+(item.ids?'bounded':'full'));
const summary = await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
const initialGolden=async(kind,target,expectMissing=false)=>{
 const initial=await value('SELECT public.get_order_consultation_initial_v2($1,$2)',[kind,target]);
 const old=await value('SELECT public.get_order_consultation_summary_v2($1,$2)',[kind,target]);
 const {initial_page,initial_missing,as_of,...header}=initial;
 const {as_of:oldAsOf,...oldHeader}=old;assert.ok(as_of&&oldAsOf);
 eq(header,oldHeader,'initial retains complete canonical summary '+kind);
 eq(initial_missing,expectMissing,'initial default view follows official source metadata');
 const expected=expectMissing
  ?await value("SELECT public.list_order_consultation_missing_v2($1,$2,NULL,3,'{}',true)",[target,initial.revision])
  :await value("SELECT public.list_order_consultation_pieces_v2($1,$2,$3,NULL,50,'{}',true)",[kind,target,initial.revision]);
 eq(initial_page,expected,'initial first page is exactly canonical '+kind);
 return initial;
};
for(const[k,target]of [['general_lot',batch],['lot',lot],['order',order]])await initialGolden(k,target);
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
const officialInitial=await initialGolden('general_lot',batch,true);
eq(officialInitial.initial_page.rows.reduce((n,row)=>n+row.source_quantity,0),4,'initial official page preserves source-only documented quantity');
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
await initialGolden('general_lot',batch,true);
await assert.rejects(value("SELECT public.get_order_consultation_initial_v2('general_lot',$1,0,3)",[batch]),/CONSULTATION_PAGE_INVALID/);checks++;
await assert.rejects(value("SELECT public.get_order_consultation_initial_v2('general_lot',$1,50,0)",[batch]),/CONSULTATION_PAGE_INVALID/);checks++;
await db.query("SELECT set_config('test.sector',$1,false)",[otherSector]);
eq((await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch])).found,false,'different sector denied');
const foreignInitial=await value("SELECT public.get_order_consultation_initial_v2('general_lot',$1)",[batch]);
eq(foreignInitial.found,false);eq(foreignInitial.initial_page,null,'foreign target cannot have an initial page');
await assert.rejects(value('SELECT public.list_order_consultation_missing_v2($1,$2)',[batch,officialSummary.revision]),/CONSULTATION_REVISION_CHANGED/);checks++;
await db.query("SELECT set_config('test.sector',$1,false),set_config('test.authorized','false',false)",[sector]);
await assert.rejects(value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]),/ORDER_CONSULTATION_ACCESS_DENIED/);checks++;
await db.exec('RESET ROLE');
const beforeInitialRollback=await value('SELECT to_jsonb(c) FROM private.consultation_paging_config_v2 c');
// The initial-page migration and rollback guard their own baseline: remove the category first.
await db.exec(fileteRollback);await db.exec(initialRollback);await db.exec(initialRollback);
eq(await value("SELECT has_function_privilege('authenticated','public.get_order_consultation_initial_v2(text,uuid,integer,integer)','EXECUTE')"),false,'initial rollback disables only its new read entry point');
await db.exec(initialMigration);await db.exec(initialMigration);await db.exec(fileteMigration);
eq(await value('SELECT to_jsonb(c) FROM private.consultation_paging_config_v2 c'),beforeInitialRollback,'initial reapply preserves generation, capture and paging flags');
const leaks=await db.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('private','public') AND p.proname LIKE '%consultation%v2' AND has_function_privilege('anon',p.oid,'EXECUTE')");
eq(leaks.rows,[],'anon cannot call any V2 helper or RPC');
const routeName = (await readdir(new URL('../../supabase/migrations/', import.meta.url)))
  .find(name => name.endsWith('_consultation_route_views_v1.sql'));
const routeMigration = await readFile(new URL('../../supabase/migrations/' + routeName, import.meta.url), 'utf8');
const routeRollback = await readFile(new URL('../../supabase/rollbacks/' + routeName, import.meta.url), 'utf8');
const boundedName = (await readdir(new URL('../../supabase/migrations/', import.meta.url)))
  .find(name => name.endsWith('_consultation_route_views_bounded_v1.sql'));
const boundedMigration = await readFile(new URL('../../supabase/migrations/' + boundedName, import.meta.url), 'utf8');
const boundedRollback = await readFile(new URL('../../supabase/rollbacks/' + boundedName, import.meta.url), 'utf8');
await db.exec(routeMigration);
await db.exec(boundedMigration);
await db.exec(boundedMigration);
const totalsName = (await readdir(new URL('../../supabase/migrations/', import.meta.url)))
  .find(name => name.endsWith('_consultation_route_page_totals_v1.sql'));
const totalsMigration = await readFile(new URL('../../supabase/migrations/' + totalsName, import.meta.url), 'utf8');
const totalsRollback = await readFile(new URL('../../supabase/rollbacks/' + totalsName, import.meta.url), 'utf8');
await db.exec(totalsMigration);
await db.exec(totalsMigration);
eq(await value("SELECT has_function_privilege('anon','private.consultation_route_state_v1(text[],text[],boolean,text)','EXECUTE')"),false);
await db.query("SELECT set_config('test.authorized','true',false),set_config('test.sector',$1,false)", [sector]);
await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['Corte','Separação','Embalagem'], completed_steps=ARRAY['cut'], production_order_id=NULL, pcp_import_batch_id=NULL WHERE id=$1", [id(1)]);
await db.exec('SET ROLE authenticated');
const pieceRevision = await value("SELECT public.get_order_consultation_revision_v2('order',$1)", [order]);
const routed = (mode, status, revision = pieceRevision.revision) => value(
  "SELECT public.list_order_consultation_pieces_v2('order',$1,$2,NULL,50,$3,true)",
  [order, revision, { population:'original', status, routeMode:mode, search:'00000001' }]);
eq((await routed('required','completed')).rows.map(row => row.id),[id(1)]);
eq((await routed('required','pending')).filtered_quantity,0);
eq((await routed('extended','pending')).rows.map(row => row.id),[id(1)]);
await db.exec('RESET ROLE');
await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','separation','packaging'] WHERE id=$1", [id(1)]);
await db.exec('SET ROLE authenticated');
const completedRevision = await value("SELECT public.get_order_consultation_revision_v2('order',$1)", [order]);
eq((await routed('extended','pending',completedRevision.revision)).filtered_quantity,0);
await db.exec('RESET ROLE');
await db.exec(totalsRollback);
await db.exec(boundedRollback);
await db.exec(routeRollback);
eq(await value("SELECT to_regprocedure('private.consultation_route_state_v1(text[],text[],boolean,text)') IS NULL"),true);
await db.exec(routeMigration);
await db.exec(boundedMigration);
await db.exec(totalsMigration);

const atomicViewName = '20261110143633_order_consultation_atomic_view.sql';
await db.exec(await readFile(new URL('../../supabase/migrations/' + atomicViewName, import.meta.url), 'utf8'));
eq(await value("SELECT prosecdef FROM pg_proc WHERE oid='public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer)'::regprocedure"),false,'atomic reader remains an invoker');
eq(await value("SELECT has_function_privilege('anon','public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer)','EXECUTE')"),false);
await db.exec('SET ROLE authenticated');
const atomicView = (kind='order', target=order, filters={status:'pending',routeMode:'required'}, after=null, missing=false) => value(
 'SELECT public.get_order_consultation_view_v2($1,$2,$3,$4,$5,50)', [kind,target,filters,missing,after]);
const beforeCollection = await atomicView();
eq(beforeCollection.initial_page.revision,beforeCollection.revision,'filtered page and summary share one snapshot');
const expectedAtomicPage = await value('SELECT public.list_order_consultation_pieces_v2($1,$2,$3,NULL,50,$4,true)', ['order',order,beforeCollection.revision,{status:'pending',routeMode:'required'}]);
eq(beforeCollection.initial_page,expectedAtomicPage,'atomic filtering retains exact rows and totals');
await db.exec('RESET ROLE');
await db.query("UPDATE public.production_pieces SET completed_steps=route_steps WHERE id=$1", [id(4)]);
await db.exec('SET ROLE authenticated');
await assert.rejects(value('SELECT public.list_order_consultation_pieces_v2($1,$2,$3,NULL,50,$4,true)', ['order',order,beforeCollection.revision,{status:'pending',routeMode:'required'}]), /CONSULTATION_REVISION_CHANGED/); checks++;
const afterCollection = await atomicView();
eq(afterCollection.initial_page.revision,afterCollection.revision,'recovers from an intervening collection without another revision race');
eq(afterCollection.initial_page.rows.some(row=>row.id===id(4)),false,'completed piece leaves the live pending list');
const cursorView=await atomicView('order',order,{status:'all'},id(50));
eq(cursorView.initial_page.rows.every(row=>row.id>id(50)),true,'refresh preserves a bounded cursor');
await assert.rejects(atomicView('order',order,{},null,true),/CONSULTATION_PAGE_INVALID/);checks++;
await db.query("SELECT set_config('test.sector',$1,false)", [otherSector]);
eq((await atomicView()).found,false,'atomic snapshot cannot cross sectors');
await db.query("SELECT set_config('test.sector',$1,false),set_config('test.authorized','false',false)", [sector]);
await assert.rejects(atomicView(),/ORDER_CONSULTATION_ACCESS_DENIED/);checks++;
await db.exec('RESET ROLE');
await db.query("SELECT set_config('test.authorized','true',false)");

// Painel Edi × PaiLeo: peças gravadas com a regra antiga são recalculadas, o banco
// devolve as mesmas categorias do frontend em todos os casos e o rollback restaura.
{
 const edBatch=id(9101),edLot=id(9102),edOrder=id(9103),edImport=id(9104);
 const edName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_painel_edi_paileo_v1.sql'));
 const edMigration=await readFile(new URL('../../supabase/migrations/'+edName,import.meta.url),'utf8');
 const edRollback=await readFile(new URL('../../supabase/rollbacks/'+edName,import.meta.url),'utf8');
 await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,'016012','painel-edi.csv',now(),$2)",[edBatch,sector]);
 await db.query("INSERT INTO public.production_orders(id,order_number,created_at,test_sector) VALUES($1,'147217',now(),$2)",[edOrder,sector]);
 await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,'016012.1',$2,$3,now(),$4)",[edLot,edOrder,edBatch,sector]);
 // The construction migration has its own full classifier/crosspiece suite.
 // This rollback fixture exercises the earlier Painel Edi migration in isolation.
 const edCases=CONSULTATION_CATEGORY_CASES.filter(item=>!/^TRAVESSA MARANELL?O/.test(item.piece.piece_name));
 const edPieces=edCases.map((item,n)=>({id:id(91000+n),traceability_code:'ED'+String(n).padStart(6,'0'),is_active:true,is_replacement:false,
  route_steps:['cut','edge'],completed_steps:['cut'],lot_id:edLot,production_order_id:edOrder,pcp_import_batch_id:edBatch,test_sector:sector,...item.piece}));
 for(const row of edPieces){const keys=Object.keys(row);await db.query('INSERT INTO public.production_pieces('+keys.join(',')+') VALUES('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row));}
 const screenshotId=edPieces[0].id;
 const storedCategories=async pieceId=>value('SELECT categories FROM private.consultation_piece_features_v2 WHERE piece_id=$1',[pieceId]);
 eq(await storedCategories(screenshotId),['paileo','joinery'],'regra antiga grava o painel editável em PaiLeo');
 // Linha do arquivo oficial (faltante) gravada com a regra antiga.
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,state,summary,is_active,source_kind,fingerprint) VALUES($1,$2,$3,'painel-edi-oficial.csv','completed','{}',false,'official_csv','ed')",[edImport,edBatch,sector]);
 await db.query("INSERT INTO private.consultation_source_features_v2(import_id,source_row,generation,fingerprint,row_key,body,categories,quantity,state,needs_review,invalid_quantity) VALUES($1,1,0,'ed','ed-1',$2,ARRAY['paileo','joinery'],1,'pending',false,false)",
  [edImport,{piece_name:CONSULTATION_CATEGORY_CASES[0].piece.piece_name,length:450,width:626,quantity:1,route_steps:['cut']}]);
 const featuresDef=async()=>value("SELECT md5(pg_get_functiondef('private.consultation_features_v2(jsonb)'::regprocedure))");
 const baselineDef=await featuresDef();
 // Esta cadeia de fixture usa o bump original (linha de revisão); em produção ele grava uma marca em deltas.
 const authority=async()=>Number(await value("SELECT coalesce((SELECT revision FROM private.consultation_resource_revisions_v2 WHERE kind='authority' AND target_id='00000000-0000-0000-0000-000000000000'),0)"));
 const authorityBefore=await authority();
 await db.exec(edMigration);
 const fixedDef=await featuresDef();
 await db.exec(edMigration); // idempotente
 eq(await featuresDef(),fixedDef,'reaplicar não altera a função corrigida');
 eq(await authority()>authorityBefore,true,'invalida a revisão global da consulta');
 eq(await storedCategories(screenshotId),['painel_edi','joinery'],'peça já gravada é recalculada para Painel Edi');
 eq(await value('SELECT categories FROM private.consultation_source_features_v2 WHERE import_id=$1',[edImport]),['painel_edi','joinery'],'linha do arquivo oficial é recalculada');
 for(const [n,item] of edCases.entries()){
  eq(await storedCategories(edPieces[n].id),classifyConsultationPiece(item.piece).categories,'banco = frontend (gravado): '+item.note);
  eq(await value('SELECT categories FROM private.consultation_features_v2($1)',[item.piece]),item.categories,'banco = caso esperado: '+item.note);
 }
 await db.exec('SET ROLE authenticated');
 const edSummary=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[edBatch]);
 await db.exec('RESET ROLE');
 const edExpected=buildConsultationView({found:true,rows:decorateConsultationPieces(edPieces)},{population:'original'}).summary;
 eq(edSummary.summary_by_population.original.categories,edExpected.categories,'cards do banco = cards do frontend');
 eq([edSummary.summary_by_population.original.categories.paileo,edSummary.summary_by_population.original.categories.painel_edi],[3,7],'PaiLeo 3 e Painel Edi 7 no lote de casos');
 // Rollback: volta a regra e as categorias antigas; reaplicar restaura a correção.
 await db.exec(edRollback);await db.exec(edRollback);
 eq(await featuresDef(),baselineDef,'rollback restaura o corpo exato da função');
 eq(await storedCategories(screenshotId),['paileo','joinery'],'rollback devolve PaiLeo à peça');
 eq(await value('SELECT categories FROM private.consultation_source_features_v2 WHERE import_id=$1',[edImport]),['paileo','joinery'],'rollback devolve PaiLeo à linha do arquivo');
 await db.exec(edMigration);
 eq(await featuresDef(),fixedDef,'reaplicação após rollback');
 eq(await storedCategories(screenshotId),['painel_edi','joinery'],'reaplicação recalcula de novo');
 // Gatilho: peça nova ou editada já entra com a regra corrigida.
 await db.query("UPDATE public.production_pieces SET piece_name='PAINEL EDITAVEL 600X400X15MM' WHERE id=$1",[edPieces[9].id]);
 eq(await storedCategories(edPieces[9].id),['painel_edi','joinery'],'edição da peça usa a regra corrigida');
}

// Borda curva: painel curvo, canto curvo e painel porta-joias entram na Marcenaria
// especial mesmo sem Marcenaria no roteiro. Banco = frontend em todos os casos,
// peças já gravadas são recalculadas e o rollback restaura a função e as categorias.
{
 const bcBatch=id(9201),bcLot=id(9202),bcOrder=id(9203),bcImport=id(9204);
 const bcName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(name=>name.endsWith('_consultation_borda_curva_marcenaria_v1.sql'));
 const bcMigration=await readFile(new URL('../../supabase/migrations/'+bcName,import.meta.url),'utf8');
 const bcRollback=await readFile(new URL('../../supabase/rollbacks/'+bcName,import.meta.url),'utf8');
 await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,'016002','borda-curva.csv',now(),$2)",[bcBatch,sector]);
 await db.query("INSERT INTO public.production_orders(id,order_number,created_at,test_sector) VALUES($1,'147121',now(),$2)",[bcOrder,sector]);
 await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,'016002.1',$2,$3,now(),$4)",[bcLot,bcOrder,bcBatch,sector]);
 const bcPieces=CURVED_EDGE_CATEGORY_CASES.map((item,n)=>({id:id(92000+n),traceability_code:'BC'+String(n).padStart(6,'0'),is_active:true,is_replacement:false,
  route_steps:[],completed_steps:[],lot_id:bcLot,production_order_id:bcOrder,pcp_import_batch_id:bcBatch,test_sector:sector,...item.piece}));
 for(const row of bcPieces){const keys=Object.keys(row);await db.query('INSERT INTO public.production_pieces('+keys.join(',')+') VALUES('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row));}
 const bcStored=async pieceId=>value('SELECT categories FROM private.consultation_piece_features_v2 WHERE piece_id=$1',[pieceId]);
 const bcShot=bcPieces[0].id,bcMarked=bcPieces[14].id;
 eq(await bcStored(bcShot),[],'regra antiga: painel curvo sem destaque');
 eq(await bcStored(bcMarked),['joinery'],'regra antiga: só a Marcenaria do roteiro');
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,state,summary,is_active,source_kind,fingerprint) VALUES($1,$2,$3,'borda-curva-oficial.csv','completed','{}',false,'official_csv','bc')",[bcImport,bcBatch,sector]);
 await db.query("INSERT INTO private.consultation_source_features_v2(import_id,source_row,generation,fingerprint,row_key,body,categories,quantity,state,needs_review,invalid_quantity) VALUES($1,1,0,'bc','bc-1',$2,ARRAY[]::text[],1,'pending',false,false)",
  [bcImport,{piece_name:'PAINEL PORTA JOIAS 500X330X18X330MM ITAPUA',length:500,width:330,quantity:1,route_steps:['cut','edge','portajoias','separation','packaging']}]);
 const bcDef=async()=>value("SELECT md5(pg_get_functiondef('private.consultation_features_v2(jsonb)'::regprocedure))");
 const bcBaseline=await bcDef();
 const bcAuthority=async()=>Number(await value("SELECT coalesce((SELECT revision FROM private.consultation_resource_revisions_v2 WHERE kind='authority' AND target_id='00000000-0000-0000-0000-000000000000'),0)"));
 const bcAuthorityBefore=await bcAuthority();
 await db.exec(bcMigration);
 const bcFixed=await bcDef();
 await db.exec(bcMigration); // idempotente
 eq(await bcDef(),bcFixed,'borda curva: reaplicar não altera a função');
 eq(await bcAuthority()>bcAuthorityBefore,true,'borda curva: invalida a revisão global da consulta');
 eq(await bcStored(bcShot),['borda_curva','joinery'],'painel curvo da captura já gravado passa a Marcenaria especial');
 eq(await bcStored(bcMarked),['borda_curva','joinery'],'peça curva com Marcenaria no roteiro mantém as duas marcas');
 eq(await value('SELECT categories FROM private.consultation_source_features_v2 WHERE import_id=$1',[bcImport]),['borda_curva','joinery'],'linha do arquivo oficial do porta-joias é recalculada');
 for(const [n,item] of CURVED_EDGE_CATEGORY_CASES.entries()){
  eq(await bcStored(bcPieces[n].id),classifyConsultationPiece(item.piece).categories,'borda curva, banco = frontend (gravado): '+item.note);
  eq(await value('SELECT categories FROM private.consultation_features_v2($1)',[item.piece]),item.categories,'borda curva, banco = caso esperado: '+item.note);
 }
 // As categorias que já existiam não mudam com a regra nova. (As travessas Maranelo têm
 // suíte própria na migração de construção, que esta cadeia de fixture não aplica.)
 for(const item of CONSULTATION_CATEGORY_CASES.filter(item=>!/^TRAVESSA MARANELL?O/.test(item.piece.piece_name)))
  eq(await value('SELECT categories FROM private.consultation_features_v2($1)',[item.piece]),classifyConsultationPiece(item.piece).categories,'borda curva não altera: '+item.note);
 await db.exec('SET ROLE authenticated');
 const bcSummary=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[bcBatch]);
 await db.exec('RESET ROLE');
 const bcExpected=buildConsultationView({found:true,rows:decorateConsultationPieces(bcPieces)},{population:'original'}).summary;
 eq(bcSummary.summary_by_population.original.categories,bcExpected.categories,'borda curva: cards do banco = cards do frontend');
 eq(bcSummary.summary_by_population.original.categories.joinery,12,'12 peças do lote de casos em Marcenaria especial');
 await db.exec(bcRollback);await db.exec(bcRollback);
 eq(await bcDef(),bcBaseline,'borda curva: rollback restaura o corpo exato da função');
 eq(await bcStored(bcShot),[],'borda curva: rollback devolve a peça a sem destaque');
 eq(await value('SELECT categories FROM private.consultation_source_features_v2 WHERE import_id=$1',[bcImport]),[],'borda curva: rollback devolve a linha do arquivo');
 await db.exec(bcMigration);
 eq(await bcDef(),bcFixed,'borda curva: reaplicação após rollback');
 eq(await bcStored(bcShot),['borda_curva','joinery'],'borda curva: reaplicação recalcula de novo');
 // Gatilho: peça nova ou renomeada já entra com a regra nova.
 await db.query("UPDATE public.production_pieces SET piece_name='PAINEL CURVO 2 LADOS 600X300X18MM' WHERE id=$1",[bcPieces[19].id]);
 eq(await bcStored(bcPieces[19].id),['borda_curva','joinery'],'borda curva: edição da peça usa a regra nova');
}

const evidence={checks,engine:'PGlite/PostgreSQL',scope:'synthetic RLS and live-compatible schema fixture; not a 100-session deployment certificate',migration:migrationName,applied_migrations:[migrationName,zeroSourceName,parentReadName,workspaceReadName,arrayReadName,initialName,contextName,routeName,boundedName,totalsName]};
if(process.env.LEOFLOW_INITIAL_GOLDEN==='1'){
 await db.query("SELECT set_config('test.authorized','true',false),set_config('test.sector',$1,false)",[sector]);
 evidence.initial_golden=[];
 for(const count of [1000,20000]){
  const b=id(500000+count),l=id(600000+count),o=id(700000+count);
  await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,$2,'synthetic.csv',now(),$3)",[b,String(count),sector]);
  await db.query("INSERT INTO public.production_orders(id,order_number,created_at,test_sector) VALUES($1,$2,now(),$3)",[o,String(count),sector]);
  await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,$2,$3,$4,now(),$5)",[l,String(count),o,b,sector]);
  await db.query("INSERT INTO public.production_pieces(id,piece_name,length,width,thickness,quantity,is_active,is_replacement,route_steps,completed_steps,lot_id,production_order_id,pcp_import_batch_id,test_sector) SELECT md5($1::text||n::text)::uuid,'SORRENTO 500X150X18MM',500,150,18,1,true,n%20=0,ARRAY['cut','packaging'],ARRAY['cut'],$2::uuid,$3::uuid,$1::uuid,$4::uuid FROM generate_series(1,$5::integer)n",[b,l,o,sector,count]);
  console.log(JSON.stringify({initial_golden_rows:count,step:'seeded'}));
  await db.exec('SET ROLE authenticated');
  for(const[k,target]of [['general_lot',b],['lot',l],['order',o]]){
   const started=performance.now(),initial=await initialGolden(k,target);
   evidence.initial_golden.push({rows:count,kind:k,golden_ms:performance.now()-started,initial_bytes:Buffer.byteLength(JSON.stringify(initial)),equal_summary_and_page:true});
  }
  await db.exec('RESET ROLE');
 }
}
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

