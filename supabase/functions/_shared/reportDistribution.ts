import { checked, prepareTelegramReport, deliverTelegramRun } from './telegramReportsCore.ts';
import { localDate, resolveReportPeriod } from './reportTime.mjs';
import { fetchCanonicalReportData, resolveProductionReportPeriod } from './productionReports/reportData.mjs';

export async function prepareTelegramBatch(client: any, schedule: any, context: any, options: any = {}) {
 const parent = await checked(client.rpc('prepare_telegram_distribution_v1', { p_schedule:schedule.id,p_actor:options.actor || null,p_run:options.runId || null,p_test:options.test===true }));
 const runs=[];
 const chartCache=new Map();
 let canonicalData: any=options.canonicalData || null;
 let productiveDate = options.override?.date;
 if (!options.test && schedule.period_mode === 'last_productive_day') {
  if (!parent.period_start) {
   const period = await resolveProductionReportPeriod(client, schedule, parent.scheduled_for, options.override);
   await checked(client.from('report_schedule_runs').update({period_start:period.start,period_end:period.end}).eq('id',parent.id).is('period_start',null));
  }
  const frozen = await checked(client.from('report_schedule_runs').select('period_start').eq('id',parent.id).single());
  productiveDate = localDate(frozen.period_start, schedule.timezone);
 }
 for (const target of parent.distribution_snapshot.targets) {
  const existing=await checked(client.from('report_schedule_runs').select('*').eq('id',target.run_id).single());
  const personal={...schedule,scheduled_for:parent.scheduled_for,telegram_destination_id:target.destination_id,cell_filter:target.cells};
  const requested=options.override?.cells;
  const cells=requested?.length ? target.cells.filter((c:string)=>requested.includes(c)) : target.cells;
  if (!cells.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
  const override={...options.override,...(productiveDate ? {date:productiveDate} : {}),cells};
  if (!existing.report_snapshot && existing.status==='blocked') await checked(client.from('report_schedule_runs').update({status:'processing'}).eq('id',existing.id).is('report_snapshot',null));
  if (!options.test && !canonicalData) {
   const period=resolveReportPeriod(personal,parent.scheduled_for,override);
   canonicalData=await fetchCanonicalReportData(client,period.from,period.to);
  }
  const prepared=await prepareTelegramReport(client,personal,context,{...options,runId:existing.id,test:parent.distribution_snapshot.test,override,canonicalData,chartCache});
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
