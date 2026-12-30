import { absenceOccurrences, buildManualReportText, REPORT_SHIFTS, rowTotal } from './manualDailyReport.js';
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
  // Do cadastro de ausências vem o que aconteceu e o horário; esse cadastro não tem campo de motivo.
  const occurrences = absenceOccurrences(item).length ? item.occurrences.map(({ kind, from, until, minutes, time_bank, return_on }) => ({ kind, from, until, minutes, ...(time_bank != null ? { time_bank } : {}), return_on })) : null;
  return [{ ...base, name, type: Object.hasOwn(absenceTypes, item.type) ? item.type : 'ausencia',
   reason: absenceLabel(item.reason, 2000) || (occurrences ? '' : 'Motivo não informado'),
   ...(occurrences ? { occurrences } : {}),
   ...(item.type === 'parcial' && Number.isFinite(hours) && hours > 0 && hours <= 24 ? { hours } : {}),
   ...(validDate(item.started_on) ? { started_on: item.started_on } : {}),
   ...(validDate(item.ended_on) ? { ended_on: item.ended_on } : {}),
  }];
 });
}

// One renderer for every source: named people get their own topic and unnamed
// rows stay as counts (a source without the individual-details contract).
function deliveryMessageText(document, options) {
 return buildManualReportText(document, { ...options, absenceSummaryOnly: document.absences.every(item => !item.name) });
}
export function recordedProductionQuantity(entry) {
 const unit=String(entry.metric_unit || entry.unit_of_measure || 'pieces').toLowerCase();
 const value=entry.realized_quantity ?? (['meters','meter','metros'].includes(unit)?entry.edge_meters:['sheets','sheet','chapas'].includes(unit)?entry.sheet_count:['covers','cover','capas','volumes'].includes(unit)?entry.covers_quantity:entry.pieces_quantity) ?? entry.produced;
 return Number.isFinite(Number(value))?Number(value):0;
}

// Metas no texto: só de célula e turno com produção e com meta comparável. Com medição
// pendente o percentual não é confiável; aí vai só a meta.
function deliveryGoals(snapshot, allowed, shifts) {
 return (snapshot.summary.byCellShift || [])
  .filter(goal=>allowed.includes(goal.cell) && shifts.includes(goal.shift) && Number(goal.realized)>0 && Number(goal.target)>0 && !goal.missingTargets)
  .map(goal=>({cell:goal.cell,shift:goal.shift,metric_unit:goal.metric_unit,target:goal.target,
   efficiencyTarget:goal.measurementPending || !Number.isFinite(goal.efficiencyTarget) ? null : goal.efficiencyTarget}))
  .sort((a,b)=>a.cell.localeCompare(b.cell,'pt-BR') || a.metric_unit.localeCompare(b.metric_unit) || shifts.indexOf(a.shift)-shifts.indexOf(b.shift));
}

// Lotes do dia que este destinatário pode receber. O lote e o andamento são do setor; das leituras do dia só
// ficam as células e os turnos autorizados. Para destinatário escolhido (WhatsApp) o banco já filtrou antes:
// lote sem leitura só chega para quem recebe todas as células.
function deliveryLots(list, allowed, shifts) {
 const permitted = new Set(allowed.map(cellKey));
 return (Array.isArray(list) ? list : []).map(lot => ({ code: lot.code, planned: lot.planned, completed: lot.completed, percent: lot.percent,
  customers: lot.customers, orders: lot.orders, started_on: lot.started_on, imported_on: lot.imported_on, completed_on: lot.completed_on, status: lot.status,
  cells: (lot.cells || []).filter(item => permitted.has(cellKey(item.cell))).map(item => ({ cell: item.cell, shifts: (item.shifts || []).filter(shift => shifts.includes(shift)) })).filter(item => item.shifts.length),
 })).filter(lot => lot.code);
}

