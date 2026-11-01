import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFixture, id, load } from './fixture.mjs';
import { testInterruptedEngineMetrics } from './interrupted-engine.mjs';

const contract = JSON.parse(await readFile(new URL('./contract.json', import.meta.url), 'utf8'));
const db = await createFixture(contract);
const migration = await load(`migrations/${contract.migration}`);
const rollback = await load(`rollbacks/${contract.migration}`);
const nested = source => source.replace(/^BEGIN;\n/m, '').replace(/^COMMIT;\n/m, '');
const ROOT=id(1),OP=id(2),CUT=id(3),DENIED=id(4),INACTIVE=id(5),FOREIGN=id(6);
const SECTOR=id(10),OTHER=id(11),BATCH=id(20),LOT=id(30),IMPORT=id(40),ADMIN=id(41);
let checks=0;
const same=(actual,expected,note)=>{assert.deepEqual(actual,expected,note);checks++;};
const ok=(value,note)=>{assert.ok(value,note);checks++;};
const scalar=async(sql,args=[]) => (await db.query(sql,args)).rows[0]?.value;
const own=()=>db.exec('RESET ROLE');
const actor=async(uid=ROOT,sector=SECTOR,role='authenticated')=>{
 await own();await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('test.sector',$3,false)",[uid||'',role,sector||'']);
 await db.exec(`SET ROLE ${role}`);
};
const batchComparison=process.env.LEOFLOW_DASHBOARD_BATCH_COMPARISON==='1' ? await (await import('./batch-comparison.mjs')).createBatchComparison(db) : null;
const rpc=(from='2026-10-17',to=from)=>{
 const run=()=>scalar('SELECT public.get_dashboard_external_completion_metrics_v1($1::date,$2::date) value',[from,to]);
 return batchComparison?batchComparison(run,{from,to}):run();
};
const tx=async run=>{await own();await db.exec('BEGIN');try {await run();} finally {await db.exec('ROLLBACK');await own();}};
const denied=async promise=>{await assert.rejects(promise,e=>e.code==='42501'||/permission denied/i.test(e.message));checks++;};
const periods=[['2026-10-17','2026-10-17'],['2026-10-18','2026-10-18'],['2026-10-01','2026-10-31'],['2026-09-24','2026-10-19'],['2026-09-01','2026-09-30'],['2026-10-17','2026-10-18']];
const allPeriods=()=>Promise.all(periods.map(([from,to])=>rpc(from,to)));
const facts=()=>scalar(`SELECT jsonb_build_object(
 'imports',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM private.external_packaging_imports t),
 'decisions',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM private.external_packaging_decisions t),
 'evidence',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY import_id,piece_id,step_code),'[]') FROM private.external_packaging_evidence t),
 'readings',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY piece_id,step_name),'[]') FROM public.production_stage_readings t),
 'manual',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY lot_id,step_code),'[]') FROM public.production_entries t),
 'cache',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY decision_id),'[]') FROM private.external_completion_decision_projections t)) value`);
