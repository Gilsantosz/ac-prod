import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createPairedArrivalController,pairedArrivalPcpPlan} from './leoflow-paired-arrival-controller.mjs';
import {writeSyntheticFiles} from './leoflow-synthetic-files.mjs';
import {durableCsvPlan} from './leoflow-durable-plans.mjs';
import {prepareArrivalManifest} from './leoflow-capacity-prepare-arrivals.mjs';
import {planCapacityRun} from './leoflow-capacity-prepare-run.mjs';
import {validateManifest} from './leoflow-100-machines.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
const origin='https://smnsihksrhzbkhcbdjfu.supabase.co',key='sb_publishable_conformance',source='e'.repeat(40),parent='capacity-parent',fixture=parent+'-arrival';
const sector=randomUUID(),session=token=>({subject:randomUUID(),session:randomUUID(),sectorId:sector,accessToken:token,refresh:async()=>{}});
const observer=session('observer'),pcp=session('pcp'),csv=session('csv');
const response=(data,status=200)=>new Response(JSON.stringify(data),{status});
async function data(){const dir=await mkdtemp('/private/tmp/leoflow-arrival-conformance-'),files=await writeSyntheticFiles({directory:dir+'/data',runTag:fixture,volumes:[1000]});return {dir,resource:{...JSON.parse(await readFile(files.volumes[0].context_file,'utf8')),arrivalKey:'nominal-p1-n0001'}};}

