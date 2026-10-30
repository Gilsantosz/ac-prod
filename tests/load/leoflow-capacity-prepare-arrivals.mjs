import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {CAPACITY_PROJECT_REF,assertCapacityFixtureTarget} from './leoflow-capacity-auth-fixture.mjs';
import {planCapacityRun} from './leoflow-capacity-prepare-run.mjs';
import {writeSyntheticFiles} from './leoflow-synthetic-files.mjs';
import {fixtureTemplate} from './leoflow-fixture-template.mjs';
import {pairedArrivalPcpPlan} from './leoflow-paired-arrival-controller.mjs';
import {durableCsvPlan} from './leoflow-durable-plans.mjs';

/** Local bytes/manifest preparation only. No Auth, Storage or database call. */
export async function prepareArrivalManifest({directory,outputDirectory,sourceSha,batchA,batchB,plan}){
  const dir=resolve(directory),out=resolve(outputDirectory),app=JSON.parse(await readFile(join(dir,'app-manifest-209.json'),'utf8'));
  assertCapacityFixtureTarget(app.project_ref);
  if(!out.startsWith('/private/tmp/')||!/^[a-f0-9]{40}$/.test(sourceSha||'')||plan.parentFixture!==app.run_tag||plan.originalArchiveMode!=='arrival_required'||[batchA,batchB].some(id=>!/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(id||'')))throw new Error('Local nominal preparation requires exact staging/source, reviewed quotas, new private directory and existing A/B consultation fixtures.');
  const checked=planCapacityRun({parentFixture:plan.parentFixture,runLabel:plan.runLabel,durationMs:plan.durationMs,producerPeriodMs:plan.producerPeriodMs,pairs:plan.pairs,volumes:plan.volumes,scenario:plan.scenario,...plan.quotas});
  if(JSON.stringify(checked)!==JSON.stringify(plan))throw new Error('Immutable nominal quota plan changed.');
  for(let pair=1;pair<=plan.pairs;pair++){
    const a=app.actors.find(a=>a.alias===`pcp-${pair}`),b=app.actors.find(a=>a.alias===`csv-${pair}`);
    if(!a||!b||a.sectorId!==b.sectorId)throw new Error('Dedicated PCP/CSV scopes are missing.');
  }
  await mkdir(out,{mode:0o700});const resources=[];
  for(const entry of plan.entries){
    const files=await writeSyntheticFiles({directory:join(out,entry.arrivalKey),runTag:plan.fixtureId,volumes:[entry.volume],version:entry.sequence*4+entry.pair}),file=files.volumes[0];
    resources.push({...entry,contextFile:file.context_file,contextSha256:file.context_sha256,pcpSha:file.original_sha256,csvSha:file.csv[plan.scenario].sha256});
  }
  const manifest=fixtureTemplate(),batches=Object.fromEntries(app.sectors.map(s=>[s.id,s.letter==='A'?batchA:batchB]));
  Object.assign(manifest,{bindingRequired:false,fixtureId:plan.fixtureId,schemaSha:sourceSha,accountsFile:join(dir,'accounts-209.private.json'),producerPeriodMs:plan.producerPeriodMs,preparation:plan,originalArchiveMeasured:true,
    target:{classification:'staging',projectRef:CAPACITY_PROJECT_REF,supabaseUrl:`https://${CAPACITY_PROJECT_REF}.supabase.co`,frontendUrl:'http://127.0.0.1:4173'},
    pairedArrival:{version:1,parentFixture:app.run_tag,scenario:plan.scenario,receiptFile:join(out,'arrival-receipts.jsonl'),maxWaitMs:900000},
    readers:app.actors.filter(a=>a.kind==='reader').sort((a,b)=>a.alias.localeCompare(b.alias)).map(a=>({credential:a.alias,sectorId:a.sectorId,resources:[{kind:'general_lot',id:batches[a.sectorId]}]})),
    profileLimitations:['Original upload/create/begin and observer registration are part of measured arrivals; Storage/network/registration errors fail without mutation retry.','Consultation readers use the existing popular 1k batch per sector; this does not exercise 100 distinct lots.','Real B1 image analysis was computed during local corpus preparation, before the measured run.']});
  const observer=app.actors.find(a=>a.alias==='canonical-observer');if(!observer)throw new Error('Dedicated observer is missing.');manifest.observer={credential:observer.alias,sectorId:observer.sectorId};
  manifest.producers=Object.fromEntries(['pcp','csv'].map(kind=>[kind,{plan:kind==='pcp'?pairedArrivalPcpPlan():durableCsvPlan(plan.scenario),actors:Array.from({length:plan.pairs},(_,slot)=>{
    const actor=app.actors.find(a=>a.alias===`${kind}-${slot+1}`);return {credential:actor.alias,sectorId:actor.sectorId,resources:resources.filter(e=>e.pair===slot+1).map(e=>({arrivalKey:e.arrivalKey,contextFile:e.contextFile,contextSha256:e.contextSha256,sourceFileSha256:kind==='pcp'?e.pcpSha:e.csvSha}))};
  })}]));
  const foreign=app.sectors.find(s=>s.id!==manifest.readers[0].sectorId);
  manifest.isolationChecks=[{credential:'reader-001',resource:{id:batches[foreign.id]},plan:{name:'reader-cannot-read-other-sector',steps:[{path:'/rest/v1/rpc/get_order_consultation_summary_v2',body:{p_kind:'general_lot',p_target_id:{$value:'resource.id'}},expect:{status:200,assertions:[{path:'found',equals:false}]}}]}},
    {credential:'reader-001',resource:{id:foreign.id},plan:{name:'reader-cannot-enter-other-sector',steps:[{path:'/rest/v1/rpc/get_active_sector_context_v1',body:{p_sector_id:{$value:'resource.id'}},expect:{status:403}}]}}];
  const path=join(out,'fixture.json');await writeFile(path,JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'});
  return {project_ref:CAPACITY_PROJECT_REF,source_sha:sourceSha,fixture_id:plan.fixtureId,manifest:path,local_only:true,remote_calls:0,precreated_batches:0,totals:plan.totals};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
  const {values}=parseArgs({options:{directory:{type:'string'},output:{type:'string'},'source-sha':{type:'string'},'run-label':{type:'string'},'duration-seconds':{type:'string',default:'1800'},'producer-period-seconds':{type:'string',default:'60'},pairs:{type:'string',default:'4'},volumes:{type:'string',default:'1000'},scenario:{type:'string',default:'few_missing'},'max-batches':{type:'string',default:'8'},'max-pieces':{type:'string',default:'20000'},'max-original-bytes':{type:'string',default:String(32*1024*1024)},'max-image-bytes':{type:'string',default:String(16*1024*1024)},'batch-a':{type:'string'},'batch-b':{type:'string'}}});
  const app=JSON.parse(await readFile(join(values.directory,'app-manifest-209.json'),'utf8'));
  const plan=planCapacityRun({parentFixture:app.run_tag,runLabel:values['run-label'],durationMs:Number(values['duration-seconds'])*1000,producerPeriodMs:Number(values['producer-period-seconds'])*1000,pairs:Number(values.pairs),volumes:values.volumes.split(',').map(Number),scenario:values.scenario,maxBatches:Number(values['max-batches']),maxPieces:Number(values['max-pieces']),maxOriginalBytes:Number(values['max-original-bytes']),maxImageBytes:Number(values['max-image-bytes'])});
  console.log(JSON.stringify(await prepareArrivalManifest({directory:values.directory,outputDirectory:values.output,sourceSha:values['source-sha'],batchA:values['batch-a'],batchB:values['batch-b'],plan})));
}catch(error){console.error(error.message);process.exitCode=1;}}