const proc=signature=>scalar("SELECT to_jsonb(procedure)-'prosrc' value FROM pg_proc procedure WHERE oid=to_regprocedure($1)",[signature]);
const hash=signature=>scalar('SELECT md5(prosrc) value FROM pg_proc WHERE oid=to_regprocedure($1)',[signature]);
const ownResource=(relation,key,sector=SECTOR)=>db.query('INSERT INTO private.ws_ownership VALUES($1,$2,$3)',[relation,key,sector]);
const snapshot=(piece,route,before=[])=>({id:piece,lot_id:LOT,pcp_import_batch_id:BATCH,route_steps:route,completed_steps:before,width:1000,length:500,height:500,thickness:18,material:'MDF AZUL 2000X1000X18MM'});
async function addPiece(n,route=['cut','edge','packaging'],before=[]) {
 const piece=id(300+n),item=id(400+n),barcode=`00000${n}`;
 await own();await db.query('INSERT INTO public.production_pieces VALUES($1,$2,$3,$4,$5)',[piece,BATCH,LOT,item,barcode]);await ownResource('production_pieces',piece);
 await db.query('INSERT INTO public.production_lot_items VALUES($1,$2,$3)',[item,LOT,n===2?null:1.5]);
 await db.query('INSERT INTO public.pcp_import_rows VALUES($1,$2,$3,$4)',[BATCH,barcode,n,JSON.stringify({width:'1000',height:'500',thickness:'18',imageFileName:`TEST${n}.BMP`})]);
 await db.query('INSERT INTO public.pcp_piece_images VALUES($1,$2,$3)',[BATCH,`TEST${n}.BMP`,JSON.stringify({status:n===2?'pending':'reviewed',sides:['top','left'],horizontal_axis:0,horizontal_mm:1000,vertical_mm:500,meters_per_piece:1.5})]);
 return {piece,state:snapshot(piece,route,before)};
}
async function addDecision(importId,record,{admin=false,prefix=record.state.route_steps,result='externally_completed',context,before=record.state,after={...record.state,completed_steps:record.state.route_steps},processed=true}={}) {
 const ctx=context??(admin?{unit_identity_proven:true,admin_metric_eligible:true,source_kind:'admin_confirmation'}:{});
 const decision=(await db.query("INSERT INTO private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context,processed_at) VALUES($1,$2,$2,$3,'complete',$4,$5,$6,$7,$8,(SELECT CASE WHEN source_kind='admin_confirmation' THEN completed_at ELSE NULL END FROM private.external_packaging_imports WHERE id=$1)) RETURNING id",[importId,record.piece,processed,result,JSON.stringify(before),JSON.stringify(after),prefix,JSON.stringify(ctx)])).rows[0].id;
 for (const step of prefix) await db.query('INSERT INTO private.external_packaging_evidence VALUES($1,$2,$3,$4)',[importId,record.piece,step,!admin&&step==='packaging']);
 return decision;
}
const pieceEntries=result=>result.entries.filter(entry=>entry.metric_unit==='pieces');
const count=result=>pieceEntries(result).reduce((total,entry)=>total+entry.produced,0);

