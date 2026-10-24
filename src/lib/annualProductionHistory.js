import {supabase} from '@/lib/supabaseClient';
import {getWorkspaceContext} from '@/lib/sectorWorkspaceRuntime.mjs';
import {normalizeDashboardProduction} from '@/lib/dashboardGoalAnalysis';
import {normalizeExternalCompletionMetrics} from '@/lib/dashboardExternalCompletion';
import {getUnitLabel} from '@/lib/productionUnitRules';
import {productionEntryOriginLabel} from '@/lib/productionOrigin';
import {createReportDefinition} from '@/lib/reports/reportDefinition';

export async function fetchAnnualProductionHistory(year,{signal,consolidate=false}={}) {
 const scope=getWorkspaceContext();
 if(!scope?.id)throw Error('Selecione um setor para consultar o histórico anual.');
 const request=supabase.rpc(consolidate?'consolidate_annual_production_history_v1':'get_annual_production_history_v1',{p_year:Number(year)});
 const {data,error}=await (signal?request.abortSignal(signal):request);
 signal?.throwIfAborted();
 const current=getWorkspaceContext();
 if(current?.id!==scope.id||current?.generation!==scope.generation)throw Error('O setor mudou durante a consulta anual.');
 if(error)throw error;
 if(data?.version!==1||data?.year!==Number(year)||data?.sector_id!==scope.id||!Array.isArray(data.registered)||!Array.isArray(data.external)||!Array.isArray(data.cutting)||!Array.isArray(data.warnings))throw Error('O servidor não confirmou o histórico anual.');
 annualProductionRows(data);
 return data;
}

export function annualProductionRows(payload) {
 if(!payload)return [];
 const external=normalizeExternalCompletionMetrics({version:1,entries:payload.external,cutting:payload.cutting,coverage:{},warnings:payload.warnings}).entries;
 const entries=[...normalizeDashboardProduction(payload.registered),...external];
 const groups=new Map();
 for(const entry of entries){
  if(!entry.date?.startsWith(String(payload.year)+'-'))throw Error('Registro fora do ano do relatório.');
  const month=entry.date.slice(0,7),unit=entry.metric_unit,cell=entry.cell;
  const source=entry.source_label||productionEntryOriginLabel(entry);
  const key=JSON.stringify([month,cell,unit,source]);
  const row=groups.get(key)||{month,cell,unit,unit_label:getUnitLabel(unit),source,quantity:0,unmeasured_pieces:0};
  row.quantity+=Number(entry.produced)||0;row.unmeasured_pieces+=Number(entry.unmeasured_pieces)||0;
  groups.set(key,row);
 }
 return [...groups.values()].sort((a,b)=>a.month.localeCompare(b.month)||a.cell.localeCompare(b.cell)||a.unit.localeCompare(b.unit)||a.source.localeCompare(b.source));
}

export function annualProductionReport(payload,generatedBy='') {
 const rows=annualProductionRows(payload);
 return createReportDefinition({id:'annual-production-history',title:'Histórico Anual de Produção — '+payload.year,
  subtitle:'Produção por mês, célula, unidade e origem. Quantidades de células diferentes representam etapas diferentes.',
  generatedBy,generatedAt:new Date().toISOString(),period:{from:payload.year+'-01-01',to:payload.year+'-12-31'},
  filters:{year:payload.year,retention:'Detalhamento: 12 meses; histórico quantitativo preservado'},
  metadata:{consolidatedAt:payload.consolidated_at,archivedRows:payload.archived_rows,notes:payload.warnings},
  tables:[{id:'annual',primary:true,columns:[{key:'month',label:'Mês',type:'text'},{key:'cell',label:'Célula',type:'text'},{key:'source',label:'Origem',type:'text'},{key:'unit_label',label:'Unidade',type:'text'},{key:'quantity',label:'Quantidade conhecida',type:'number'},{key:'unmeasured_pieces',label:'Peças sem medição',type:'integer'}],rows}]});
}
