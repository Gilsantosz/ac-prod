import { buildManualReportText, REPORT_SHIFTS, rowTotal } from './manualDailyReport.js';
const key = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const cellKey = value => ({seccionadora:'corte',coladeira:'bordo',borda:'bordo',usinagem:'usinagemcnc'})[key(value)] || key(value);
export const MANUAL_DELIVERY_VERSION = 'manual-report-positive-v1';
const absenceLabel = (value, limit = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
const absenceTypes = { falta: 'falta', parcial: 'falta parcial', afastamento: 'afastamento', ausencia: 'ausência cadastrada' };
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;

function deliveryAbsenceCell(item, allowed, cells) {
 const registry = cells.filter(cell => cell.active !== false);
 // A real identity wins over aliases, including an identity outside the scope.
 if (item.cell_id) return registry.find(cell => cell.id === item.cell_id && allowed.includes(cell.name))?.name;
 const exact = registry.find(cell => cell.name === item.cell_name);
 if (exact) return allowed.includes(exact.name) ? exact.name : undefined;
 const matches = registry.filter(cell => cellKey(cell.name) === cellKey(item.cell_name));
 return matches.length === 1 && allowed.includes(matches[0].name) ? matches[0].name : undefined;
}

function deliveryAbsences(source, saved, allowed, shifts, cells) {
 return (source?.absences || []).flatMap(item => {
  if (!shifts.includes(item.shift)) return [];
  const cell = deliveryAbsenceCell(item, allowed, cells);
  const count = Number(item.count ?? 1);
  if (!cell || !Number.isSafeInteger(count) || count < 1) return [];
  const base = { cell_name: absenceLabel(cell), shift: item.shift };
  const name = absenceLabel(item.name);
  // Individual information is accepted only from the new actor/recipient RPC.
  // The previous sector-level source remains an aggregate even if extra fields
  // are accidentally introduced upstream.
  if (saved?.absenceDetails !== true || !name || count !== 1) return [{ ...base, count }];
  const hours = Number(item.hours);
  return [{ ...base, name, type: Object.hasOwn(absenceTypes, item.type) ? item.type : 'ausencia',
   reason: absenceLabel(item.reason, 2000) || 'Motivo não informado',
   ...(item.type === 'parcial' && Number.isFinite(hours) && hours > 0 && hours <= 24 ? { hours } : {}),
   ...(validDate(item.started_on) ? { started_on: item.started_on } : {}),
   ...(validDate(item.ended_on) ? { ended_on: item.ended_on } : {}),
  }];
 });
}

function deliveryMessageText(document, options) {
 const absences = document.absences;
 if (!absences.length || absences.every(item => item.name && ['falta', 'parcial', 'afastamento'].includes(item.type) && (item.type !== 'parcial' || item.hours > 0))) {
  return buildManualReportText(document, { ...options, absenceSummaryOnly: false });
 }
 if (absences.every(item => !item.name)) return buildManualReportText(document, { ...options, absenceSummaryOnly: true });
 // The deployed manual renderer predates type "ausencia". Keep its production
 // format untouched and render this compatible absence section without calling
 // a nonexistent type label or inventing individual details for old aggregates.
 const lines = ['🔴 *ABSENTEÍSMO*'];
 for (const item of absences) {
  if (!item.name) { lines.push(`▪️ ${item.cell_name} · ${item.shift}: ${item.count} ${item.count === 1 ? 'ocorrência' : 'ocorrências'} · Detalhes individuais não informados`); continue; }
  const hours = item.type === 'parcial' && item.hours > 0 ? ` (${item.hours.toLocaleString('pt-BR')} h)` : '';
  const ending = item.ended_on ? ` · Retorno: ${item.ended_on.split('-').reverse().join('/')}` : item.type === 'afastamento' ? ' · Em andamento' : '';
  lines.push(`▪️ ${item.cell_name}: 1 ${absenceTypes[item.type]} — ${item.name} · ${item.shift}${hours} · ${item.reason}${ending}`);
 }
 const total = absences.reduce((sum, item) => sum + (item.count || 1), 0);
 lines.push(`📋 *Total: ${total} ${total === 1 ? 'ocorrência' : 'ocorrências'}*`);
 return buildManualReportText({ ...document, absences: [] }, { ...options, absenceSummaryOnly: false }) + '\n\n' + lines.join('\n');
}
export function recordedProductionQuantity(entry) {
 const unit=String(entry.metric_unit || entry.unit_of_measure || 'pieces').toLowerCase();
 const value=entry.realized_quantity ?? (['meters','meter','metros'].includes(unit)?entry.edge_meters:['sheets','sheet','chapas'].includes(unit)?entry.sheet_count:['covers','cover','capas'].includes(unit)?entry.covers_quantity:entry.pieces_quantity) ?? entry.produced;
 return Number.isFinite(Number(value))?Number(value):0;
}

// Build the authorized recipient document before freezing it. Individual
// absences require the explicit scoped-source contract; unrelated cells,
// free notes, custom messages and internal people identifiers are discarded.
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
 const absences=deliveryAbsences(source,saved,allowed,shifts,cells);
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
 const text=deliveryMessageText(document,{sectorName:snapshot.sector.name,messageMode:snapshot.filters.shifts.length===1?'shift':'day'});
 return {...snapshot,messageFormat:MANUAL_DELIVERY_VERSION,manualDocument:document,manualMessageText:text,
  // Freeze cosmetic choices without changing the identity of accepted reports.
  deliveryPresentation:{textFooter:false,photoCaption:false},
  manualSource:saved?{id:saved.id,revision:saved.revision,updated_at:saved.updated_at}:null,
  hasRecordedProduction:document.rows.some(row=>rowTotal(row)>0)};
}
