import {CAPACITY_PROJECT_REF} from './leoflow-capacity-auth-fixture.mjs';
import {executePlan,assertPublicKey} from './leoflow-load-core.mjs';
import {durablePcpPlan} from './leoflow-durable-plans.mjs';
import {sourceExpectation} from './leoflow-capacity-prepare-run.mjs';

const rpc=(name,body)=>({name,path:'/rest/v1/rpc/'+name,body,expect:{status:200}});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const safeFailure=code=>({success:false,requests:0,requestBytes:0,responseBytes:0,http429:0,retries:0,operations:[],receipts:[],checkpoints:[],code});

// The original Storage upload and canonical create/begin are part of the
// measured action. Only the tail consumes the runtime batch/job receipt.
export function pairedArrivalPcpPlan(){
  const first=durablePcpPlan({includeImages:false}).steps.slice(0,3);
  const tail=durablePcpPlan({prepared:true,originalPrearchived:true}).steps;
  return {name:'arrival-durable-pcp-file',fileClass:'pcp',timeoutMs:900000,steps:[...first,...tail]};
}

function combine(results,started){
  const last=results.at(-1)||safeFailure('paired_arrival_missing_result');
  return {...last,success:results.every(r=>r.success),durationMs:performance.now()-started,
    ...Object.fromEntries(['requests','requestBytes','responseBytes','http429','retries','uploadedBytes'].map(key=>[key,results.reduce((sum,r)=>sum+(r[key]||0),0)])),
    ...Object.fromEntries(['operations','receipts','checkpoints'].map(key=>[key,results.flatMap(r=>r[key]||[])])),
    ...(results.some(r=>Number.isFinite(r.receiptMs))?{receiptMs:Math.max(...results.map(r=>r.receiptMs||0))}:{})};
}

