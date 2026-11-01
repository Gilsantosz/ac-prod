import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {validateDashboardBatchManifest,assertDashboardBatchSnapshot,mergeDashboardBatchMetrics} from '../../src/lib/dashboardExternalCompletionPartitions.mjs';
export async function createBatchComparison(db){
 const contract=JSON.parse(await readFile(new URL('./batch-contract.json',import.meta.url),'utf8'));
 const candidate=(await readFile(new URL('../../supabase/migrations/'+contract.migration,import.meta.url),'utf8')).replace(/^BEGIN;\n/m,'').replace(/^COMMIT;\n/m,'');
 const stats={migration_sha256:createHash('sha256').update(candidate).digest('hex'),equal_results:0,equal_errors:0,legacy_calls:0};
 let queue=Promise.resolve();
 const run=async(call,range)=>{
  const meta=(await db.query("SELECT current_user role,md5(prosrc) body FROM pg_proc WHERE oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure")).rows[0];
  if(meta.body!=='922d2731ecb1823d871bf0a59d3bb6cf'){stats.legacy_calls++;return call();}
  assert.match(meta.role,/^[a-z_]+$/);await db.exec('RESET ROLE');let ownTransaction=false;
  try{await db.exec('SAVEPOINT history_compare_root');}catch(error){if(error.code!=='25P01')throw error;await db.exec('BEGIN;SAVEPOINT history_compare_root');ownTransaction=true;}
  let baseline,optimized,baselineError,optimizedError;
  try{
   await db.exec('SET ROLE '+meta.role);try{baseline=await call();}catch(error){baselineError=error;}
   await db.exec('ROLLBACK TO SAVEPOINT history_compare_root;RESET ROLE');await db.exec(candidate);
   await db.exec('SET ROLE '+meta.role+';SAVEPOINT history_compare_attempt');
   try{
    const value=async(sql,args)=>(await db.query(sql,args)).rows[0].value;
    const params=[range.from,range.to];
    const first=validateDashboardBatchManifest(await value('SELECT public.get_dashboard_external_completion_manifest_v2($1::date,$2::date) value',params),range);
    const parts=[];for(const batch of first.batches)parts.push(await value('SELECT public.get_dashboard_external_completion_batch_v2($1::date,$2::date,$3::uuid) value',[...params,batch.id]));
    const final=validateDashboardBatchManifest(await value('SELECT public.get_dashboard_external_completion_manifest_v2($1::date,$2::date) value',params),range);
    assertDashboardBatchSnapshot(first,final);optimized=mergeDashboardBatchMetrics(first,parts);
   }catch(error){optimizedError=error;await db.exec('ROLLBACK TO SAVEPOINT history_compare_attempt');}
   if(baselineError||optimizedError){assert.ok(baselineError&&optimizedError,optimizedError?.stack||'both versions reject');assert.equal(optimizedError.code,baselineError.code);stats.equal_errors++;}
   else{assert.deepEqual(optimized,baseline,'complete batch assembly equals the actual v1 calculation');stats.equal_results++;}
  }finally{
   await db.exec('ROLLBACK TO SAVEPOINT history_compare_root;RELEASE SAVEPOINT history_compare_root');
   if(ownTransaction)await db.exec('ROLLBACK');await db.exec('SET ROLE '+meta.role);
  }
  if(baselineError)throw baselineError;return baseline;
 };
 const compare=(call,range)=>{const next=queue.then(()=>run(call,range));queue=next.catch(()=>{});return next;};compare.stats=stats;return compare;
}
