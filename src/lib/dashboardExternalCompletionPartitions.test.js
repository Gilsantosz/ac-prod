import {describe,it,expect} from 'vitest';
import {assertDashboardBatchSnapshot,mergeDashboardBatchMetrics,validateDashboardBatchManifest} from './dashboardExternalCompletionPartitions.mjs';
import {batchManifest,batchPart,emptyMetrics,singleSourceMetrics,TEST_BATCH_A,TEST_BATCH_B,TEST_SECTOR} from '../../tests/admin-completion-metrics/partition-fixtures.mjs';
const row=(patch={})=>({id:'csv-a',source:'official_missing_csv',is_additive:true,date:'2026-10-18',hour:'12:00',cell:'Corte',process_step:'cut',metric_unit:'pieces',produced:3,pieces_quantity:3,...patch});
const range={from:'2026-10-01',to:'2026-10-30'};
const one=()=>{const manifest=batchManifest();const value=singleSourceMetrics({entries:[row()]});return {manifest,parts:[batchPart(manifest,TEST_BATCH_A,value)]};};
describe('montagem completa do histórico por batch',()=>{
 it('mantém o vazio real sem inventar origem ou medidas',()=>{
  const manifest=batchManifest({batchIds:[]});expect(mergeDashboardBatchMetrics(manifest,[])).toEqual(emptyMetrics());
 });
 it('confere manifesto, intervalo e setor antes das partes',()=>{
  const manifest=batchManifest();expect(validateDashboardBatchManifest(manifest,range,TEST_SECTOR)).toBe(manifest);
  expect(()=>validateDashboardBatchManifest(manifest,range,TEST_BATCH_A)).toThrow();
  manifest.batches.push({...manifest.batches[0]});expect(()=>validateDashboardBatchManifest(manifest,range,TEST_SECTOR)).toThrow();
 });
 it('soma batches disjuntos, conserva proveniência e não altera as respostas',()=>{
  const manifest=batchManifest({batchIds:[TEST_BATCH_B,TEST_BATCH_A]});
  const csv=singleSourceMetrics({entries:[row()]});
  const admin=singleSourceMetrics({batchId:TEST_BATCH_B,admin:true,entries:[row({id:'admin-b',source:'admin_production_confirmation',source_kind:'admin_confirmation',produced:2,pieces_quantity:2})]});
  const parts=[batchPart(manifest,TEST_BATCH_B,admin),batchPart(manifest,TEST_BATCH_A,csv)];const before=JSON.stringify(parts);
  const result=mergeDashboardBatchMetrics(manifest,parts);
  expect(result.coverage).toMatchObject({additive_piece_stage_operations:5,distinct_physical_pieces:5,source_import_count:2,edge_meters:null});
  expect(result.source).toBe('mixed_external_completion');expect(result.source_breakdown.map(item=>item.source_kind)).toEqual(['admin_confirmation','official_csv']);
  expect(result.entries.map(item=>item.id)).toEqual(['admin-b','csv-a']);expect(JSON.stringify(parts)).toBe(before);
 });
 it('arredonda a metragem somente depois da soma e distingue zero de desconhecido',()=>{
  const manifest=batchManifest({batchIds:[TEST_BATCH_A,TEST_BATCH_B]});
  const parts=manifest.batches.map((batch,index)=>batchPart(manifest,batch.id,singleSourceMetrics({batchId:batch.id,
   entries:[row({id:batch.id,process_step:'edge',cell:'Bordo',produced:1,pieces_quantity:1})],coverage:{edge_known_pieces:1,edge_meters:index?0.2:0.1}}),{decimal:index?'0.20':'0.10'}));
  expect(mergeDashboardBatchMetrics(manifest,parts).coverage.edge_meters).toBe(0.3);
  for(const part of parts){part.edge_meters_decimal='0.000';part.metrics.coverage.edge_meters=0;}
  expect(mergeDashboardBatchMetrics(manifest,parts).coverage.edge_meters).toBe(0);
 });
 it('descarta fonte alterada e acesso revogado em vez de aceitar leitura parcial',()=>{
  const {manifest,parts}=one();expect(()=>assertDashboardBatchSnapshot(manifest,{...manifest,source_snapshot:'f'.repeat(64)})).toThrow();
  parts[0].scope_token='f'.repeat(64);expect(()=>mergeDashboardBatchMetrics(manifest,parts)).toThrow(/acesso/);
 });
 it.each(['missing','duplicate','foreign','foreign-sector','missing-field','wrong-decimal','out-of-range','no-presence','duplicate-entry'])('rejeita montagem incompleta ou incompatível: %s',scenario=>{
  const {manifest,parts}=one();
  if(scenario==='missing')parts.pop();
  if(scenario==='duplicate')parts.push(parts[0]);
  if(scenario==='foreign')parts[0].batch_id=TEST_BATCH_B;
  if(scenario==='foreign-sector')parts[0].metrics.entries[0].sector_id=TEST_BATCH_A;
  if(scenario==='missing-field')delete parts[0].metrics.coverage.cut_pieces;
  if(scenario==='wrong-decimal')parts[0].edge_meters_decimal='0.1';
  if(scenario==='out-of-range')parts[0].metrics.entries[0].date='2026-11-01';
  if(scenario==='no-presence')parts[0].observed_sources=[];
  if(scenario==='duplicate-entry')parts[0].metrics.entries.push({...parts[0].metrics.entries[0]});
  expect(()=>mergeDashboardBatchMetrics(manifest,parts)).toThrow();
 });
});
