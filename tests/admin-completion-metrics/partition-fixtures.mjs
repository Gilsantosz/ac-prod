// Synthetic HTTP fixtures. Actual calculation equivalence is tested against SQL separately.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DASHBOARD_BATCH_CONTRACT} from '../../src/lib/dashboardExternalCompletionPartitions.mjs';
const template=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/dashboard-audit-empty.json'),'utf8'));
const digest=value=>createHash('sha256').update(String(value)).digest('hex');
export const TEST_BATCH_A='31000000-0000-4000-8000-000000000001';
export const TEST_BATCH_B='31000000-0000-4000-8000-000000000002';
export const TEST_SECTOR='41000000-0000-4000-8000-000000000001';
const sourceKeys=['additive_piece_stage_operations','distinct_physical_pieces','source_import_count','proven_piece_stage_operations','inferred_piece_stage_operations'];
const adminWarning='Confirmações administrativas usam a data e hora auditadas de aplicação de cada peça, inclusive quando a declaração é interrompida. Esses registros não informam fabricação, turno ou duração produtiva e não representam coleta ou OEE.';
const conditionalWarnings={edge_unmeasured_pieces:'Há peças de Bordo sem B1 comprovado; sua metragem permanece desconhecida.',ambiguous_manual_pieces:'Volumes manuais possivelmente sobrepostos foram excluídos da soma aditiva.',unmapped_stage_operations:'Etapas sem célula inequívoca foram excluídas da soma aditiva.'};
export function emptyMetrics(from='2026-10-01',to='2026-10-30') {return {...structuredClone(template),from,to};}
export function batchManifest({from='2026-10-01',to='2026-10-30',sectorId=TEST_SECTOR,batchIds=[TEST_BATCH_A],revision='stable'}={}){
 return {version:2,contract:DASHBOARD_BATCH_CONTRACT,ordering:'unicode-codepoint/1',from,to,sector_id:sectorId,
  source_snapshot:digest(revision),batches:batchIds.map(id=>({id,scope:digest(`${sectorId}/${from}/${to}/${id}`)})),empty:emptyMetrics(from,to)};
}
export function singleSourceMetrics({from='2026-10-01',to='2026-10-30',batchId=TEST_BATCH_A,sectorId=TEST_SECTOR,entries=[],cutting=[],coverage={},admin=false}={}){
 const result=emptyMetrics(from,to);
 result.entries=entries.map(row=>({...row,batch_id:batchId,sector_id:sectorId}));
 result.cutting=cutting.map(row=>({...row,batch_id:batchId}));
 const pieces=result.entries.filter(row=>row.metric_unit==='pieces');
 const total=pieces.reduce((sum,row)=>sum+row.produced,0);
 Object.assign(result.coverage,{additive_piece_stage_operations:total,distinct_physical_pieces:total,
  source_import_count:total?1:0,inferred_piece_stage_operations:total,
  cut_pieces:pieces.filter(row=>row.process_step==='cut').reduce((sum,row)=>sum+row.produced,0),
  edge_pieces:pieces.filter(row=>row.process_step==='edge').reduce((sum,row)=>sum+row.produced,0)},coverage);
 result.warnings=[admin?adminWarning:template.warnings[0],template.warnings[1],...Object.entries(conditionalWarnings).filter(([key])=>result.coverage[key]>0).map(([,value])=>value)];
 if(admin){result.source='admin_production_confirmation';result.date_basis='administrative_piece_processed_at';
  result.source_breakdown=[{source:'admin_production_confirmation',source_kind:'admin_confirmation',date_basis:'administrative_piece_processed_at',...Object.fromEntries(sourceKeys.map(key=>[key,result.coverage[key]]))}];}
 return result;
}
export function batchPart(manifest,batchId,metrics,{observedSources,decimal}={}){
 const sources=observedSources??(metrics.entries.length||metrics.coverage.unmapped_stage_operations? [metrics.source==='admin_production_confirmation'?'admin_confirmation':'official_csv']:[]);
 return {version:2,contract:manifest.contract,batch_id:batchId,from:manifest.from,to:manifest.to,sector_id:manifest.sector_id,
  scope_token:manifest.batches.find(batch=>batch.id===batchId)?.scope,observed_sources:sources,
  edge_meters_decimal:decimal??(metrics.coverage.edge_meters===null?null:String(metrics.coverage.edge_meters)),metrics};
}

// Isolated KPI/theme pages use no audit facts. Retain the real client and queue;
// intercept this read contract and abort every other database request.
export function emptyDashboardAuditHttpFixture(route){
 const request=route.request(),url=new URL(request.url());
 if(url.pathname==='/rest/v1/rpc/get_dashboard_external_completion_manifest_v2'&&request.method()==='POST'){
  const args=request.postDataJSON();
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(batchManifest({from:args.p_from,to:args.p_to,batchIds:[]}))});
 }
 return route.abort();
}
