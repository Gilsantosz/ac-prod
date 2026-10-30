import {executePlan,readOperation} from './leoflow-load-core.mjs';

/** One private client cache per actual Auth session and resource. A revision
 * token is never borrowed from another account, sector, session or profile. */
export function createScopedReadExecutor({openingPlan,origin,key,baseDir,fetcher,timeoutMs=15000,execute=executePlan}){
  const sessions=new WeakMap();
  return async function run({session,resource,plan,context={},forceOpening=false,revisionPoll=false}){
    let cache=sessions.get(session);if(!cache){cache=new Map();sessions.set(session,cache);}
    const scope=JSON.stringify([session.subject,session.session,session.sectorId,resource.kind,resource.id]);
    let entry=cache.get(scope),actualPlan=forceOpening||!entry?openingPlan:plan;
    if(revisionPoll)actualPlan=plan;
    const began=performance.now(),attempts=[];let resnapshots=0,retries=0;
    const call=async selected=>{
      const remaining=Math.max(1,Math.ceil(timeoutMs-(performance.now()-began)));
      const result=await execute(selected,{origin,key,baseDir,fetcher,session,readOnly:true,timeoutMs:remaining,
        context:{...context,resource,...(entry?{revision:entry.revision}:{})}});attempts.push(result);
      if(result.success&&typeof result.context?.revision==='string'&&!(revisionPoll&&selected===plan)){
        entry={revision:result.context.revision};cache.set(scope,entry);
      }
      return result;
    };
    const priorRevision=entry?.revision;
    let result=await call(actualPlan);
    if(revisionPoll&&result.success&&(!priorRevision||result.context?.revision!==priorRevision)){
      // The UI reloads the complete initial DTO on a changed lightweight token;
      // assigning the new token to stale totals/pages would mix revisions.
      resnapshots=1;cache.delete(scope);entry=undefined;result=await call(openingPlan);
    }else if(result.revisionChanged){
      resnapshots=1;cache.delete(scope);entry=undefined;
      if(actualPlan===openingPlan)retries=1;
      result=await call(openingPlan);
      if(result.success&&actualPlan!==openingPlan){retries=1;result=await call(actualPlan);}
    }
    if(!result.success)cache.delete(scope);
    const transient=attempts.filter(attempt=>attempt.revisionChanged).length;
    return {success:result.success,context:result.context,action:revisionPoll&&resnapshots?`${plan.name}:resnapshot`:actualPlan.name,
      requests:attempts.reduce((n,a)=>n+(a.requests||0),0),requestBytes:attempts.reduce((n,a)=>n+(a.requestBytes||0),0),responseBytes:attempts.reduce((n,a)=>n+(a.responseBytes||0),0),
      http429:attempts.reduce((n,a)=>n+(a.http429||0),0),operations:attempts.flatMap(a=>a.operations||[]),retries,
      transientRevisionErrors:transient,controlledResnapshots:resnapshots,code:result.success&&transient?'recovered_revision_change':result.code,
      logicalReadOperations:[...new Set(actualPlan.steps.map(step=>readOperation(step.path,step.body)).filter(Boolean))]};
  };
}