// Build the authorized recipient document before freezing it. Individual
// absences require the explicit scoped-source contract; unrelated cells,
// free notes, custom messages and internal people identifiers are discarded.
export function manualDeliveryDocument(snapshot, saved, cells = [], { layout = 'machines', goals = true, lots: withLots = true } = {}) {
 const shifts = snapshot.filters.shifts;
 const allowed = snapshot.filters.cells.length ? snapshot.filters.cells : cells.filter(c=>c.active!==false).map(c=>c.name);
 const fullScope = cells.filter(c=>c.active!==false).every(c=>allowed.includes(c.name));
 const cellFor = row => cells.find(c=>c.id===row.cell_id)?.name || allowed.find(name=>(row.cellAliases || []).some(alias=>cellKey(alias)===cellKey(name)));
 const source = snapshot.period.mode==='closed_shift' ? null : saved?.report;
 const rows = [];
 const deducted = new Map();
 // Resumo por célula: só os totais canônicos de cada célula; as linhas de máquina ficam de fora.
 for (const original of layout === 'cells' ? [] : source?.rows || []) {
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
  if (total>0) rows.push({key:`canonical-${cell.cell}-${cell.metric_unit}`,section:cell.cell,...(layout==='cells'?{cell:cell.cell}:{}),label:source&&layout!=='cells'?`${cell.cell} · demais apontamentos`:cell.cell,kind:'production',unit:cell.metric_unit,values,total:String(total)});
 }
 if ([...deducted.values()].some(value=>value>.001)) throw new Error('REPORT_MANUAL_SOURCE_CHANGED');
 // A lista do dia (v2) vem fora do relatório salvo: existe mesmo sem relatório, com os
 // afastamentos em aberto. A fonte antiga traz as ausências dentro do relatório.
 // Metas e andamento só acompanham lote selecionado no relatório do dia. Sem seleção, vai o padrão.
 const available=!withLots || snapshot.period.mode==='closed_shift' ? [] : deliveryLots(saved?.lots,allowed,shifts);
 const productionLots=(Array.isArray(saved?.productionLots)?saved.productionLots:[]).map(item=>({code:String(item?.code??'').replace(/\s+/g,' ').trim(),
   // As etapas mostram todas as células do setor: só para quem recebe todas.
   ...(fullScope && Array.isArray(item?.stages) && item.stages.length ? {stages:item.stages.map(({stage_code,required_pieces,completed_pieces,replacement_pending_pieces})=>({stage_code,required_pieces,completed_pieces,replacement_pending_pieces}))}:{})}))
  .filter((item,index,list)=>item.code && available.some(lot=>lot.code===item.code) && list.findIndex(other=>other.code===item.code)===index);
 const lots=available.filter(lot=>productionLots.some(item=>item.code===lot.code));
 const absences=deliveryAbsences(Array.isArray(saved?.absences)&&snapshot.period.mode!=='closed_shift'?{absences:saved.absences}:source,saved,allowed,shifts,cells);
 return {date:snapshot.productiveDate,shift:shifts[0] || REPORT_SHIFTS[0],supervisors:Object.fromEntries(shifts.filter(s=>source?.supervisors?.[s]?.trim()).map(s=>[s,source.supervisors[s]])),rows,absences,
  ...(fullScope && source ? {evidencePattern:source.evidencePattern,atrLots:source.atrLots}:{}),
  ...(layout==='cells' && !fullScope ? {partialScope:true}:{}),
  ...(lots.length ? {lots}:{}),
  ...(productionLots.length ? {productionLots}:{}),
  ...(saved?.lotStages===true && productionLots.some(item=>item.stages) ? {lotStages:true}:{}),
  ...(goals && productionLots.length ? {goals:deliveryGoals(snapshot,allowed,shifts)}:{}),
 };
}
// Banco ainda sem a função nova (migração pendente): a fonte antiga continua valendo.
export const missingRpc = error => ['PGRST202','42883'].includes(error?.code);
// Nomes no absenteísmo: ligado por padrão; a agenda pode desligar.
export const deliveryAbsenceNames = schedule => schedule?.filter_snapshot?.include_absence_names !== false;
export async function fetchManualDeliverySource(client, period, { details = false } = {}) {
 if (period.mode==='closed_shift') return null;
 // v3 = v2 + lotes em operação no dia. Banco ainda sem a mais nova: vale a anterior.
 let result=await client.rpc('telegram_manual_report_v3',{p_date:period.date,p_details:details===true});
 if (result.error && missingRpc(result.error)) result=await client.rpc('telegram_manual_report_v2',{p_date:period.date,p_details:details===true});
 if (result.error && missingRpc(result.error)) result=await client.rpc('telegram_manual_report_v1',{p_date:period.date});
 if (result.error) throw new Error('REPORT_MANUAL_SOURCE_UNAVAILABLE');
 return result.data;
}
// Formato da agenda: por máquina (padrão) ou resumo por célula e setor.
export const deliveryLayout = schedule => schedule?.filter_snapshot?.layout === 'cells' ? 'cells' : 'machines';
// Metas e andamento dos lotes selecionados no relatório do dia: uma opção só na agenda. As duas chaves já
// existiam (metas e bloco de lotes); quem tinha qualquer uma ligada continua recebendo o complemento.
export const deliverySelectedLots = schedule => schedule?.filter_snapshot?.include_goals === true || schedule?.filter_snapshot?.include_lots !== false;
export function attachManualDeliveryMessage(snapshot, saved, cells, { layout = 'machines', goals = true, lots = true } = {}) {
 const document=manualDeliveryDocument(snapshot,saved,cells,{layout,goals,lots});
 const text=deliveryMessageText(document,{sectorName:snapshot.sector.name,messageMode:snapshot.filters.shifts.length===1?'shift':'day',layout,
  // Última etapa do total, dentro das células do destinatário, mesmo no dia em que ela não produziu.
  flowCells:(snapshot.summary?.finalStageCells||[]).filter(name=>snapshot.filters.cells.length?snapshot.filters.cells.includes(name):cells.some(c=>c.active!==false&&c.name===name)),goals:document.goals||[],withGoals:Boolean(document.goals?.length)});
 return {...snapshot,messageFormat:MANUAL_DELIVERY_VERSION,manualDocument:document,manualMessageText:text,
  // Freeze cosmetic choices without changing the identity of accepted reports.
  deliveryPresentation:{textFooter:false,photoCaption:false},
  manualSource:saved?.id?{id:saved.id,revision:saved.revision,updated_at:saved.updated_at}:null,
  hasRecordedProduction:document.rows.some(row=>rowTotal(row)>0)};
}
