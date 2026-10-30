import {executePlan,readOperation,digest} from './leoflow-load-core.mjs';

const empty=(code,extra={})=>({success:false,requests:0,requestBytes:0,responseBytes:0,http429:0,operations:[],code,...extra});
const forbidden=result=>result.serverCode==='42501'||['http_401','http_403'].includes(result.code);

/** A snapshot and its in-flight initial request belong to one actual Auth
 * subject/session, sector and resource. Every logical arrival keeps its own
 * deadline; shared HTTP attempts are accounted for only by their owner. */
export function createScopedReadExecutor({openingPlan,origin,key,baseDir,fetcher,timeoutMs=15000,execute=executePlan,now=()=>performance.now(),setTimer=setTimeout,clearTimer=clearTimeout}){
  const scopes=new Map();
  const run=async function({session,resource,plan,context={},forceOpening=false,revisionPoll=false,offeredAtMs=now()}){
    const scope=JSON.stringify([session.subject,session.session,session.sectorId,resource.kind,resource.id]);
    let state=scopes.get(scope);
    if(!state){state={epoch:0,revision:null,usable:false,flight:null,firstOfferedAt:offeredAtMs,firstReadyAt:null,slot:context.actorSlot??null,kind:resource.kind,hash:digest(scope).slice(0,16),polls:0,gatedPolls:0,eligiblePolls:0,pollFailures:0};scopes.set(scope,state);}
    if(state.slot===null&&Number.isInteger(context.actorSlot))state.slot=context.actorSlot;
    const deadline=offeredAtMs+timeoutMs,attempts=[];
    let resnapshots=0,retries=0,sharedInitialWaitMs=0,sharedInitial=false;
    const stamp=()=>({epoch:state.epoch,revision:state.revision});
    const current=version=>state.epoch===version.epoch&&state.revision===version.revision;
    const invalidate=version=>{if(current(version)){state.epoch++;state.usable=false;}};
    const remaining=()=>Math.max(0,Math.floor(deadline-now()));
    const expired=()=>empty('timeout');
    const physical=async(selected,revision,requestDeadline=deadline)=>{
      const budget=Math.floor(requestDeadline-now());if(budget<=0)return expired();
      let result;
      try{result=await execute(selected,{origin,key,baseDir,fetcher,session,readOnly:true,timeoutMs:budget,
        context:{...context,resource,...(revision?{revision}:{})}});}
      catch(error){result=empty(error.name==='AbortError'||error.name==='TimeoutError'?'timeout':'assertion_or_transport');}
      // Keep every raw attempt even if client processing finished past its due.
      attempts.push(result);
      return now()>requestDeadline?{...result,success:false,code:'timeout'}:result;
    };
    const waitShared=async promise=>{
      const budget=remaining();if(budget<=0)return expired();
      let timer;const waitBegan=now();sharedInitial=true;
      try{return await Promise.race([promise,new Promise(resolve=>{timer=setTimer(()=>resolve(expired()),budget);})]);}
      finally{clearTimer(timer);sharedInitialWaitMs+=Math.max(0,now()-waitBegan);}
    };
    const snapshot=async(force=false)=>{
      // A superseded request may finish before the current generation's fetch.
      // Follow it at most once; never start concurrent initial HTTP requests.
      for(let pass=0;pass<2;pass++){
        if(remaining()<=0)return expired();
        if(!force&&state.usable)return {...state.snapshot,requests:0,operations:[]};
        let flight=state.flight,owned=false;
        if(!flight){
          owned=true;state.epoch++;state.usable=false;
          flight={epoch:state.epoch,deadline};state.flight=flight;
          flight.promise=physical(openingPlan,null,flight.deadline).then(result=>{
            if(result.success&&typeof result.context?.revision==='string'&&result.context.revision&&state.epoch===flight.epoch){
              state.revision=result.context.revision;state.usable=true;state.snapshot=result;
              if(state.firstReadyAt===null)state.firstReadyAt=now();
            }
            return result;
          }).finally(()=>{if(state.flight===flight)state.flight=null;});
        }
        const result=owned?await flight.promise:await waitShared(flight.promise);
        if(!result.success)return result;
        if(state.usable)return result;
        force=false;
      }
      return empty('snapshot_superseded');
    };
    const actualPlan=revisionPoll?plan:forceOpening||!state.usable?openingPlan:plan;
    if(revisionPoll){
      state.polls++;
      // The real hook is disabled until summary.found and revision exist.
      // This is a gated scheduled opportunity, not a successful HTTP request.
      if(!state.revision){state.gatedPolls++;return empty('revision_poll_gated',{success:null,gated:true,gateReason:'initial_revision_unavailable',action:plan.name,logicalReadOperations:[],sharedInitial:false,sharedInitialWaitMs:0});}
      state.eligiblePolls++;
    }
    let version=stamp();
    let result=actualPlan===openingPlan?await snapshot(forceOpening):remaining()>0?await physical(actualPlan,version.revision):expired();
    if(revisionPoll&&result.success&&result.context?.revision!==version.revision){
      resnapshots=1;invalidate(version);result=await snapshot();
    }else if(result.revisionChanged){
      resnapshots=1;invalidate(version);
      if(actualPlan===openingPlan)retries=1;
      result=await snapshot();
      if(result.success&&actualPlan!==openingPlan){
        retries=1;version=stamp();result=remaining()>0?await physical(actualPlan,version.revision):expired();
      }
    }
    // Network failures do not erase the UI's confirmed summary. A stale
    // generation cannot invalidate a newer revision, including late403/40001.
    if(!result.success&&(result.revisionChanged||forbidden(result)))invalidate(version);
    if(now()>deadline)result={...result,success:false,code:'timeout'};
    if(revisionPoll&&!result.success)state.pollFailures++;
    const transient=attempts.filter(attempt=>attempt.revisionChanged).length;
    return {success:result.success,context:result.context,action:revisionPoll&&resnapshots?`${plan.name}:resnapshot`:actualPlan.name,
      requests:attempts.reduce((n,a)=>n+(a.requests||0),0),requestBytes:attempts.reduce((n,a)=>n+(a.requestBytes||0),0),responseBytes:attempts.reduce((n,a)=>n+(a.responseBytes||0),0),
      http429:attempts.reduce((n,a)=>n+(a.http429||0),0),operations:attempts.flatMap(a=>a.operations||[]),retries,
      transientRevisionErrors:transient,controlledResnapshots:resnapshots,code:result.success&&transient?'recovered_revision_change':result.code,
      sharedInitial,sharedInitialWaitMs,logicalReadOperations:[...new Set(actualPlan.steps.map(step=>readOperation(step.path,step.body)).filter(Boolean))]};
  };
  run.telemetry=({startedAt=0,finishedAt=now()}={})=>[...scopes.values()].map(state=>({
    actor_slot:state.slot,scope_hash:state.hash,resource_kind:state.kind,initial_revision_ready:state.firstReadyAt!==null,
    initial_without_revision_ms:Math.max(0,Math.min(finishedAt,state.firstReadyAt??finishedAt)-Math.max(startedAt,state.firstOfferedAt)),
    initial_ready_after_ms:state.firstReadyAt===null?null:Math.max(0,state.firstReadyAt-startedAt),
    offered_polls:state.polls,gated_polls:state.gatedPolls,eligible_polls_after_ready:state.eligiblePolls,poll_failures:state.pollFailures,
  }));
  return run;
}
