import { readFile,stat,writeFile,appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import {calibrateDatabaseClock,deriveCheckpointVisibility} from './leoflow-progress-visibility.mjs';
import {createScopedReadExecutor} from './leoflow-scoped-read-executor.mjs';
import {createPairedArrivalController} from './leoflow-paired-arrival-controller.mjs';
import {createFactoryArrivalController} from './leoflow-factory-arrival-controller.mjs';
import {independentActors,SHARED_MACHINE_TOPOLOGY} from './leoflow-session-topology.mjs';
import {getConsultationReadApi,consultationReadRequest} from '../../src/lib/consultationReadApi.mjs';
import {
  MATRIX, assertLoadTarget, assertPublicKey, assertDistinctSessions, validatePlan,assertRelativeRequest,
  arrivalSchedule, dispatchArrivals, createSession, executePlan, summarize,
  readPrivateJson, resolveFixturePath, digest, saveReport, sleep,
  REQUIRED_READ_OPERATIONS,readOperation,
} from './leoflow-load-core.mjs';
const authArrivalState=new WeakMap();

export function validateManifest(manifest, profile) {
  const api=getConsultationReadApi(manifest.consultationApi);
  if(manifest.bindingRequired===true)throw new Error('Bind the template to the real staging fixtures/contracts before enabling it.');
  if(manifest.contractVersion!==1 || !/^[a-zA-Z0-9_-]{1,64}$/.test(manifest.fixtureId||'') || !/^[a-f0-9]{40}$/.test(manifest.schemaSha||''))throw new Error('A versioned synthetic fixture manifest with the installed schema SHA is required.');
  if(!manifest.accountsFile || !Array.isArray(manifest.readers) || manifest.readers.length<profile.sessions)throw new Error('Not enough independent reader accounts in the fixture manifest.');
  if(manifest.pairedArrival){
    if(manifest.factoryArrival)throw new Error('Paired and independent factory arrivals cannot be combined.');
    const options=manifest.pairedArrival;
    if(options.version!==1||profile.pcp!==profile.csv||typeof options.receiptFile!=='string'||manifest.originalArchiveMeasured!==true)throw new Error('Paired arrivals require equal PCP/CSV actors, a private receipt journal and measured originals.');
    const arrivals=Math.ceil(profile.durationMs/profile.producerPeriodMs);
    for(let slot=0;slot<profile.pcp;slot++){
      const pcp=manifest.producers?.pcp?.actors?.[slot],csv=manifest.producers?.csv?.actors?.[slot];
      if(!pcp||!csv||pcp.sectorId!==csv.sectorId)throw new Error('Each arrival pair must have distinct actors in the same scoped sector.');
      for(let sequence=0;sequence<arrivals;sequence++){
        const a=pcp.resources?.[sequence],b=csv.resources?.[sequence],key=`nominal-p${slot+1}-n${String(sequence+1).padStart(4,'0')}`;
        if(!a||!b||a.id||a.jobId||b.id||b.jobId||a.arrivalKey!==key||b.arrivalKey!==key||a.contextFile!==b.contextFile||a.contextSha256!==b.contextSha256)throw new Error('Paired nominal arrivals require one shared immutable source context and no precreated batch/job.');
      }
    }
  }
  if(manifest.factoryArrival){
    const options=manifest.factoryArrival;
    const requested200=options.measurementProfile==='simultaneous-200-15m-v1'&&profile.sessions===200&&profile.durationMs===900000&&profile.producerPeriodMs===1800000;
    if(options.version!==1||options.finalOracleRequired!==true||typeof options.receiptFile!=='string'||manifest.originalArchiveMeasured!==true
      ||manifest.machineTopology!==SHARED_MACHINE_TOPOLOGY||!(profile.sessions===100&&!options.measurementProfile||requested200)||profile.pcp!==3||profile.csv!==7)throw new Error('Factory arrivals require100 machines or the explicit200-machine/15-minute single burst, including3PCP+7CSV, measured originals, a receipt journal and an independent final oracle.');
    const arrivals=Math.ceil(profile.durationMs/profile.producerPeriodMs),csvTargets=[];
    for(const kind of ['pcp','csv'])for(let slot=0;slot<(kind==='pcp'?3:7);slot++){
      const actor=manifest.producers?.[kind]?.actors?.[slot];
      if(!actor)throw new Error('Factory producer is missing.');
      for(let sequence=0;sequence<arrivals;sequence++){
        const r=actor.resources?.[sequence],expected=`factory-${kind==='pcp'?'p':'c'}${slot+1}-n${String(sequence+1).padStart(4,'0')}`;
        if(!r||r.arrivalKey!==expected||!r.contextFile||!/^[a-f0-9]{64}$/.test(r.contextSha256||'')
          ||kind==='pcp'&&(r.id||r.jobId)||kind==='csv'&&!/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(r.id||''))throw new Error('Factory sources require immutable contexts, fresh PCP admission and seeded CSV targets.');
        if(kind==='csv'&&sequence===0)csvTargets.push(r.id);
        if(kind==='csv'&&r.id!==actor.resources[0].id)throw new Error('Each CSV machine must update its own same seeded target.');
      }
    }
    if(new Set(csvTargets).size!==7)throw new Error('Seven CSV machines require seven distinct existing targets.');
  }
  if(!manifest.observer?.credential || !manifest.environmentProbe || !manifest.queue || !manifest.integrity?.before || !manifest.integrity?.after)throw new Error('An independent observer, staging marker, canonical queue and before/after integrity checks are required.');
  if(!Array.isArray(manifest.actions) || manifest.actions.length===0)throw new Error('Real consultation HTTP actions are required.');
  if(profile.sessions>=100&&!manifest.openingPlan)throw new Error('100+ profiles must model the real one-RPC initial consultation opening.');
  if(manifest.openingPlan){validatePlan(manifest.openingPlan,true);if(manifest.openingPlan.steps.length!==1||manifest.openingPlan.steps[0].path!==`/rest/v1/rpc/${api.initial}`)throw new Error('Opening must use the selected real initial snapshot RPC.');}
  if(new Set(manifest.actions.map(action=>action.name)).size!==manifest.actions.length)throw new Error('Read action names must be unique so mandatory SLOs cannot be merged.');
  for(const plan of manifest.actions){
    validatePlan(plan,true);
    for(const step of plan.steps){
      const request=consultationReadRequest(step.path);
      if(request&&request.api!==(manifest.consultationApi??'paged-v2'))throw new Error('Consultation actions must use the selected read API consistently.');
    }
  }
  if(profile.sessions>=100&&!manifest.revisionPolling)throw new Error('100+ reader profiles must include the visible browser resource-revision polling traffic.');
  if(manifest.revisionPolling){
    validatePlan(manifest.revisionPolling.plan,true);
    if(!(manifest.revisionPolling.intervalMs>=4000&&manifest.revisionPolling.intervalMs<=4200))throw new Error('Visible resource revision polling cannot be disabled or slowed in a measured profile.');
    if(manifest.revisionPolling.plan.steps.length!==1||manifest.revisionPolling.plan.steps[0].path!==`/rest/v1/rpc/${api.revision}`)throw new Error('Recurring consultation polling must use only the selected lightweight resource revision RPC.');
    arrivalSchedule({...profile,revisionPollMs:manifest.revisionPolling.intervalMs,revisionPollJitterMs:manifest.revisionPolling.jitterMs??0});
  }
  const coverage=new Set([...manifest.actions,...(manifest.openingPlan?[manifest.openingPlan]:[])].flatMap(plan=>plan.steps.map(step=>readOperation(step.path,step.body))));
  if(REQUIRED_READ_OPERATIONS.some(operation=>!coverage.has(operation)))throw new Error('The workload must exercise summary, first composition page and missing RPCs separately.');
  if(!Array.isArray(manifest.isolationChecks)||manifest.isolationChecks.length<2)throw new Error('At least two real, read-only negative isolation checks are required.');
  for(const check of manifest.isolationChecks){validatePlan(check.plan);for(const step of check.plan.steps)assertRelativeRequest(step,true);if(!manifest.readers.slice(0,profile.sessions).some(reader=>reader.credential===check.credential)&&!manifest.producers?.pcp?.actors?.slice(0,profile.pcp).some(actor=>actor.credential===check.credential)&&!manifest.producers?.csv?.actors?.slice(0,profile.csv).some(actor=>actor.credential===check.credential))throw new Error('Isolation check actor is outside the current independent session profile.');}
  for(const plan of [manifest.environmentProbe,manifest.queue,manifest.integrity.before,manifest.integrity.after])validatePlan(plan,true);
  if(!manifest.integrity.after.steps.some(step=>step.expect.assertions?.length))throw new Error('Canonical integrity assertions cannot be empty.');
  const actors=[...manifest.readers.slice(0,profile.sessions),manifest.observer];
  for(const [kind,count] of [['pcp',profile.pcp],['csv',profile.csv]]) {
    const producer=manifest.producers?.[kind];
    if(count && (!producer || !Array.isArray(producer.actors) || producer.actors.length<count))throw new Error(`Not enough ${kind} producer accounts/plans.`);
    if(count) {
      validatePlan(producer.plan);
      if(profile.sessions>=100&&!producer.plan.steps.some(step=>step.checkpoint))throw new Error('Mixed 100+ profiles must observe real server job checkpoints.');
      if(!producer.plan.steps.some(step=>step.receipt===true) || !producer.plan.steps.some(step=>step.poll))throw new Error('Mixed plans must measure durable receipt and terminal job state.');
      const arrivals=Math.ceil(profile.durationMs/profile.producerPeriodMs);
      if(producer.plan.allowFixtureReuse!==true&&producer.actors.slice(0,count).some(actor=>!Array.isArray(actor.resources)||actor.resources.length<arrivals))throw new Error('Each offered nominal file needs its own staged fixture/version; cyclic duplicate files do not prove sustained processing.');
      if(producer.plan.allowFixtureReuse!==true){
        const resources=producer.actors.slice(0,count).flatMap(actor=>actor.resources.slice(0,arrivals)),hashes=resources.map(resource=>resource.sourceFileSha256);
        // A valid header-only zero declaration has identical bytes across
        // different compositions. Deduplication is scoped to its target batch.
        const identities=resources.map(resource=>kind==='csv'?`${resource.id||resource.batchId||(manifest.pairedArrival?resource.arrivalKey:'')}:${resource.sourceFileSha256}`:resource.sourceFileSha256);
        if(hashes.some(hash=>!/^[a-f0-9]{64}$/.test(hash||''))||new Set(identities).size!==identities.length)throw new Error('Each nominal file arrival requires a distinct original source/target binding; copying resource entries cannot fake new files.');
      }
      actors.push(...producer.actors.slice(0,count));
    }
  }
  independentActors(manifest,profile);
  if(manifest.machineTopology===SHARED_MACHINE_TOPOLOGY&&(profile.pcp||profile.csv)&&![1800000,3600000].includes(profile.producerPeriodMs))throw new Error('The factory profile requires30-minute or60-minute file arrivals per machine.');
  for(const actor of actors.filter(actor=>actor!==manifest.observer))if(!Array.isArray(actor.resources)||!actor.resources.length)throw new Error('Each actor requires scoped synthetic resources.');
  if(profile.cacheMode!=='unprimed'&&profile.cacheMode!=='client-warmed')throw new Error('Cache mode must be unprimed or client-warmed.');
  if(!['popular','distributed'].includes(profile.resourceMode))throw new Error('Invalid resource concentration profile.');
  arrivalSchedule(profile);
}

function publicResult(result) {
  const {context:ignored,...safe}=result;
  return safe;
}

// Retain enough evidence to distinguish a failed assertion from an observer
// timeout without copying the canonical payload, Auth context or server text.
function observerEvidence(result) {
  return {success:result.success,code:result.code||null,server_code:result.serverCode||null,
    elapsed_ms:Math.round(result.observerDurationMs),requests:result.requests,
    operations:(result.operations||[]).map((operation,index)=>({index,success:operation.success,
      status:operation.status??null,code:operation.code||null,server_code:operation.serverCode||null,
      elapsed_ms:Math.round(operation.latencyMs)}))};
}

const sloPassed=summary=>Boolean(summary&&summary.started>0&&summary.failed===0&&summary.dropped===0&&summary.p95_ms!==null&&summary.p99_ms!==null&&summary.p95_ms<=2000&&summary.p99_ms<=5000);
export function evaluateReadSlos({aggregate,byAction,byReadOperation,actionNames,requiredOperations=REQUIRED_READ_OPERATIONS}){
  const actions=Object.fromEntries(actionNames.map(name=>[name,sloPassed(byAction[name])]));
  const operations=Object.fromEntries(requiredOperations.map(name=>[name,sloPassed(byReadOperation[name])]));
  return {passed:sloPassed(aggregate)&&Object.values(actions).every(Boolean)&&Object.values(operations).every(Boolean),actions,operations};
}
export function evaluateReceiptPhases(operations){
  const receipts=operations.filter(operation=>operation.receipt);
  const phases=Object.fromEntries([...new Set(receipts.map(operation=>operation.name))].map(name=>[name,summarize(receipts.filter(operation=>operation.name===name).map(operation=>({...operation,latencyMs:operation.receiptMs})))]));
  return {phases,passed:Object.values(phases).every(phase=>phase.failed===0&&phase.dropped===0&&phase.p95_ms!==null&&phase.p95_ms<=2000)};
}

export async function runLoad({manifest,manifestPath,profile,key,confirmation,fetcher=fetch,sessionCache=new Map()}) {
  validateManifest(manifest,profile);
  const origin=assertLoadTarget(manifest.target,confirmation);assertPublicKey(key);
  const baseDir=resolveFixturePath(manifestPath,'.');
  const credentials=await readPrivateJson(resolveFixturePath(manifestPath,manifest.accountsFile));
  const actors=independentActors(manifest,profile);
  const authStarted=performance.now(),sessions=[];
  let reusedSessions=0;
  // Auth admission is independent of the later 100-way read burst. A matrix
  // reuses each actor's OWN session; it never shares one principal/cache.
  const spacing=manifest.authSpacingMs??2100;
  if(!(spacing>=0&&spacing<=60000))throw new Error('Invalid Auth arrival spacing.');
  for(const actor of actors) {
    const cacheKey=JSON.stringify([origin,actor.credential,actor.sectorId]);
    let session=sessionCache.get(cacheKey);
    if(session){await session.refresh();reusedSessions+=1;}
    else{
      const last=authArrivalState.get(sessionCache);
      if(last!==undefined&&performance.now()-last<spacing)await sleep(spacing-(performance.now()-last));
      session=await createSession({origin,key,sectorId:actor.sectorId,credential:credentials[actor.credential],fetcher});
      authArrivalState.set(sessionCache,performance.now());sessionCache.set(cacheKey,session);
    }
    sessions.push(session);
  }
  assertDistinctSessions(sessions);
  const authSetupMs=performance.now()-authStarted;
  const sessionByCredential=new Map(actors.map((actor,index)=>[actor.credential,sessions[index]]));
  const observerSession=sessionByCredential.get(manifest.observer.credential);
  const observerContext={fixtureId:manifest.fixtureId,schemaSha:manifest.schemaSha};
  let arrivalController=null;
  if(manifest.pairedArrival){
    const options=manifest.pairedArrival;
    if(options.version!==1||profile.pcp!==profile.csv||!options.receiptFile||manifest.originalArchiveMeasured!==true)throw new Error('Paired arrivals require equal PCP/CSV actors, a new private receipt journal and measured originals.');
    const receiptFile=resolveFixturePath(manifestPath,options.receiptFile);
    if(!receiptFile.startsWith('/private/tmp/'))throw new Error('Runtime arrival receipts belong in the private temporary run directory.');
    await writeFile(receiptFile,'',{mode:0o600,flag:'wx'});
    arrivalController=createPairedArrivalController({fixtureId:manifest.fixtureId,parentFixture:options.parentFixture,schemaSha:manifest.schemaSha,origin,key,observerSession,scenario:options.scenario,baseDir,fetcher,maxWaitMs:options.maxWaitMs??900000,
      onReceipt:receipt=>appendFile(receiptFile,JSON.stringify(receipt)+'\n',{mode:0o600})});
    if(!(await arrivalController.registerRun()).success)throw new Error('Staging arrival run registration failed before workload.');
  }
  if(manifest.factoryArrival){
    const options=manifest.factoryArrival,receiptFile=resolveFixturePath(manifestPath,options.receiptFile);
    if(!receiptFile.startsWith('/private/tmp/'))throw new Error('Factory receipts belong in the private temporary run directory.');
    await writeFile(receiptFile,'',{mode:0o600,flag:'wx'});
    arrivalController=createFactoryArrivalController({fixtureId:manifest.fixtureId,parentFixture:options.parentFixture,schemaSha:manifest.schemaSha,
      origin,key,observerSession,baseDir,fetcher,onReceipt:receipt=>appendFile(receiptFile,JSON.stringify(receipt)+'\n',{mode:0o600})});
    if(!(await arrivalController.registerRun()).success)throw new Error('Factory run registration failed before workload.');
  }
  const observe=async(plan,before={})=>{
    const started=performance.now();
    const result=await executePlan(plan,{origin,key,session:observerSession,context:observerContext,baseDir,fetcher,readOnly:true,before});
    return {...result,observerDurationMs:performance.now()-started};
  };
  const probe=structuredClone(manifest.environmentProbe);
  probe.steps.at(-1).expect.assertions=[...(probe.steps.at(-1).expect.assertions||[]),
    {path:'environment',equals:manifest.target.classification},{path:'project_ref',equals:manifest.target.projectRef},
    {path:'fixture_id',equals:manifest.fixtureId},{path:'schema_sha',equals:manifest.schemaSha}];
  if(!(await observe(probe)).success)throw new Error('Staging marker/fixture/schema preflight failed; workload was not started.');
  const baseline=await observe(manifest.integrity.before);
  if(!baseline.success)throw new Error('Independent canonical baseline failed; workload was not started.');
  const checkIsolation=async()=>{
    const results=[];for(const check of manifest.isolationChecks){const result=await executePlan(check.plan,{origin,key,session:sessionByCredential.get(check.credential),context:{...observerContext,resource:check.resource||{}},baseDir,fetcher,readOnly:true});results.push({name:check.plan.name,passed:result.success,requests:result.requests,code:result.code||null});}return results;
  };
  const isolationBefore=await checkIsolation();if(isolationBefore.some(check=>!check.passed))throw new Error('Real negative isolation preflight failed; workload was not started.');
  const resource=(actor,sequence,kind='read')=>kind==='read'?actor.resources[profile.resourceMode==='popular'?0:sequence%actor.resources.length]:actor.resources[sequence%actor.resources.length];
  const readExecutor=manifest.openingPlan?createScopedReadExecutor({openingPlan:manifest.openingPlan,origin,key,baseDir,fetcher,timeoutMs:manifest.readTimeoutMs||15000}):null;
  let warmup=null;
  if(profile.cacheMode==='client-warmed') {
    const results=await Promise.all(manifest.readers.slice(0,profile.sessions).map((actor,slot)=>readExecutor?readExecutor({session:sessionByCredential.get(actor.credential),resource:resource(actor,0),plan:manifest.openingPlan,forceOpening:true,context:observerContext}):executePlan(manifest.actions[slot%manifest.actions.length],{
      origin,key,session:sessionByCredential.get(actor.credential),context:{...observerContext,resource:resource(actor,0),iteration:0},baseDir,fetcher,readOnly:true,
    })));
    if(results.some(result=>!result.success))throw new Error('Client warm-up failed; workload was not started.');
    warmup={actions:results.length,requests:results.reduce((count,result)=>count+result.requests,0)};
  }
  const queueSamples=[],queueErrors=[],clockCalibrations=[];
  const loadStarted=performance.now();
  let workloadDone=false;
  const sampleQueue=async()=>{
    const sentAtMs=Date.now(),sentMonotonic=performance.now();
    const result=await observe(manifest.queue);
    const receivedAtMs=Date.now(),elapsedMs=performance.now()-sentMonotonic;
    const captured=result.context;
    if(!result.success || !['queued','processing','oldestAgeMs'].every(key=>typeof captured?.[key]==='number'&&Number.isFinite(captured[key])&&captured[key]>=0)) {
      queueErrors.push({at_ms:Math.round(performance.now()-loadStarted),code:result.code||'invalid_queue_snapshot'});return null;
    }
    const calibration=calibrateDatabaseClock({sentAtMs,receivedAtMs,elapsedMs,serverNow:captured.serverNow});clockCalibrations.push(calibration);
    if(!calibration.valid){queueErrors.push({at_ms:Math.round(performance.now()-loadStarted),code:'database_clock_calibration_invalid'});return null;}
    const sample={at_ms:Math.round(performance.now()-loadStarted),queued:captured.queued,processing:captured.processing,oldest_age_ms:captured.oldestAgeMs,...(Number.isFinite(captured.receivingUnaccepted)?{receiving_unaccepted:captured.receivingUnaccepted}:{}),...(Number.isFinite(captured.excludedFaultJobs)?{excluded_fault_jobs:captured.excludedFaultJobs}:{})};
    queueSamples.push(sample);return sample;
  };
  if(!await sampleQueue())throw new Error('Canonical queue/server-clock preflight failed; workload was not started.');
  const observerLoop=(async()=>{
    while(!workloadDone){await sleep(manifest.queueIntervalMs||5000);if(!workloadDone)await sampleQueue();}
  })();
  const revisionPolling=manifest.revisionPolling;
  const scheduled=arrivalSchedule({...profile,...(revisionPolling?{revisionPollMs:revisionPolling.intervalMs,revisionPollJitterMs:revisionPolling.jitterMs??0}:{})});
  const dispatchStartedAt=performance.now();
  const dispatch=await dispatchArrivals(scheduled,async event=>{
    const readerEvent=event.kind==='read'||event.kind==='revision';
    const actor=readerEvent?manifest.readers[event.slot]:manifest.producers[event.kind].actors[event.slot];
    const plan=event.kind==='revision'?revisionPolling.plan:event.kind==='read'?manifest.actions[(event.slot+event.sequence)%manifest.actions.length]:manifest.producers[event.kind].plan;
    let selectedResource=resource(actor,event.sequence,readerEvent?'read':event.kind);
    if(selectedResource.contextFile){
      const filePath=resolveFixturePath(manifestPath,selectedResource.contextFile);
      if((await stat(filePath)).size>64*1024*1024)throw new Error('Fixture context exceeds the private generator bound.');
      const raw=await readFile(filePath);
      if(digest(raw)!==selectedResource.contextSha256)throw new Error('Fixture context hash mismatch.');
      selectedResource={...JSON.parse(raw.toString()),...selectedResource};
    }
    if(plan.fileClass){const actual=plan.fileClass==='pcp'?selectedResource.originalSha256:selectedResource.csv?.[plan.fixtureVariant]?.sha256;
      if(actual!==selectedResource.sourceFileSha256)throw new Error('Nominal file source binding does not match the immutable fixture context.');}
    const context={...observerContext,resource:selectedResource,iteration:event.sequence,actorSlot:event.slot,requestKey:randomUUID()};
    const result=!readerEvent&&arrivalController?await arrivalController.execute({event,plan,session:sessionByCredential.get(actor.credential),context}):readerEvent&&readExecutor?await readExecutor({session:sessionByCredential.get(actor.credential),resource:selectedResource,plan,forceOpening:event.phase==='burst',revisionPoll:event.kind==='revision',offeredAtMs:event.offeredAtMs,context}):await executePlan(plan,{origin,key,session:sessionByCredential.get(actor.credential),
      context,
      baseDir,fetcher,readOnly:readerEvent,timeoutMs:readerEvent?(manifest.readTimeoutMs||15000):900000});
    return {...publicResult(result),action:result.action||plan.name};
  },{maxInFlight:manifest.maxInFlight||500,maxDelayMs:manifest.maxGeneratorDelayMs||1000,onSample:sample=>{if(sample.kind==='pcp'&&!sample.success)arrivalController?.failArrival(sample,sample.code||'paired_pcp_failed');}});
  const dispatchFinishedAt=performance.now();
  workloadDone=true;await observerLoop;
  const drainStarted=performance.now();
  let finalQueue=await sampleQueue();
  while(finalQueue&&(finalQueue.queued+finalQueue.processing)>0&&performance.now()-drainStarted<(manifest.drainTimeoutMs||600000)) {
    await sleep(manifest.queueIntervalMs||5000);finalQueue=await sampleQueue();
  }
  const canonical=await observe(manifest.integrity.after,baseline.context||{});
  const isolationAfter=await checkIsolation();
  const revisionSamples=dispatch.samples.filter(sample=>sample.kind==='revision');
  const eligibleRevisionSamples=revisionSamples.filter(sample=>!sample.gated);
  const snapshotCoverage=readExecutor?.telemetry({startedAt:dispatchStartedAt,finishedAt:dispatchFinishedAt})||[];
  const byKind=Object.fromEntries(['read','revision','pcp','csv'].map(kind=>[kind,summarize(kind==='revision'?eligibleRevisionSamples:dispatch.samples.filter(sample=>sample.kind===kind))]));
  const byAction=Object.fromEntries([...new Set(dispatch.samples.filter(sample=>sample.kind==='read').map(sample=>sample.action||'not_started'))].map(name=>[name,summarize(dispatch.samples.filter(sample=>sample.kind==='read'&&(sample.action||'not_started')===name))]));
  const operations=dispatch.samples.flatMap(sample=>sample.operations||[]);
  const byHttpOperation=Object.fromEntries([...new Set(operations.map(operation=>operation.name))].map(name=>[name,summarize(operations.filter(operation=>operation.name===name))]));
  const readOperations=dispatch.samples.filter(sample=>sample.kind==='read').flatMap(sample=>sample.operations||[]);
  const requiredOperations=[...REQUIRED_READ_OPERATIONS,...(manifest.openingPlan?['initial']:[])];
  const logicalReads=manifest.openingPlan?dispatch.samples.filter(s=>s.kind==='read').flatMap(sample=>(sample.logicalReadOperations||[]).map(readOperation=>({...sample,readOperation}))):readOperations;
  const byReadOperation=Object.fromEntries(requiredOperations.map(name=>[name,summarize(logicalReads.filter(operation=>operation.readOperation===name))]));
  const rawReadAttempts=Object.fromEntries(requiredOperations.map(name=>[name,summarize(readOperations.filter(operation=>operation.readOperation===name))]));
  const receipts=Object.fromEntries(['pcp','csv'].map(kind=>[kind,summarize(dispatch.samples.filter(sample=>sample.kind===kind).map(sample=>({started:sample.started,finished:sample.finished,success:sample.success&&Number.isFinite(sample.receiptMs),latencyMs:sample.receiptMs??sample.latencyMs})))]));
  const {phases:receiptPhases,passed:allReceiptPhasesPassed}=evaluateReceiptPhases(operations);
  const checkpointObservations=dispatch.samples.flatMap(sample=>(sample.checkpoints||[]).map(checkpoint=>({...checkpoint,actor_slot:sample.slot,producer_kind:sample.kind,arrival_sequence:sample.sequence})));
  const expectedCompletions=scheduled.filter(event=>['pcp','csv'].includes(event.kind)).reduce((n,event)=>n+manifest.producers[event.kind].plan.steps.filter(step=>step.checkpoint).length,0);
  const checkpointVisibility=deriveCheckpointVisibility({observations:checkpointObservations,calibrations:clockCalibrations,expectedCompletions});
  const reads=byKind.read;
  const readSlos=evaluateReadSlos({aggregate:reads,byAction,byReadOperation,actionNames:[...manifest.actions,...(manifest.openingPlan?[manifest.openingPlan]:[])].map(action=>action.name),requiredOperations});
  const revisionActions=Object.fromEntries([...new Set(eligibleRevisionSamples.map(s=>s.action||'not_started'))].map(name=>[name,summarize(eligibleRevisionSamples.filter(s=>(s.action||'not_started')===name))]));
  const revisionP95=Object.values(revisionActions).length===0||Object.values(revisionActions).some(a=>a.p95_ms===null)?null:Math.max(0,...Object.values(revisionActions).map(a=>a.p95_ms));
  const revisionObservationBudgetMs=revisionPolling&&revisionP95!==null?revisionPolling.intervalMs+(revisionPolling.jitterMs??0)+revisionP95:null;
  const revisionObservationWithinBudget=!revisionPolling||(byKind.revision.started>0&&byKind.revision.failed===0&&byKind.revision.dropped===0&&revisionObservationBudgetMs!==null&&revisionObservationBudgetMs<=5000);
  const pass=readSlos.passed&&revisionObservationWithinBudget&&
    byKind.pcp.failed===0&&byKind.pcp.dropped===0&&byKind.csv.failed===0&&byKind.csv.dropped===0&&canonical.success&&queueErrors.length===0&&Boolean(finalQueue)&&finalQueue.queued+finalQueue.processing===0&&
    ['pcp','csv'].every(kind=>profile[kind]===0||(receipts[kind].failed===0&&receipts[kind].p95_ms!==null&&receipts[kind].p95_ms<=2000))&&isolationAfter.every(check=>check.passed);
  const allSamples=dispatch.samples.map(sample=>({kind:sample.kind,phase:sample.phase,slot:sample.slot,sequence:sample.sequence,action:sample.action,started:sample.started,finished:sample.finished,success:sample.success,
    gated:Boolean(sample.gated),gate_reason:sample.gateReason||null,shared_initial:Boolean(sample.sharedInitial),shared_initial_wait_ms:Math.round(sample.sharedInitialWaitMs||0),
    delay_ms:Math.round(sample.delayMs),latency_ms:Math.round(sample.latencyMs),receipt_ms:sample.receiptMs===undefined?null:Math.round(sample.receiptMs),uploaded_bytes:sample.uploadedBytes||0,job_duration_ms:sample.kind==='read'?null:Math.round(sample.durationMs||0),code:sample.code,requests:sample.requests||0,request_bytes:sample.requestBytes||0,response_bytes:sample.responseBytes||0,http_429:sample.http429||0}));
  return {format:'leoflow-100-machines-load-v1',recorded_at:new Date().toISOString(),productionWrites:false,target:{classification:manifest.target.classification,project_ref:manifest.target.projectRef},
    fixture_id:manifest.fixtureId,schema_sha:manifest.schemaSha,manifest_sha256:digest(JSON.stringify(manifest)),profile:{...profile,offered_read_actions_per_second:profile.sessions*1000/profile.periodMs},
    original_archive_measured:manifest.originalArchiveMeasured??null,
    paired_arrival_receipts:manifest.pairedArrival?arrivalController?.receipts||[]:[],
    factory_arrival_receipts:manifest.factoryArrival?arrivalController?.receipts||[]:[],
    independent_factory_oracle_required:Boolean(manifest.factoryArrival),
    factory_admissions_blocked:arrivalController?.admissionsBlocked?.()||false,
    independent_authenticated_readers:profile.sessions,independent_authenticated_actors:sessions.length,independent_authenticated_machines:manifest.machineTopology===SHARED_MACHINE_TOPOLOGY?profile.sessions:sessions.length-1,technical_observer_sessions:1,machine_topology:manifest.machineTopology||'distinct-producers',uploaders_within_readers:manifest.machineTopology===SHARED_MACHINE_TOPOLOGY?profile.pcp+profile.csv:0,auth_setup_ms:Math.round(authSetupMs),reused_independent_auth_sessions:reusedSessions,warmup,
    revision_polling:revisionPolling?{included:true,base_interval_ms:revisionPolling.intervalMs,jitter_ms:revisionPolling.jitterMs??0,nominal_requests_per_second:profile.sessions/(revisionPolling.intervalMs+(revisionPolling.jitterMs??0)/2)*1000,
      offered_poll_arrivals:revisionSamples.length,gated_before_initial_revision:revisionSamples.filter(s=>s.gated).length,
      eligible_poll_arrivals:eligibleRevisionSamples.filter(s=>s.started).length,dropped_poll_arrivals:revisionSamples.filter(s=>!s.started).length,
      actual_revision_http_requests:eligibleRevisionSamples.flatMap(s=>s.operations||[]).filter(o=>o.readOperation==='revision').length,
      scopes_with_initial_revision:snapshotCoverage.filter(s=>s.initial_revision_ready).length,
      scopes_with_post_ready_poll:snapshotCoverage.filter(s=>s.eligible_polls_after_ready>0).length,
      initial_snapshot_coverage:snapshotCoverage,
      interval_plus_request_p95_ms:revisionObservationBudgetMs,revision_detection_budget_passed:revisionObservationWithinBudget,rendered_progress_slo_proven:false}: {included:false},
    elapsed_ms:Math.round(dispatch.elapsedMs),by_kind:byKind,by_action:byAction,by_http_operation:byHttpOperation,by_required_read_operation:byReadOperation,raw_required_read_attempts:rawReadAttempts,required_read_slos:readSlos,by_revision_action:revisionActions,durable_receipts:receipts,durable_receipt_phases:receiptPhases,
    read_recovery:{transient_revision_errors:dispatch.samples.reduce((n,s)=>n+(s.transientRevisionErrors||0),0),controlled_resnapshots:dispatch.samples.reduce((n,s)=>n+(s.controlledResnapshots||0),0),shared_initial_arrivals:dispatch.samples.filter(s=>s.kind==='read'&&s.sharedInitial).length,latency_basis:'Original offered arrival through coherent final result, including shared-initial waits; each physical HTTP attempt is counted once. Gated pre-summary polls are separate and are never successful HTTP samples.'},
    completed_jobs_per_second:{pcp:byKind.pcp.succeeded/(dispatch.elapsedMs/1000),csv:byKind.csv.succeeded/(dispatch.elapsedMs/1000)},
    measured_read_actions_per_second:reads.started/(dispatch.elapsedMs/1000),requests_per_read_action:reads.started?reads.request_count/reads.started:null,
    queue:{samples:queueSamples,errors:queueErrors,final:finalQueue,peak_queued:queueSamples.reduce((peak,sample)=>Math.max(peak,sample.queued),0),drain_ms:Math.round(performance.now()-drainStarted)},
    integrity:{baseline_passed:baseline.success,final_passed:canonical.success,
      baseline:observerEvidence(baseline),final:observerEvidence(canonical)},api_profile_passed:pass&&allReceiptPhasesPassed&&(!checkpointVisibility.required||checkpointVisibility.passed),
    isolation:{before:isolationBefore,after:isolationAfter},
    checkpoint_observations:checkpointObservations,database_clock:{calibrations:clockCalibrations},api_checkpoint_visibility:checkpointVisibility,
    consultation_api:manifest.consultationApi??'paged-v2',
    minimum_profile_exercised:profile.sessions===100&&profile.durationMs>=1800000&&profile.pcp===3&&profile.csv===7&&manifest.machineTopology===SHARED_MACHINE_TOPOLOGY&&[1800000,3600000].includes(profile.producerPeriodMs),
    capacity_certification:'NOT_CERTIFIED_BY_API_HARNESS',
    limitations:['API generator; browser rendering/interaction/long tasks/memory require desktop and 390 px browser tests during the same run.','Unprimed does not flush database/CDN caches. Client-warmed measures explicit API warm-up only.','Canonical correctness is limited to the independent assertions and seeded scopes recorded in the manifest.','No automatic retry of mutation or lost acknowledgement; recovery/fault scenarios require explicit receipt/checkpoint plans.',...(manifest.profileLimitations||[])],samples:allSamples};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const {values}=parseArgs({options:{manifest:{type:'string'},output:{type:'string'},sessions:{type:'string',default:'100'},matrix:{type:'string'},'duration-seconds':{type:'string',default:'1800'},pcp:{type:'string',default:'3'},csv:{type:'string',default:'7'},cache:{type:'string',default:'unprimed'},resources:{type:'string',default:'distributed'},help:{type:'boolean',default:false}}});
    if(values.help){console.log('node tests/load/leoflow-100-machines.mjs --manifest /secure/fixture.json --output /secure/evidence.json --sessions 100 --duration-seconds 1800 --pcp 3 --csv 7 [--matrix 1,10,25,50,100,150,200] [--cache client-warmed] [--resources popular]');}
    else {
      if(!values.manifest||!values.output)throw new Error('Explicit fixture manifest and private output paths are required.');
      const manifestPath=resolve(values.manifest),manifest=JSON.parse(await readFile(manifestPath,'utf8'));
      const matrix=values.matrix?values.matrix.split(',').map(Number):[Number(values.sessions)];
      if(matrix.some(value=>!MATRIX.includes(value)))throw new Error('Use the documented session matrix: 1/10/25/50/100/150/200.');
      const profiles=matrix.map(sessions=>({sessions,durationMs:Number(values['duration-seconds'])*1000,periodMs:manifest.periodMs||5000,burst:true,pcp:Number(values.pcp),csv:Number(values.csv),producerPeriodMs:manifest.producerPeriodMs||60000,cacheMode:values.cache,resourceMode:values.resources}));
      for(const profile of profiles)validateManifest(manifest,profile);
      const reports=[],sessionCache=new Map();
      for(const profile of profiles){
        if(profile.sessions>100&&!reports.some(report=>report.profile.sessions===100&&report.api_profile_passed))throw new Error('A successful 100-reader profile in this matrix is required before 150/200.');
        const report=await runLoad({manifest,manifestPath,profile,key:process.env.LEOFLOW_LOAD_PUBLISHABLE_KEY,confirmation:process.env.LEOFLOW_LOAD_CONFIRM,sessionCache});reports.push(report);
        await saveReport(resolve(values.output),{matrix:MATRIX.map(sessions=>({sessions,status:reports.some(report=>report.profile.sessions===sessions)?'executed':'not_executed'})),reports});
        console.log(JSON.stringify({sessions:profile.sessions,api_profile_passed:report.api_profile_passed,minimum_profile_exercised:report.minimum_profile_exercised,capacity_certification:report.capacity_certification,read:report.by_kind.read}));
        if(!report.api_profile_passed)break;
      }
      if(reports.some(report=>!report.api_profile_passed))process.exitCode=1;
    }
  }catch(error){console.error(error instanceof SyntaxError?'Invalid manifest JSON.':error.message);process.exitCode=1;}
}
