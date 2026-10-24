export const FULL_PRODUCTION_RECOVERY_MS=5*60_000;

/** One small sector revision read replaces heavy idle watchdog refetches. */
export function createProductionRevisionRecovery({readRevision,getScope,onTables,onFallback,now=Date.now}){
 let stopped=false,inFlight=null,previous=null,previousScope=null,lastFull=null,controller=null;
 async function check(){
  if(stopped||inFlight)return inFlight;
  const scope=getScope();if(!scope?.id){onFallback();return;}
  const identity=JSON.stringify([scope.id,scope.generation]);
  controller=new AbortController();
  inFlight=(async()=>{
   try{
    const data=await readRevision(controller.signal);
    if(stopped||JSON.stringify([getScope()?.id,getScope()?.generation])!==identity)return;
    if(data?.version!==1||data.sector_id!==scope.id||data.enabled!==true||!data.tables||typeof data.tables!=='object'||Array.isArray(data.tables))throw Error('REVISION_UNAVAILABLE');
    if(previousScope!==identity){previous=null;previousScope=identity;lastFull=now();}
    const changed=previous===null?null:[...new Set([...Object.keys(previous),...Object.keys(data.tables)])].filter(table=>previous[table]!==data.tables[table]);
    previous={...data.tables};
    // Initial recovery is delayed until the watchdog, never the socket join.
    if(changed===null||changed.length)onTables(changed);
    onFallback({untrackedOnly:true});
    if(lastFull===null||now()-lastFull>=FULL_PRODUCTION_RECOVERY_MS){lastFull=now();onFallback();}
   }catch{if(!stopped&&!controller.signal.aborted&&JSON.stringify([getScope()?.id,getScope()?.generation])===identity)onFallback();}
  })().finally(()=>{inFlight=null;});
  return inFlight;
 }
 return {check,stop(){stopped=true;controller?.abort();}};
}
