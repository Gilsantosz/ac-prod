import { checked, prepareTelegramReport, deliverTelegramRun } from './telegramReportsCore.ts';
import { resolveReportPeriod } from './reportTime.mjs';
import { fetchCanonicalReportData, resolveProductionReportPeriod } from './productionReports/reportData.mjs';
import { canonicalReportPeriod, frozenDistributionPeriod } from './reportPeriodFreeze.mjs';
import { deliveryAbsenceNames, fetchManualDeliverySource } from './productionReports/manualDeliveryMessage.mjs';
import { isClosingReport, isLotReport } from './telegramReportTypes.ts';

export async function prepareTelegramBatch(client: any, schedule: any, context: any, options: any = {}) {
 const prior = options.runId ? await checked(client.from('report_schedule_runs').select('*').eq('id', options.runId).eq('schedule_id', schedule.id).single()) : null;
 const reference = prior?.scheduled_for || schedule.scheduled_for || new Date();
 const requestedPeriod = frozenDistributionPeriod(prior || {}, schedule) || canonicalReportPeriod(options.test
  ? resolveReportPeriod({...schedule,period_mode:'previous_day'}, reference, options.override)
  : await resolveProductionReportPeriod(client, schedule, reference, options.override));
 const parent = await checked(client.rpc('prepare_telegram_distribution_v2', { p_schedule:schedule.id,p_period:requestedPeriod,p_actor:options.actor || null,p_run:options.runId || null,p_test:options.test===true }));
 if ((parent.distribution_snapshot.test===true)!==(options.test===true)) throw new Error('REPORT_OCCURRENCE_IMMUTABLE');
 const period = frozenDistributionPeriod(parent, schedule);
 if (!period || Date.parse(parent.period_start)!==Date.parse(period.start) || Date.parse(parent.period_end)!==Date.parse(period.end)) throw new Error('REPORT_DISTRIBUTION_PERIOD_MISMATCH');
 const runs=[];
 const chartCache=new Map();
 const lotCache=new Map();
 // Lotes não leem a produção do dia; o calendário só importa na agenda por calendário produtivo.
 const needsProduction=!isLotReport(schedule) || schedule.frequency==='workdays';
 let canonicalData: any=options.canonicalData || null;
 let manualSource: any=options.manualSource;
 for (const target of parent.distribution_snapshot.targets) {
  const existing=await checked(client.from('report_schedule_runs').select('*').eq('id',target.run_id).single());
  const personal={...schedule,scheduled_for:parent.scheduled_for,telegram_destination_id:target.destination_id,cell_filter:target.cells};
  const requested=period.cells;
  const cells=requested?.length ? target.cells.filter((c:string)=>requested.includes(c)) : target.cells;
  if (!cells.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
  const personalPeriod=canonicalReportPeriod({...period,cells});
  const override={...options.override,date:period.date,shifts:period.shifts,cells};
  if (!existing.report_snapshot && existing.status==='blocked') await checked(client.from('report_schedule_runs').update({status:'processing'}).eq('id',existing.id).is('report_snapshot',null));
  if (parent.distribution_snapshot.test !== true && !canonicalData && needsProduction) {
   canonicalData=await fetchCanonicalReportData(client,period.from,period.to,undefined,period);
  }
  if (parent.distribution_snapshot.test!==true && isClosingReport(schedule) && manualSource===undefined) manualSource=await fetchManualDeliverySource(client,period,{details:deliveryAbsenceNames(personal)});
  const prepared=await prepareTelegramReport(client,personal,context,{...options,runId:existing.id,test:parent.distribution_snapshot.test,override,canonicalPeriod:personalPeriod,canonicalData,manualSource,chartCache,lotCache});
  // Retain a durable reference to the canonical occurrence; its actual outcome governs the alias.
  if (prepared.run.id!==existing.id && !existing.report_snapshot) await checked(client.from('report_schedule_runs').update({report_snapshot:{duplicateRunId:prepared.run.id}}).eq('id',existing.id).is('report_snapshot',null));
  runs.push(prepared.run);
 }
 return {parent,runs};
}
export async function deliverTelegramBatch(client: any, parent: any, options: any = {}) {
 const children=await checked(client.from('report_schedule_runs').select('*').eq('parent_run_id',parent.id));
 const results=[];
 for (const child of children) {
  const canonicalId=child.report_snapshot?.duplicateRunId || child.id;
  const canonical=canonicalId===child.id?child:await checked(client.from('report_schedule_runs').select('*').eq('id',canonicalId).eq('channel','telegram').single());
  if (!canonical.report_snapshot?.coverage?.complete) throw new Error('REPORT_SNAPSHOT_REQUIRED');
  results.push(await deliverTelegramRun(client,canonical.id,options));
 }
 const allSkipped=results.length>0 && results.every((r:any)=>r.status==='skipped');
 const success=!allSkipped && results.length>0 && results.every((r:any)=>r.success || r.status==='skipped');
 const status=allSkipped?'skipped':success?'sent':results.some((r:any)=>r.status==='retry_wait')?'retry_wait':results.some((r:any)=>r.success)?'partial':'failed';
 await checked(client.from('report_schedule_runs').update({status,last_error:success?null:'REPORT_DISTRIBUTION_INCOMPLETE',next_retry_at:status==='retry_wait'?new Date(Date.now()+600000).toISOString():null,finished_at:success?new Date().toISOString():null}).eq('id',parent.id));
 return {runId:parent.id,status,success,results,error:success?null:'REPORT_DISTRIBUTION_INCOMPLETE'};
}