test('arrival-time archive/create/begin, observer registration and independent CSV rendezvous precede acceptance without credential sharing',async()=>{
  const {dir,resource}=await data(),batch=randomUUID(),job=randomUUID(),preview=randomUUID(),apply=randomUUID(),importId=randomUUID(),calls=[],journal=[];
  let archived=false,created=false,registered=false;
  const fetcher=async(url,options)=>{
    const path=new URL(url).pathname,body=options.body&&typeof options.body==='string'?JSON.parse(options.body):null,auth=options.headers.Authorization;calls.push(path);
    if(path.startsWith('/storage/v1/object/')){assert.equal(auth,'Bearer pcp');assert.equal(created,false);archived=true;return response({Key:'canonical-original'});}
    if(path.endsWith('/create_pcp_import_batch')){assert.equal(archived,true);assert.equal(auth,'Bearer pcp');assert.equal(body.p_file.raw_xml_storage_path,fixture+'/'+resource.arrivalKey+'/composition.tsv');created=true;return response({id:batch});}
    if(path.endsWith('/begin_pcp_file_job_v1')){assert.equal(created,true);assert.equal(body.p_batch_id,batch);return response({job_id:job,state:'receiving'});}
    if(path.endsWith('/register_leoflow_load_batch_v1')){assert.equal(auth,'Bearer observer');assert.equal(body.p_expectation.original_uids.length,1000);assert.equal(body.p_expectation.images[0].storage_path,batch+'/'+resource.arrivalKey+'/'+resource.images[0].fileKey);registered=true;return response({registered:true});}
    if(path.endsWith('/stage_pcp_file_job_part_v1')){assert.equal(auth,'Bearer pcp');assert.equal(registered,true);assert.equal(body.p_job_id,job);return response({job_id:job});}
    if(path.endsWith('/accept_pcp_file_job_v1')){assert.equal(registered,true);return response({job_id:job,durable:true});}
    if(path.endsWith('/queue_external_packaging_preview_v1')){assert.equal(auth,'Bearer csv');assert.equal(registered,true);assert.equal(body.p_batch_id,batch);return response({job_id:preview});}
    if(path.endsWith('/queue_external_packaging_v1')){assert.equal(auth,'Bearer csv');return response({job_id:apply,kind:'external',durable:true});}
    if(path.endsWith('/get_file_job_v1')){const id=body.p_job_id,kind=id===job?'pcp':id===preview?'external_preview':'external';return response({job_id:id,kind,batch_id:batch,resource_id:importId,state:'completed',processed:1000,total:1000,updated_at:new Date().toISOString(),completed_at:new Date().toISOString()});}
    throw Error('Unexpected endpoint '+path);
  };
  try{
    const controller=createPairedArrivalController({fixtureId:fixture,parentFixture:parent,schemaSha:source,origin,key,observerSession:observer,scenario:'few_missing',fetcher,maxWaitMs:1000,onReceipt:async value=>journal.push(value)});
    const pcpPlan=pairedArrivalPcpPlan();assert.equal(pcpPlan.steps.filter(s=>s.forEach?.$value==='resource.images').length,1);
    const context={fixtureId:fixture,schemaSha:source,resource};
    // Launch CSV first: a real open-loop producer may arrive before PCP admission.
    const waiting=controller.execute({event:{kind:'csv',slot:0,sequence:0},plan:durableCsvPlan(),session:csv,context});
    const primary=controller.execute({event:{kind:'pcp',slot:0,sequence:0},plan:{...pcpPlan,steps:pcpPlan.steps.filter(s=>s.forEach?.$value!=='resource.images')},session:pcp,context});
    const [external,physical]=await Promise.all([waiting,primary]);
    assert.equal(physical.success,true,physical.code);assert.equal(external.success,true,external.code);assert.equal(physical.checkpoints.length,1);assert.equal(external.checkpoints.length,2);
    assert.equal(journal.length,4);assert.deepEqual(journal.map(r=>r.phase),['attempt','batch_created','receiving','registered']);assert.equal(journal[2].job_id,job);assert.equal(journal[0].actor_slot,0);assert.equal(JSON.stringify(journal).includes('Bearer'),false);
    assert.equal(physical.operations.filter(o=>o.controller).length,1);assert.ok(physical.uploadedBytes>0);assert.ok(external.pairedWaitMs>=0);
    assert.equal(calls.filter(p=>p.endsWith('create_pcp_import_batch')).length,1);assert.ok(calls.indexOf('/rest/v1/rpc/register_leoflow_load_batch_v1')<calls.indexOf('/rest/v1/rpc/accept_pcp_file_job_v1'));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('nominal manifest preparation creates only local immutable files; runtime pairing rejects precreated IDs or mismatched contexts',async()=>{
  const folder=await mkdtemp('/private/tmp/leoflow-arrival-manifest-'),dir=folder+'/accounts',out=folder+'/run';await mkdir(dir);
  try{
    const a=randomUUID(),b=randomUUID(),actors=[{alias:'reader-001',kind:'reader',id:randomUUID(),sectorId:a},{alias:'pcp-1',kind:'pcp',id:randomUUID(),sectorId:a},{alias:'csv-1',kind:'csv',id:randomUUID(),sectorId:a},{alias:'canonical-observer',kind:'observer',id:randomUUID(),sectorId:a}];
    await writeFile(dir+'/app-manifest-209.json',JSON.stringify({project_ref:'smnsihksrhzbkhcbdjfu',run_tag:parent,sectors:[{letter:'A',id:a},{letter:'B',id:b}],actors}),{mode:0o600});
    const plan=planCapacityRun({parentFixture:parent,runLabel:'local',durationMs:60000,producerPeriodMs:60000,pairs:1});
    const result=await prepareArrivalManifest({directory:dir,outputDirectory:out,sourceSha:source,batchA:randomUUID(),batchB:randomUUID(),plan});
    assert.equal(result.remote_calls,0);assert.equal(result.precreated_batches,0);
    const manifest=JSON.parse(await readFile(result.manifest,'utf8')),profile={sessions:1,durationMs:60000,producerPeriodMs:60000,periodMs:5000,pcp:1,csv:1,burst:true,cacheMode:'unprimed',resourceMode:'popular'};
    validateManifest(manifest,profile);assert.equal(manifest.originalArchiveMeasured,true);
    assert.equal(manifest.producers.pcp.actors[0].resources[0].id,undefined);assert.equal(manifest.producers.pcp.actors[0].resources[0].contextFile,manifest.producers.csv.actors[0].resources[0].contextFile);
    const forged=structuredClone(manifest);forged.producers.csv.actors[0].resources[0].id=randomUUID();assert.throws(()=>validateManifest(forged,profile),/no precreated batch/);
    const split=structuredClone(manifest);split.producers.csv.actors[0].resources[0].contextSha256='f'.repeat(64);assert.throws(()=>validateManifest(split,profile),/shared immutable source/);
  }finally{await rm(folder,{recursive:true,force:true});}
});

test('uncertain canonical admission does not retry or queue CSV; dropped PCP wakes its pair with explicit failure',async()=>{
  const {dir,resource}=await data();let mutations=0,queueCalls=0;
  const fetcher=async(url)=>{const path=new URL(url).pathname;if(path.startsWith('/storage/'))return response({});if(path.endsWith('create_pcp_import_batch')){mutations++;throw Error('ACK lost');}if(path.includes('queue_external'))queueCalls++;throw Error('must not run');};
  try{
    const controller=createPairedArrivalController({fixtureId:fixture,parentFixture:parent,schemaSha:source,origin,key,observerSession:observer,scenario:'few_missing',fetcher,maxWaitMs:100});const context={fixtureId:fixture,schemaSha:source,resource};
    const waiting=controller.execute({event:{kind:'csv',slot:0,sequence:0},plan:durableCsvPlan(),session:csv,context});
    const physical=await controller.execute({event:{kind:'pcp',slot:0,sequence:0},plan:pairedArrivalPcpPlan(),session:pcp,context});
    const external=await waiting;assert.equal(physical.success,false);assert.equal(external.code,'paired_pcp_admission_failed');assert.equal(mutations,1);assert.equal(queueCalls,0);
    assert.deepEqual(controller.receipts.map(r=>r.phase),['attempt','admission_failed']);assert.equal(controller.receipts[0].original_path,fixture+'/'+resource.arrivalKey+'/composition.tsv');assert.equal(controller.receipts[0].original_sha256,resource.originalSha256);
    const next={...context,resource:{...resource,arrivalKey:'nominal-p1-n0002'}};
    const dropped=controller.execute({event:{kind:'csv',slot:0,sequence:1},plan:durableCsvPlan(),session:csv,context:next});controller.failArrival({kind:'pcp',slot:0,sequence:1});assert.equal((await dropped).code,'paired_pcp_not_started');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('known batch receipt survives a lost begin ACK; failed observer registration never accepts PCP or publishes CSV readiness',async()=>{
  const {dir,resource}=await data(),batch=randomUUID(),job=randomUUID();
  try{
    for(const failure of ['begin','registration']){
      let accepts=0,beginCalls=0,createCalls=0;const records=[];
      const fetcher=async(url)=>{const path=new URL(url).pathname;
        if(path.startsWith('/storage/'))return response({});
        if(path.endsWith('create_pcp_import_batch')){createCalls++;return response({id:batch});}
        if(path.endsWith('begin_pcp_file_job_v1')){beginCalls++;if(failure==='begin')throw Error('ACK lost');return response({job_id:job});}
        if(path.endsWith('register_leoflow_load_batch_v1'))return response({code:'42501'},403);
        if(path.endsWith('accept_pcp_file_job_v1'))accepts++;throw Error('No later mutation is allowed');};
      const controller=createPairedArrivalController({fixtureId:fixture,parentFixture:parent,schemaSha:source,origin,key,observerSession:observer,scenario:'few_missing',fetcher,maxWaitMs:100,onReceipt:async r=>records.push(r)});
      const context={fixtureId:fixture,schemaSha:source,resource};
      const waiting=controller.execute({event:{kind:'csv',slot:0,sequence:0},plan:durableCsvPlan(),session:csv,context});
      const physical=await controller.execute({event:{kind:'pcp',slot:0,sequence:0},plan:pairedArrivalPcpPlan(),session:pcp,context});
      assert.equal(physical.success,false);assert.equal((await waiting).success,false);assert.equal(createCalls,1);assert.equal(beginCalls,1);assert.equal(accepts,0);
      assert.equal(records.find(r=>r.phase==='batch_created').batch_id,batch);
      if(failure==='begin'){const failed=records.find(r=>r.phase==='admission_failed');assert.equal(failed.batch_id,batch);assert.equal(failed.job_id,null);}
      else{assert.equal(records.find(r=>r.phase==='receiving').job_id,job);assert.equal(records.some(r=>r.phase==='registered'),false);}
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('foreign stage, shared observer, wrong immutable arrival and timed-out rendezvous fail closed',async()=>{
  assert.throws(()=>createPairedArrivalController({fixtureId:fixture,parentFixture:parent,schemaSha:source,origin:'https://uozuzdfvnufsjsonswag.supabase.co',key,observerSession:observer,scenario:'few_missing'}),/Exact staging/);
  const {dir,resource}=await data();try{
    let requests=0;const controller=createPairedArrivalController({fixtureId:fixture,parentFixture:parent,schemaSha:source,origin,key,observerSession:observer,scenario:'few_missing',fetcher:async()=>{requests++;throw Error('no calls');},maxWaitMs:10});
    const event={kind:'csv',slot:0,sequence:0},context={fixtureId:fixture,schemaSha:source,resource};
    await assert.rejects(controller.execute({event,plan:durableCsvPlan(),session:observer,context}),/identity mismatch/);
    await assert.rejects(controller.execute({event,plan:durableCsvPlan(),session:csv,context:{...context,resource:{...resource,arrivalKey:'nominal-p2-n0001'}}}),/identity mismatch/);
    assert.equal((await controller.execute({event,plan:durableCsvPlan(),session:csv,context})).code,'paired_receipt_timeout');assert.equal(requests,0);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('one original-arrival deadline bounds all PCP admission phases instead of restarting a timeout for each RPC',async()=>{
  const {dir,resource}=await data(),batch=randomUUID(),job=randomUUID(),calls=[];
  const fetcher=async(url,options)=>{const path=new URL(url).pathname;calls.push(path);await delay(40,null,{signal:options.signal});
    if(path.startsWith('/storage/'))return response({});if(path.endsWith('create_pcp_import_batch'))return response({id:batch});if(path.endsWith('begin_pcp_file_job_v1'))return response({job_id:job});throw Error('No later phase allowed');};
  try{
    const controller=createPairedArrivalController({fixtureId:fixture,parentFixture:parent,schemaSha:source,origin,key,observerSession:observer,scenario:'few_missing',fetcher,maxWaitMs:200});
    const result=await controller.execute({event:{kind:'pcp',slot:0,sequence:0},plan:{...pairedArrivalPcpPlan(),timeoutMs:100},session:pcp,context:{fixtureId:fixture,schemaSha:source,resource}});
    assert.equal(result.success,false);assert.equal(result.code,'timeout');assert.equal(calls.some(path=>path.endsWith('register_leoflow_load_batch_v1')),false);assert.equal(calls.some(path=>path.endsWith('accept_pcp_file_job_v1')),false);
    assert.equal(controller.receipts.at(-1).phase,'admission_failed');
  }finally{await rm(dir,{recursive:true,force:true});}
});
