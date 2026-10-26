import { buildManualReportText, REPORT_SHIFTS, rowTotal } from './manualDailyReport.js';
const key = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const cellKey = value => ({seccionadora:'corte',coladeira:'bordo',borda:'bordo',usinagem:'usinagemcnc'})[key(value)] || key(value);
export const MANUAL_DELIVERY_VERSION = 'manual-report-positive-v1';
export function recordedProductionQuantity(entry) {
 const unit=String(entry.metric_unit || entry.unit_of_measure || 'pieces').toLowerCase();
 const value=entry.realized_quantity ?? (['meters','meter','metros'].includes(unit)?entry.edge_meters:['sheets','sheet','chapas'].includes(unit)?entry.sheet_count:['covers','cover','capas'].includes(unit)?entry.covers_quantity:entry.pieces_quantity) ?? entry.produced;
 return Number.isFinite(Number(value))?Number(value):0;
}

// Public delivery contains production facts and aggregate absence counts only.
// Build each recipient's document before freezing it; never retain another
// cell's fields, free notes, custom messages, names or individual reasons.
export function manualDeliveryDocument(snapshot, saved, cells = []) {
 const shifts = snapshot.filters.shifts;
 const allowed = snapshot.filters.cells.length ? snapshot.filters.cells : cells.filter(c=>c.active!==false).map(c=>c.name);
 const fullScope = cells.filter(c=>c.active!==false).every(c=>allowed.includes(c.name));
 const cellFor = row => cells.find(c=>c.id===row.cell_id)?.name || allowed.find(name=>(row.cellAliases || []).some(alias=>cellKey(alias)===cellKey(name)));
 const source = snapshot.period.mode==='closed_shift' ? null : saved?.report;
 const rows = [];
 const deducted = new Map();
 for (const original of source?.rows || []) {
  const cell = cellFor(original);
  if (cell ? !allowed.includes(cell) : !fullScope) continue;
  const values = Object.fromEntries(shifts.filter(s=>Number(original.values?.[s])>0).map(s=>[s,String(original.values[s])]));
  const total = Object.values(values).reduce((sum,value)=>sum+Number(value),0);
  if (!(total>0)) continue;
  const row = { key:original.key,label:original.label,section:original.section,kind:original.kind,unit:original.unit,cell_id:original.cell_id,values,total:String(total) };
  rows.push(row);
  if (cell && ['production','product'].includes(row.kind)) for (const [shift,value] of Object.entries(values)) {
   const id=JSON.stringify([cell,row.unit,shift]);deducted.set(id,(deducted.get(id)||0)+Number(value));
  }
 }
 for (const cell of snapshot.summary.matrixByCell || []) {
  if (!allowed.includes(cell.cell)) continue;
  const values={};
  for (const shift of shifts) {
   const amount=Number(cell.shifts[shift]?.realized || 0), id=JSON.stringify([cell.cell,cell.metric_unit,shift]);
   const manual=deducted.get(id)||0; deducted.delete(id);
   if (manual-amount>.001) throw new Error('REPORT_MANUAL_SOURCE_CHANGED');
   const remainder=amount-manual;
   if (remainder>.001) values[shift]=String(remainder);
  }
  const total=Object.values(values).reduce((sum,value)=>sum+Number(value),0);
  if (total>0) rows.push({key:`canonical-${cell.cell}-${cell.metric_unit}`,section:cell.cell,label:source?`${cell.cell} · demais apontamentos`:cell.cell,kind:'production',unit:cell.metric_unit,values,total:String(total)});
 }
 if ([...deducted.values()].some(value=>value>.001)) throw new Error('REPORT_MANUAL_SOURCE_CHANGED');
 const absences=(source?.absences || []).filter(item=>shifts.includes(item.shift) && allowed.some(name=>cellKey(name)===cellKey(item.cell_name))).map(item=>({cell_name:item.cell_name,shift:item.shift,count:item.count}));
 return {date:snapshot.productiveDate,shift:shifts[0] || REPORT_SHIFTS[0],supervisors:Object.fromEntries(shifts.filter(s=>source?.supervisors?.[s]?.trim()).map(s=>[s,source.supervisors[s]])),rows,absences,
  ...(fullScope && source ? {evidencePattern:source.evidencePattern,atrLots:source.atrLots}:{}),
 };
}
export async function fetchManualDeliverySource(client, period) {
 if (period.mode==='closed_shift') return null;
 const result=await client.rpc('telegram_manual_report_v1',{p_date:period.date});
 if (result.error) throw new Error('REPORT_MANUAL_SOURCE_UNAVAILABLE');
 return result.data;
}
export function attachManualDeliveryMessage(snapshot, saved, cells) {
 const document=manualDeliveryDocument(snapshot,saved,cells);
 const text=buildManualReportText(document,{sectorName:snapshot.sector.name,messageMode:snapshot.filters.shifts.length===1?'shift':'day',absenceSummaryOnly:true});
 return {...snapshot,messageFormat:MANUAL_DELIVERY_VERSION,manualDocument:document,manualMessageText:text,
  // Freeze cosmetic choices without changing the identity of accepted reports.
  deliveryPresentation:{textFooter:false,photoCaption:false},
  manualSource:saved?{id:saved.id,revision:saved.revision,updated_at:saved.updated_at}:null,
  hasRecordedProduction:document.rows.some(row=>rowTotal(row)>0)};
}