export function createPairedArrivalController({fixtureId,parentFixture,schemaSha,origin,key,observerSession,scenario,fetcher=fetch,baseDir='.',maxWaitMs=900000,onReceipt=async()=>{}}){
  if(origin!==`https://${CAPACITY_PROJECT_REF}.supabase.co`||!/^[a-f0-9]{40}$/.test(schemaSha||'')||!/^[a-z0-9-]{6,28}$/.test(parentFixture||'')||!fixtureId?.startsWith(parentFixture+'-')||!/^[a-z0-9-]{7,40}$/.test(fixtureId)||!uuid.test(observerSession?.subject||'')||!Number.isSafeInteger(maxWaitMs)||maxWaitMs<1||maxWaitMs>900000)throw new Error('Exact staging, observer, immutable namespace/source and bounded rendezvous are required.');
  assertPublicKey(key);
  if(!['few_missing','all_missing','equivalent_quantity','zero_missing'].includes(scenario))throw new Error('A canonical CSV scenario is required.');
  const arrivals=new Map(),receipts=[];
  const pending=key=>{if(!arrivals.has(key)){let resolve;const promise=new Promise(r=>{resolve=r;});arrivals.set(key,{promise,resolve,settled:false,started:false});}return arrivals.get(key);};
  const settle=(arrival,value)=>{if(!arrival.settled){arrival.settled=true;arrival.resolve(value);}};
  const keyFor=event=>`nominal-p${event.slot+1}-n${String(event.sequence+1).padStart(4,'0')}`;
  const failArrival=(event,code='paired_pcp_not_started')=>{if(event.kind==='pcp')settle(pending(keyFor(event)),{error:code});};
  const waitFor=async(arrival,remaining)=>{
    let timer;try{return await Promise.race([arrival.promise,new Promise(resolve=>{timer=setTimeout(()=>resolve({error:'paired_receipt_timeout'}),Math.max(1,Math.min(maxWaitMs,remaining)));})]);}finally{clearTimeout(timer);}
  };
  const execute=async({event,plan,session,context})=>{
    if(!['pcp','csv'].includes(event.kind)||![0,1,2,3].includes(event.slot)||!Number.isSafeInteger(event.sequence)||event.sequence<0||context.resource?.arrivalKey!==keyFor(event)||context.resource.runTag!==fixtureId||context.fixtureId!==fixtureId||context.schemaSha!==schemaSha||session.subject===observerSession.subject||session.session===observerSession.session)throw new Error('Scoped arrival/producer/observer identity mismatch.');
    const arrival=pending(keyFor(event)),started=performance.now(),resource=context.resource;
    const deadline=started+Math.min(plan.timeoutMs??900000,900000);
    const bounded=async(next,options)=>{
      const remaining=Math.ceil(deadline-performance.now());if(remaining<=0)return safeFailure('timeout');
      return executePlan({...next,timeoutMs:Math.min(next.timeoutMs??900000,remaining)},{origin,key,baseDir,fetcher,...options});
    };
    if(event.kind==='csv'){
      const receipt=await waitFor(arrival,Math.ceil(deadline-performance.now()));
      if(receipt.error)return {...safeFailure(receipt.error),durationMs:performance.now()-started};
      if(receipt.sectorId!==session.sectorId||receipt.originalSha256!==resource.originalSha256)throw new Error('Paired CSV source/sector receipt mismatch.');
      const result=await bounded(plan,{session,context:{...context,resource:{...resource,id:receipt.batchId,jobId:receipt.jobId}}});
      return {...result,durationMs:performance.now()-started,pairedWaitMs:Math.max(0,receipt.clientPublishedAt-started)};
    }
    if(arrival.started)return safeFailure('duplicate_pcp_arrival');arrival.started=true;
    const results=[];
    try{
      if(plan.steps[2]?.path!=='/rest/v1/rpc/begin_pcp_file_job_v1'||plan.steps[0]?.name!=='archive-pcp-original'||plan.steps[1]?.path!=='/rest/v1/rpc/create_pcp_import_batch')throw new Error('Canonical upload/create/begin must lead the PCP arrival plan.');
      const auditBase={format:'leoflow-arrival-receipt-v1',run_id:fixtureId,source_sha:schemaSha,arrival_key:resource.arrivalKey,actor_slot:event.slot,
        original_path:`${fixtureId}/${resource.arrivalKey}/composition.tsv`,original_sha256:resource.originalSha256};
      const journal=async(phase,values={})=>{const record={...auditBase,phase,...values,received_at:new Date().toISOString()};receipts.push(record);await onReceipt(record);return record;};
      await journal('attempt');
      let admissionContext={...context,requestKey:resource.arrivalKey};
      for(let index=0;index<3;index++){
        const part=await bounded({...plan,steps:[plan.steps[index]]},{session,context:admissionContext});results.push(part);admissionContext=part.context??admissionContext;
        if(!part.success){await journal('admission_failed',{batch_id:admissionContext.batchId??null,job_id:admissionContext.jobId??null,code:part.code??'unknown_ack'});settle(arrival,{error:'paired_pcp_admission_failed'});return combine(results,started);}
        if(index===1){if(!uuid.test(admissionContext.batchId||''))throw new Error('Canonical creation did not return a UUID receipt.');await journal('batch_created',{batch_id:admissionContext.batchId});}
      }
      const {batchId,jobId}=admissionContext;if(!uuid.test(batchId||'')||!uuid.test(jobId||''))throw new Error('Canonical admission did not return UUID receipts.');
      const admittedReceipt=await journal('receiving',{batch_id:batchId,job_id:jobId});
      const bound={...resource,id:batchId,jobId};
      const registration=await bounded({name:'register-arrival-expectation',timeoutMs:25000,steps:[rpc('register_leoflow_load_batch_v1',{p_fixture_id:fixtureId,p_batch_id:batchId,p_expectation:sourceExpectation(bound,{sourceSha:schemaSha,scenario})})]},{session:observerSession,context:{fixtureId,schemaSha}});
      registration.operations=registration.operations.map(o=>({...o,controller:true}));results.push(registration);
      if(!registration.success){settle(arrival,{error:'paired_expectation_failed'});return combine(results,started);}
      const safeReceipt={...admittedReceipt,phase:'registered',registered_at:new Date().toISOString()};
      await onReceipt(safeReceipt);receipts.push(safeReceipt);
      settle(arrival,{batchId,jobId,sectorId:session.sectorId,originalSha256:resource.originalSha256,clientPublishedAt:performance.now()});
      results.push(await bounded({...plan,steps:plan.steps.slice(3)},{session,context:{...context,resource:bound,requestKey:resource.arrivalKey}}));
      return combine(results,started);
    }catch{settle(arrival,{error:'paired_pcp_controller_failed'});return combine([...results,safeFailure('paired_controller_guard_or_journal')],started);}
  };
  return {execute,failArrival,receipts,registerRun:()=>executePlan({name:'register-arrival-run',steps:[rpc('register_leoflow_load_run_v1',{p_parent_fixture:parentFixture,p_run_id:fixtureId,p_source_sha:schemaSha})]},{origin,key,session:observerSession,context:{},baseDir,fetcher,timeoutMs:25000})};
}