try {
 await db.query(`INSERT INTO public.profiles VALUES($1,'admin',true,'{}'),($2,'user',true,'{"view_dashboards":true}'),($3,'user',true,'{"view_dashboards":true}'),($4,'user',true,'{"view_dashboards":false}'),($5,'user',false,'{"view_dashboards":true}'),($6,'user',true,'{"view_dashboards":true}')`,[ROOT,OP,CUT,DENIED,INACTIVE,FOREIGN]);
 for(const [n,code,name] of [[100,'cut','Corte'],[101,'edge','Bordo'],[102,'packaging','Embalagem'],[103,'shipping','Expedição'],[104,'special_pivot','Marcenaria']]){
  await db.query('INSERT INTO public.cells VALUES($1,$2)',[id(n),name]);await db.query('INSERT INTO public.routing_steps VALUES($1,$2,true)',[code,id(n)]);
 }
 for(const uid of [ROOT,OP,CUT,DENIED,INACTIVE]) for(const cell of uid===CUT?['Corte']:['Corte','Bordo','Embalagem','Expedição','Marcenaria']) await db.query('INSERT INTO private.grants VALUES($1,$2,$3,$4)',[uid,SECTOR,LOT,cell]);
 await db.query('INSERT INTO private.grants VALUES($1,$2,$3,$4)',[FOREIGN,OTHER,id(31),'Corte']);
 await db.query("INSERT INTO public.promob_import_batches VALUES($1,'TEST-15921')",[BATCH]);await ownResource('promob_import_batches',BATCH);
 await db.query("INSERT INTO public.production_lots VALUES($1,$2,'TEST-ORDER',$3,$3)",[LOT,BATCH,id(200)]);await ownResource('production_lots',LOT);
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,state,completed_at) VALUES($1,$2,$3,'completed','2026-10-18T02:30:00Z')",[IMPORT,BATCH,SECTOR]);
 const records=[];
 for(let n=1;n<=3;n++){const record=await addPiece(n,undefined,n===3?['cut']:[]);records.push(record);await addDecision(IMPORT,record);}
 same(await scalar('SELECT source_kind value FROM private.external_packaging_imports WHERE id=$1',[IMPORT]),'official_csv','legacy/default imports retain official CSV provenance');
 const procedureBefore=await proc('private.dashboard_external_completion_metrics_v1(date,date)'),wrapperBefore=await proc('public.get_dashboard_external_completion_metrics_v1(date,date)');
 same(await hash('private.dashboard_external_completion_metrics_v1(date,date)'),contract.beforeBody,'baseline is the actual shipped ce0 function');
 const sourceFacts=await facts();
 const expectedByActor=new Map();
 for(const uid of [ROOT,OP,CUT]){await actor(uid);expectedByActor.set(uid,await allPeriods());}
 await own();
 for(const mutation of [
  'GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_metrics_v1(date,date) TO anon',
  'GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) TO anon',
  "ALTER FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) SET search_path=public",
  'ALTER FUNCTION private.dashboard_external_completion_metrics_v1(date,date) PARALLEL SAFE',
  "ALTER FUNCTION private.dashboard_external_completion_metrics_v1(date,date) SET statement_timeout='19s'",
  'GRANT SELECT ON private.external_completion_decision_projections TO authenticated',
  'ALTER TABLE private.external_packaging_decisions DISABLE TRIGGER external_completion_decision_projection_refresh',
  'ALTER TABLE private.external_completion_decision_projections DROP CONSTRAINT external_completion_decision_projections_decision_id_fkey',
  'ALTER TABLE private.external_packaging_imports ALTER COLUMN source_kind DROP DEFAULT',
  'ALTER TABLE private.external_packaging_imports ALTER COLUMN source_kind DROP NOT NULL',
  'ALTER TABLE private.external_packaging_imports DROP CONSTRAINT external_packaging_imports_source_kind_check',
 ])await tx(async()=>{await db.exec(mutation);await assert.rejects(db.exec(nested(migration)),e=>e.message.includes('ADMIN_COMPLETION_METRICS_'));checks++;});
 await db.exec(migration);
 same(await hash('private.dashboard_external_completion_metrics_v1(date,date)'),contract.afterBody,'new migration installs the exact reviewed body');
 same(await proc('private.dashboard_external_completion_metrics_v1(date,date)'),procedureBefore,'full pg_proc metadata/owner/ACL/config stays identical');
 same(await proc('public.get_dashboard_external_completion_metrics_v1(date,date)'),wrapperBefore,'public wrapper metadata is untouched');
 same(await facts(),sourceFacts,'migration changes no business, evidence, readings, manual or derived rows');
 for(const uid of [ROOT,OP,CUT]){await actor(uid);same(await allPeriods(),expectedByActor.get(uid),'CSV-only JSON is integral and identical in six periods for this profile');}
 await own();
 await tx(async()=>{await assert.rejects(db.exec(nested(migration)),e=>e.message.includes('ADMIN_COMPLETION_METRICS_RPC_SOURCE_CHANGED'));checks++;});
 // Before any admin ledger exists, rollback restores ce0 byte for byte and can be reapplied.
 await db.exec(rollback);
 same(await hash('private.dashboard_external_completion_metrics_v1(date,date)'),contract.beforeBody,'unused feature rollback restores actual ce0');
 for(const uid of [ROOT,OP,CUT]){await actor(uid);same(await allPeriods(),expectedByActor.get(uid),'unused rollback preserves all six complete CSV-only period outputs');}
 await own();same(await facts(),sourceFacts,'unused rollback does not remove or change any facts');
 await db.exec(migration);
 // Independent admin work is visible to operational readers in their existing scope.
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,state,completed_at,source_kind,confirmed_at) VALUES($1,$2,$3,'completed','2026-10-18T02:40:00Z','admin_confirmation','2026-10-18T02:39:00Z')",[ADMIN,BATCH,SECTOR]);
 const adminPiece=await addPiece(4,['cut','edge','packaging','shipping','special_pivot']);const adminDecision=await addDecision(ADMIN,adminPiece,{admin:true});
 await actor();const mixed=await rpc();await own();
 same(mixed.source,'mixed_external_completion','mixed top-level source is explicit');
 same(mixed.source_breakdown.map(value=>value.source),['admin_production_confirmation','official_missing_csv'],'separate source summary blocks are emitted');
 same(mixed.source_breakdown[0].additive_piece_stage_operations,5,'admin includes every mapped programmed stage, shipping and special included');
 same(mixed.source_breakdown[0].proven_piece_stage_operations,0,'admin declaration proves no physical collector event');
 same(mixed.source_breakdown[0].inferred_piece_stage_operations,5,'admin operations are explicit inferred completion evidence');
 same(count(mixed),13,'eight existing CSV operations plus five admin operations');
 ok(mixed.warnings[0].includes('administrativas')&&mixed.warnings[0].includes('não representam coleta ou OEE'),'mixed date warning identifies declaration time and excludes OEE');
 const adminEntries=mixed.entries.filter(entry=>entry.source==='admin_production_confirmation');
 same(new Set(adminEntries.filter(entry=>entry.metric_unit==='pieces').map(entry=>entry.process_step)),new Set(['cut','edge','packaging','shipping','special_pivot']),'admin route remains mapped without a packaging-only restriction');
 ok(adminEntries.every(entry=>entry.id.startsWith('external/admin/')&&entry.source_kind==='admin_confirmation'&&entry.entry_mode==='external_completion'&&entry.shift===null),'admin rows carry a distinct source, identifier and absent shift');
 ok(adminEntries.every(entry=>entry.date==='2026-10-17'&&entry.hour==='23:00'&&entry.date_basis==='administrative_piece_processed_at'),'admin time is audited per-piece application time in São Paulo, never fabrication time');
 same(mixed.cutting.filter(entry=>entry.source==='admin_production_confirmation').map(entry=>[entry.source_kind,entry.area_m2,entry.sheet_equivalents]),[['admin_confirmation',0.5,0.25]],'admin cutting follows the unchanged dimensional and sheet-equivalent contract');
 same(adminEntries.filter(entry=>entry.metric_unit==='meters').map(entry=>entry.produced),[1.5],'admin B1 requires the same validated drawing and matching dimensions');
 same(mixed.coverage.proven_piece_stage_operations,3,'existing CSV proof flags remain unchanged');
 for(const uid of [OP,CUT]){await actor(uid);const value=await rpc();ok(pieceEntries(value).filter(entry=>entry.source==='admin_production_confirmation').every(entry=>uid!==CUT||entry.cell==='Corte'),'operational and cell-limited readers retain existing visibility');}
 await own();
 // Committed chunks keep their per-piece clock through interruption and finalization.
 for(const state of ['applying','stopped','completed'])await tx(async()=>{
  await db.query('UPDATE private.external_packaging_imports SET state=$1,completed_at=NULL WHERE id=$2',[state,ADMIN]);
  await actor();same(await rpc(),mixed,'admin application facts remain identical through applying/stopped/completed, independent of final job time');
 });
 for(const mutation of [
  "UPDATE private.external_packaging_imports SET state='preview' WHERE id=$1",
  "UPDATE private.external_packaging_imports SET confirmed_at=NULL WHERE id=$1",
  "UPDATE private.external_packaging_imports SET state='cancelled' WHERE id=$1",
  "UPDATE private.external_packaging_decisions SET processed_at=NULL WHERE import_id=$1",
  "UPDATE private.external_packaging_decisions SET processed_at='2026-10-19T03:00Z' WHERE import_id=$1",
 ])await tx(async()=>{
  await db.query(mutation,[ADMIN]);await actor();same(count(await rpc()),8,'previews, unconfirmed jobs, missing clock and later unapplied-period work contribute no admin operations');
 });
 await tx(async()=>{
  await db.query("UPDATE private.external_packaging_imports SET state='applying',completed_at=NULL WHERE id=$1",[ADMIN]);
  await db.query("UPDATE private.external_packaging_decisions SET processed_at='2026-10-18T02:59:00Z' WHERE import_id=$1",[ADMIN]);
  await actor();const previousDay=await rpc(),nextDay=await rpc('2026-10-18');
  same(count(previousDay),13,'application before São Paulo midnight belongs to the previous day');
  same(count(nextDay),0,'a pending job does not fabricate next-day operations');
  await own();await db.query("UPDATE private.external_packaging_imports SET state='completed',completed_at='2026-10-18T03:05:00Z' WHERE id=$1",[ADMIN]);
  await actor();same(await rpc(),previousDay,'completing across midnight never moves committed application volume between days');
  same(await rpc('2026-10-18'),nextDay,'cross-midnight finalization does not change the following day');
  ok(previousDay.entries.filter(e=>e.source==='admin_production_confirmation').every(e=>e.date_basis==='administrative_piece_processed_at'),'per-entry date basis is stable');
  ok(previousDay.cutting.filter(e=>e.source==='admin_production_confirmation').every(e=>e.date_basis==='administrative_piece_processed_at'),'cutting date basis is stable');
  same(previousDay.source_breakdown[0].date_basis,'administrative_piece_processed_at','source metadata carries the per-piece date basis');
 });
 await tx(async()=>{
  const other=await addPiece(5,['cut','packaging']);const decision=await addDecision(ADMIN,other,{admin:true});
  await db.query("UPDATE private.external_packaging_imports SET state='applying',completed_at=NULL WHERE id=$1",[ADMIN]);
  await db.query("UPDATE private.external_packaging_decisions SET processed_at='2026-10-18T03:00:00Z' WHERE id=$1",[decision]);
  await actor();same(count(await rpc()),13,'earlier committed pieces remain on their original day');
  const next=await rpc('2026-10-18');same(count(next),2,'separate chunks use their individual timestamps at the next-day boundary');
  same(next.date_basis,'administrative_piece_processed_at','admin-only metadata uses the same event clock');
  ok(next.entries.every(e=>e.date==='2026-10-18'&&e.hour==='00:00'),'boundary inclusion is exact in São Paulo');
 });
 const stableFacts=await facts();
 await actor();await allPeriods();await own();same(await facts(),stableFacts,'read-only admin metrics never fabricate facts or mutate cached audit state');
 // Ready cache and exact original fallback must agree for admin as well as CSV.
 for(const mutation of [
  'DELETE FROM private.external_completion_decision_projections',
  "UPDATE private.external_completion_decision_projections SET metadata_ready=false,audit_ready=false,route_prefix=NULL,match_context=NULL",
  "UPDATE private.external_completion_decision_projections SET audit_ready=false,audit_valid=false,audit_before_steps=ARRAY['bad']",
 ])await tx(async()=>{await db.exec(mutation);await actor();same(await rpc(),mixed,'cache missing/not-ready uses authoritative snapshots without changing outputs');});
 const baseAdminOps=()=>mixed.source_breakdown[0].additive_piece_stage_operations;
 for(const [mutation,expected] of [
  ["UPDATE private.external_packaging_decisions SET match_context=match_context-'admin_metric_eligible' WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET match_context=jsonb_set(match_context,'{admin_metric_eligible}','false') WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET match_context=jsonb_set(match_context,'{source_kind}','\"official_csv\"') WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET result='admin_closed' WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET processed=false WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET root_piece_id=NULL WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET after_state=jsonb_set(after_state,'{lot_id}','null') WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET route_prefix=ARRAY['cut','edge','packaging'] WHERE id=$1",0],
  ["UPDATE private.external_packaging_decisions SET apply_before_state=apply_before_state-'completed_steps' WHERE id=$1",0],
 ])await tx(async()=>{await db.query(mutation,[adminDecision]);await actor();const value=await rpc();same(pieceEntries(value).filter(entry=>entry.source==='admin_production_confirmation').reduce((total,entry)=>total+entry.produced,0),expected,'admin eligibility, full raw route, identity and snapshot gates remain mandatory');});
 same(baseAdminOps(),5,'guard scenarios leave the committed baseline intact');
 await tx(async()=>{await db.query("UPDATE private.external_packaging_evidence SET proven=true WHERE import_id=$1 AND step_code='shipping'",[ADMIN]);await actor();const value=await rpc();same(value.source_breakdown[0].proven_piece_stage_operations,0,'admin proven=true evidence cannot claim proof');same(value.source_breakdown[0].additive_piece_stage_operations,4,'an inconsistent evidence row is excluded');});
 await tx(async()=>{await db.query("UPDATE private.external_packaging_imports SET source_kind='official_csv' WHERE id=$1",[ADMIN]);await actor();same(count(await rpc()),8,'spoofed admin match_context cannot bypass CSV shipping and terminal-packaging rules');});
 // Legacy fallback is derived from raw boolean flags, with the original route left untouched.
 const fallbackContext={unit_identity_proven:true,admin_metric_eligible:true,source_kind:'admin_confirmation',admin_fallback_route:true};
 async function fallbackScenario({route=[],flags={requires_cut:true,requires_packaging:true},afterFlags=flags,prefix=['cut','packaging'],context=fallbackContext,alterBefore,alterAfter}={}) {
  const record=await addPiece(6,route);const before={...record.state,...flags},after={...record.state,...afterFlags,completed_steps:prefix};
  if(alterBefore)alterBefore(before);if(alterAfter)alterAfter(after);
  const decision=await addDecision(ADMIN,record,{admin:true,prefix,context,before,after});
  await actor();const value=await rpc();await own();return {value,decision};
 }
 for(const route of [[],null])await tx(async()=>{
  const {value}=await fallbackScenario({route});same(count(value),15,'empty/NULL raw route uses only its two explicit true flags');
  same(value.source_breakdown[0].additive_piece_stage_operations,7,'fallback remains an administrative source');
  same(await scalar("SELECT apply_before_state->'route_steps' value FROM private.external_packaging_decisions WHERE piece_id=$1 AND import_id=$2",[id(306),ADMIN]),route,'fallback does not rewrite the original raw route');
  for(const mutation of ['DELETE FROM private.external_completion_decision_projections',"UPDATE private.external_completion_decision_projections SET audit_ready=false",'UPDATE private.external_completion_decision_projections SET metadata_ready=false,audit_ready=false']){
   await db.exec(mutation);await actor();same(await rpc(),value,'admin fallback is identical through ready, missing and unready cache paths');await own();
  }
 });
 for(const [flags,prefix,additional] of [
  [{requires_cut:true,requires_edge:false,requires_packaging:true},['cut','packaging'],2],
  [{requires_cut:null,requires_packaging:true},['packaging'],1],
  [{requires_cut:false,requires_packaging:false},[],0],
  [{},[],0],
  [{requires_cut:'true',requires_packaging:true},['packaging'],1],
  [{requires_cut:1,requires_packaging:true},['packaging'],1],
  [{requires_cut:true,requires_packaging:null},['cut'],1],
 ])await tx(async()=>{const {value}=await fallbackScenario({flags,prefix});same(count(value),13+additional,'fallback accepts exactly JSON boolean true; NULL/missing/false/string/numeric flags never imply a stage');});
 for(const config of [
  {context:{...fallbackContext,admin_fallback_route:false}},
  {context:{...fallbackContext,admin_metric_eligible:false}},
  {prefix:['packaging','cut']},
  {prefix:['cut']},
  {prefix:['cut','packaging','shipping']},
  {afterFlags:{requires_cut:false,requires_packaging:true}},
  {alterAfter:after=>{after.route_steps=['cut','packaging'];}},
  {alterBefore:before=>{delete before.route_steps;},alterAfter:after=>{delete after.route_steps;}},
  {alterAfter:after=>{after.id=id(999);}},
  {alterAfter:after=>{after.lot_id=id(999);}},
  {alterAfter:after=>{after.pcp_import_batch_id=id(999);}},
  {alterBefore:before=>{before.completed_steps=null;}},
  {alterAfter:after=>{after.completed_steps={};}},
 ])await tx(async()=>{const {value}=await fallbackScenario(config);same(count(value),13,'fallback rejects wrong flag, order, partial prefix, shape, identity, parent or route/flag mutation');});
 await tx(async()=>{const {value}=await fallbackScenario({flags:{requires_cut:true,requires_packaging:true},alterBefore:before=>{before.completed_steps=['cut'];}});same(count(value),14,'already completed fallback stage remains excluded from additive volume');});
 await tx(async()=>{const {decision}=await fallbackScenario();await db.query('UPDATE private.external_packaging_decisions SET root_piece_id=$1 WHERE id=$2',[id(999),decision]);await actor();same(count(await rpc()),13,'fallback still requires the authorized original root');});
 await tx(async()=>{
  for(const [n,code,name] of [[105,'cnc','Usinagem'],[106,'joinery','Marcenaria especial'],[107,'separation','Separação']]){
   await db.query('INSERT INTO public.cells VALUES($1,$2)',[id(n),name]);await db.query('INSERT INTO public.routing_steps VALUES($1,$2,true)',[code,id(n)]);await db.query('INSERT INTO private.grants VALUES($1,$2,$3,$4)',[ROOT,SECTOR,LOT,name]);
  }
  const flags={requires_cut:true,requires_edge:true,requires_cnc:true,requires_joinery:null,manual_joinery:true,requires_separation:true,requires_packaging:true};
  const {value}=await fallbackScenario({flags,prefix:['cut','edge','cnc','joinery','separation','packaging']});
  same(count(value),19,'all six fallback flags preserve canonical order; manual joinery true includes joinery despite NULL requires_joinery');
  same(value.source_breakdown[0].proven_piece_stage_operations,0,'full legacy fallback never implies collector proof');
 });
 for(const field of ['requires_cut','requires_edge','requires_cnc','requires_joinery','manual_joinery','requires_separation','requires_packaging'])await tx(async()=>{const {value}=await fallbackScenario({afterFlags:{requires_cut:true,requires_packaging:true,[field]:false}});same(count(value),13,'every fallback flag must remain unchanged across the audit snapshot');});
 await tx(async()=>{await db.query("UPDATE private.external_packaging_decisions SET apply_before_state=jsonb_set(apply_before_state,'{width}','999') WHERE id=$1",[adminDecision]);await actor();const value=await rpc();same(value.entries.filter(entry=>entry.source==='admin_production_confirmation'&&entry.metric_unit==='meters'),[],'admin B1 cannot be inferred from mismatched drawing dimensions');ok(value.warnings.some(warning=>warning.includes('sem B1 comprovado')),'unknown administrative B1 remains an explicit warning');});
 await tx(async()=>{await db.query("UPDATE private.external_packaging_decisions SET apply_before_state=jsonb_set(apply_before_state,'{material}','null') WHERE id=$1",[adminDecision]);await actor();const value=await rpc();same(value.cutting.filter(entry=>entry.source==='admin_production_confirmation').map(entry=>[entry.area_m2,entry.sheet_equivalents,entry.measurement_complete]),[[null,null,false]],'admin area and sheet equivalence stay unknown without physical material evidence');});

 await tx(async()=>{const {decision}=await fallbackScenario();await db.query("UPDATE private.external_packaging_imports SET source_kind='official_csv' WHERE id=$1",[ADMIN]);await actor();same(count(await rpc()),8,'CSV cannot invoke the admin-only raw-flag fallback');await own();ok(decision>0,'fallback decision remains audited even while excluded');});
 // First-completion dedup stays shared across sources, not partitioned by source kind.
 await tx(async()=>{await addDecision(ADMIN,records[0],{admin:true});await actor();const value=await rpc();same(count(value),count(mixed),'later admin evidence does not repeat a CSV piece-stage');same(value.source_breakdown[0].additive_piece_stage_operations,5,'overlap is not shifted to a new administrative bucket');});
 await tx(async()=>{await db.query("UPDATE private.external_packaging_imports SET completed_at='2026-10-18T02:20:00Z' WHERE id=$1",[ADMIN]);await db.query("UPDATE private.external_packaging_decisions SET processed_at='2026-10-18T02:20:00Z' WHERE import_id=$1",[ADMIN]);await addDecision(ADMIN,records[0],{admin:true});await actor();const value=await rpc();same(count(value),count(mixed),'earlier admin evidence wins first completion without counting both sources');same(value.source_breakdown[0].additive_piece_stage_operations,8,'first admin evidence retains its true provenance');same(value.source_breakdown[1].additive_piece_stage_operations,5,'subsequent CSV excludes the same three stages');});
 await tx(async()=>{await db.query("UPDATE private.external_packaging_imports SET completed_at='2026-09-30T15:00:00Z' WHERE id=$1",[ADMIN]);await db.query("UPDATE private.external_packaging_decisions SET processed_at='2026-09-30T15:00:00Z' WHERE import_id=$1",[ADMIN]);await addDecision(ADMIN,records[0],{admin:true});await actor();const value=await rpc();same(count(value),5,'earlier source outside the selected period still prevents duplicate later CSV completion');same(value.source,'official_missing_csv','outside-period admin does not relabel the current CSV-only JSON');});
 for(const reading of ['cut','bordo'])await tx(async()=>{await db.query("INSERT INTO public.production_stage_readings VALUES($1,'approved',$2)",[adminPiece.piece,reading]);await actor();const value=await rpc();same(count(value),12,'approved physical readings win the shared additive overlap gate');});
 await tx(async()=>{await db.query("INSERT INTO public.production_entries(lot_id,approval_status,is_manual,produced,step_code) VALUES($1,'valid',true,1,'shipping')",[LOT]);await actor();const value=await rpc();same(count(value),12,'manual production excludes possibly overlapping admin operations');ok(value.warnings.some(warning=>warning.includes('manuais')),'manual ambiguity stays visible');});
 await tx(async()=>{await db.query("INSERT INTO public.lot_step_events VALUES($1,'finish',1,'special_pivot')",[LOT]);await actor();same(count(await rpc()),12,'manual lot completion also excludes the admin special stage');});
 await tx(async()=>{const missing=await addPiece(5,['cut','packaging','unmapped_custom']);await addDecision(ADMIN,missing,{admin:true});await actor();const value=await rpc();same(count(value),15,'only two mapped stages are additive; no synthetic custom cell is created');same(value.coverage.unmapped_stage_operations,1,'unmapped admin stages are counted explicitly for global-cell readers');ok(value.warnings.some(warning=>warning.includes('sem célula inequívoca')),'missing catalog/cell mapping remains an explicit warning');});
 await tx(async()=>{await db.query("INSERT INTO public.routing_steps VALUES('special_pivot',$1,true)",[id(100)]);await actor();const value=await rpc();same(count(value),12,'an ambiguous catalog mapping is excluded instead of inventing a cell');same(value.coverage.unmapped_stage_operations,1,'ambiguous special stage appears in unmapped coverage');});
 await tx(async()=>{await db.query("UPDATE public.routing_steps SET active=false WHERE code='shipping'");await actor();same(count(await rpc()),12,'catalog changes remain live with a ready audit cache');});
 await tx(async()=>{await db.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces' AND resource_id=$2",[OTHER,adminPiece.piece]);await actor();same(count(await rpc()),8,'live piece ownership rejects a foreign-sector cached decision');});
 await tx(async()=>{await db.query('DELETE FROM private.grants WHERE profile_id=$1 AND lot_id=$2',[OP,LOT]);await actor(OP);await denied(rpc());});
 for(const [uid,sector,role] of [[DENIED,SECTOR,'authenticated'],[INACTIVE,SECTOR,'authenticated'],[ROOT,OTHER,'authenticated'],[FOREIGN,SECTOR,'authenticated'],[null,SECTOR,'anon'],[ROOT,SECTOR,'service_role']]){await actor(uid,sector,role);await denied(rpc());}
 await actor(FOREIGN,OTHER);same((await rpc()).entries,[],'foreign authorized sector cannot see this batch');await own();
 for(const role of ['anon','authenticated','service_role']){
  same(await scalar("SELECT has_table_privilege($1,'private.external_completion_decision_projections','SELECT,INSERT,UPDATE,DELETE') value",[role]),false,'cache exposes no API grants');
  same(await scalar("SELECT has_function_privilege($1,'private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)','EXECUTE') value",[role]),false,'audit helper exposes no API grants');
 }
 // The original ce0 would mislabel inferred admin stages as CSV: preserve the ledger and fail closed.
 const finalFacts=await facts();
 for(const state of ['preview','applying','completed','stopped'])await tx(async()=>{
  await db.query('UPDATE private.external_packaging_imports SET state=$1 WHERE id=$2',[state,ADMIN]);
  const before=await facts();
  await assert.rejects(db.exec(nested(rollback)),error=>error.message.includes('ADMIN_COMPLETION_METRICS_ROLLBACK_HAS_ADMIN_JOBS'));checks++;
  // A failed DO aborts this transaction; outer tx rolls it back without removing audit records.
  ok(before.imports.some(value=>value.source_kind==='admin_confirmation'),'every admin ledger state protects provenance during rollback');
 });
 same(await hash('private.dashboard_external_completion_metrics_v1(date,date)'),contract.afterBody,'used feature rollback leaves the current reviewed function installed');
 same(await proc('private.dashboard_external_completion_metrics_v1(date,date)'),procedureBefore,'blocked rollback preserves all function metadata');
 same(await proc('public.get_dashboard_external_completion_metrics_v1(date,date)'),wrapperBefore,'blocked rollback leaves wrapper intact');
 same(await facts(),finalFacts,'blocked rollback never removes audited business/evidence/cache facts');
 if(batchComparison)console.log(JSON.stringify({suite:'dashboard-batch-comparison',...batchComparison.stats,status:'PASS'}));
 console.log(JSON.stringify({suite:'admin-completion-metrics',checks,status:'PASS',beforeBody:contract.beforeBody,afterBody:contract.afterBody,synthetic:true}));
} finally {await db.close();}

await testInterruptedEngineMetrics();
