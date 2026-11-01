import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertLoadTarget,assertPublicKey,validateIdentity,assertDistinctSessions,arrivalSchedule,dispatchArrivals,summarize,assertRelativeRequest,assertPayload,template,executePlan,readPrivateJson,readOperation } from './leoflow-load-core.mjs';
import { getConsultationReadApi,consultationReadRequest } from '../../src/lib/consultationReadApi.mjs';
import { runLoad,evaluateReadSlos,evaluateReceiptPhases,validateManifest } from './leoflow-100-machines.mjs';

const sectorId='10000000-0000-4000-8000-000000000001';
const sha='a'.repeat(40);
const target={classification:'disposable',projectRef:'local',supabaseUrl:'http://127.0.0.1:54321'};
const publicKey='sb_publishable_conformance_only';
const jwt=(user,role='authenticated')=>`x.${Buffer.from(JSON.stringify({sub:`00000000-0000-4000-8000-${String(user).padStart(12,'0')}`,session_id:`11111111-1111-4111-8111-${String(user).padStart(12,'0')}`,role})).toString('base64url')}.signature`;
const response=(payload,status=200,headers={})=>new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json',...headers}});
const readPlan={name:'summary-first-missing',steps:[
  {path:'/rest/v1/rpc/get_order_consultation_summary_v2',body:{p_kind:'general_lot',p_target_id:{'$value':'resource.batchId'}},capture:{revision:'revision'},expect:{status:200,assertions:[{path:'piece_count',equals:20000}]}},
  {path:'/rest/v1/rpc/list_order_consultation_pieces_v2',body:{p_kind:'general_lot',p_target_id:{'$value':'resource.batchId'},p_revision:{'$value':'revision'},p_after:null,p_limit:100,p_filters:{},p_include_totals:false},expect:{status:200,assertions:[{path:'revision',equals:{'$value':'revision'}},{path:'rows',maximumLength:100}]}},
  {path:'/rest/v1/rpc/list_order_consultation_missing_v2',body:{p_batch_id:{'$value':'resource.batchId'},p_revision:{'$value':'revision'},p_after:null,p_limit:100,p_filters:{},p_include_totals:false},expect:{status:200,assertions:[{path:'revision',equals:{'$value':'revision'}},{path:'rows',maximumLength:100}]}},
]};

test('production and mislabeled targets are blocked before authentication',()=>{
  assert.equal(assertLoadTarget(target,'disposable:local'),'http://127.0.0.1:54321');
  for(const bad of [
    {...target,projectRef:'uozuzdfvnufsjsonswag'},
    {...target,supabaseUrl:'https://leoflow.net'},
    {...target,classification:'staging',projectRef:'stage',supabaseUrl:'https://proxy.example.com'},
    {...target,frontendUrl:'https://leoflow.net'},
    {...target,frontendUrl:'https://ac-prod2.gilsantos-pereira.workers.dev'},
    {...target,supabaseUrl:'http://127.0.0.1:54321/other'},
  ])assert.throws(()=>assertLoadTarget(bad,`${bad.classification}:${bad.projectRef}`));
  assert.throws(()=>assertLoadTarget(target,'disposable:anywhere'));
});
test('privileged key, duplicated principal and shared session cannot fake 100 readers',()=>{
  assertPublicKey(publicKey);
  assert.throws(()=>assertPublicKey('sb_secret_do-not-print'));
  assert.throws(()=>assertPublicKey(jwt(1,'service_role')));
  const one=validateIdentity(jwt(1),'00000000-0000-4000-8000-000000000001');
  const two=validateIdentity(jwt(2),'00000000-0000-4000-8000-000000000002');
  assertDistinctSessions([one,two]);
  assert.throws(()=>assertDistinctSessions([one,one]),/independent/);
  assert.throws(()=>assertDistinctSessions([one,{...two,session:one.session}]),/independent/);
});
test('open schedule offers 100 session burst and 20 actions/s independent of response time',()=>{
  const events=arrivalSchedule({sessions:100,durationMs:30000,pcp:4,csv:4});
  assert.equal(events.filter(event=>event.kind==='read'&&event.phase==='burst').length,100);
  assert.equal(events.filter(event=>event.kind==='read'&&event.dueMs>=5000&&event.dueMs<10000).length,100);
  assert.equal(events.filter(event=>event.kind==='pcp').length,4);
  assert.equal(events.filter(event=>event.kind==='csv').length,4);
  assert.throws(()=>arrivalSchedule({sessions:200,durationMs:7200000,periodMs:100}),/budget/);
});
test('visible resource revision traffic is offered separately from the 20 actions/s workload',()=>{
  const events=arrivalSchedule({sessions:100,durationMs:30000,revisionPollMs:4000,revisionPollJitterMs:200});
  assert.equal(events.filter(event=>event.kind==='read'&&event.dueMs>=5000&&event.dueMs<10000).length,100);
  const first=events.filter(event=>event.kind==='revision'&&event.sequence===1);
  assert.equal(first.length,100);assert.ok(first.every(event=>event.dueMs>=4000&&event.dueMs<=4200));
  const next=events.find(event=>event.kind==='revision'&&event.slot===50&&event.sequence===2);
  assert.equal(next.dueMs,2*first.find(event=>event.slot===50).dueMs);
  assert.throws(()=>arrivalSchedule({sessions:100,durationMs:30000,revisionPollMs:30000}),/browser budget/);
});
test('slow responses cause explicit dropped arrivals rather than silently reducing offered load',async()=>{
  let calls=0;
  const {samples}=await dispatchArrivals(Array.from({length:5},(_,i)=>({kind:'read',slot:i,dueMs:i*5})),async()=>{calls+=1;await new Promise(resolve=>setTimeout(resolve,60));return {success:true};},{maxInFlight:2,maxDelayMs:1000});
  assert.equal(calls,2);assert.equal(samples.length,5);
  const result=summarize(samples);assert.equal(result.dropped,3);assert.equal(result.p95_ms,null);assert.equal(result.p95_unbounded,true);
});
test('fast failures and generator drops remain in p95/p99 SLO evaluation',()=>{
  const samples=Array.from({length:100},()=>({started:true,finished:true,success:true,latencyMs:10}));
  samples[0]={started:true,finished:true,success:false,latencyMs:1,code:'http_500'};
  assert.equal(summarize(samples).failed,1);
  samples[1]={started:false,success:false,latencyMs:0,code:'generator_capacity'};
  assert.equal(summarize(samples).p99_unbounded,true);
});
test('a rare slow summary cannot be hidden by many fast missing/page requests',()=>{
  const fast=()=>({started:true,finished:true,success:true,latencyMs:10});
  const aggregate=summarize([...Array.from({length:1000},fast),{...fast(),latencyMs:3000}]);
  assert.equal(aggregate.p99_ms,10);
  const result=evaluateReadSlos({aggregate,byAction:{summary:summarize([{...fast(),latencyMs:3000}]),missing:summarize([fast()])},byReadOperation:{summary:summarize([{...fast(),latencyMs:3000}]),first_page:summarize([fast()]),missing:summarize([fast()])},actionNames:['summary','missing']});
  assert.equal(result.passed,false);assert.equal(result.operations.summary,false);assert.equal(result.actions.summary,false);
});
test('a slow preview receipt cannot be hidden by a fast application receipt',async()=>{
  const result=evaluateReceiptPhases([{name:'preview',receipt:true,receiptMs:2500,started:true,finished:true,success:true},
    ...Array.from({length:100},()=>({name:'apply',receipt:true,receiptMs:10,started:true,finished:true,success:true}))]);
  assert.equal(result.phases.preview.p95_ms,2500);assert.equal(result.phases.apply.p95_ms,10);assert.equal(result.passed,false);
  const session={sectorId,accessToken:'not-logged',refresh:async()=>{}};
  const measured=await executePlan({name:'two-receipts',steps:['preview','apply'].map(name=>({name,path:'/rest/v1/rpc/'+name,body:{},receipt:true,expect:{status:200}}))},
    {origin:target.supabaseUrl,key:publicKey,session,fetcher:async url=>{if(url.endsWith('preview'))await new Promise(resolve=>setTimeout(resolve,25));return response({durable:true});}});
  assert.equal(measured.receipts.length,2);assert.equal(measured.receiptMs,Math.max(...measured.receipts.map(receipt=>receipt.latencyMs)));
});
test('relative paths, read methods, revision captures and canonical invariants are enforced',()=>{
  assertRelativeRequest({path:'/rest/v1/rpc/get_summary'},true);
  for(const step of [{path:'https://leoflow.net/rest/v1/x'},{path:'/rest/v1/../../../auth/v1/token'},{path:'/rest/v1/rpc/commit_pcp_import'}])assert.throws(()=>assertRelativeRequest(step,true));
  assert.deepEqual(template({id:{'$value':'resource.id'},revision:{'$value':'revision'}},{resource:{id:'0001'},revision:7}),{id:'0001',revision:7});
  assert.throws(()=>template({'$value':'missing'},{}));
  assertPayload({count:7},[{path:'count',sameAsBefore:'snapshot.count'}],{snapshot:{count:7}});
  assert.throws(()=>assertPayload({},[{path:'missing',sameAsBefore:'missing'}],{}));
});
test('request failures count bytes/429; no mutation retry after an uncertain ACK',async()=>{
  let calls=0;
  const session={sectorId,accessToken:'do-not-print',refresh:async()=>{}};
  const result=await executePlan({name:'mutation',steps:[{path:'/rest/v1/rpc/confirm_job',body:{id:'synthetic'},expect:{status:200}}]},
    {origin:target.supabaseUrl,key:publicKey,session,fetcher:async()=>{calls+=1;return response({error:'sensitive-body'},429,{'retry-after':'5'});}});
  assert.equal(calls,1);assert.equal(result.success,false);assert.equal(result.http429,1);assert.equal(result.retryAfter,'5');
  assert.equal(result.retries,0);assert.equal(result.requests,1);assert.ok(result.responseBytes>0);
  assert.equal(result.operations[0].requests,1);assert.equal(result.operations[0].http429,1);assert.equal(result.operations[0].code,'http_429');
  assert.equal(JSON.stringify(result).includes('sensitive-body'),false);
});
test('private credential JSON requires owner-only access and never prints malformed content',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'leoflow-load-credentials-'));
  try{
    const path=join(folder,'credentials.json');await writeFile(path,'{"password":"do-not-print",}',{mode:0o600});
    await assert.rejects(readPrivateJson(path),error=>!error.message.includes('do-not-print'));
    await writeFile(path,'{}');await chmod(path,0o644);await assert.rejects(readPrivateJson(path),/600/);
  }finally{await rm(folder,{recursive:true,force:true});}
});
test('full harness conformance: separate logins, scoped RPCs, queue, terminal receipts and independent integrity',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'leoflow-load-conformance-'));
  let committed=0;const requests=[];
  const users={reader1:1,reader2:2,observer:3,pcp1:4,csv1:5};
  const actor=credential=>({credential,sectorId,resources:[{batchId:'SYNTH-0001'}]});
  const plan=(name,path,capture,assertions=[])=>({name,steps:[{path,body:{},expect:{status:200,assertions},...(capture?{capture}:{})}]});
  const mutation={name:'synthetic-job',timeoutMs:1000,steps:[{path:'/rest/v1/rpc/enqueue_synthetic_job',body:{key:{'$value':'requestKey'}},receipt:true,capture:{jobId:'job_id'},expect:{status:200}},
    {path:'/rest/v1/rpc/get_synthetic_job',body:{id:{'$value':'jobId'}},expect:{status:200},poll:{path:'state',equals:'completed',terminalFailures:['failed'],intervalMs:1,maxMs:500}}]};
  const manifest={contractVersion:1,target,fixtureId:'CONFORMANCE',schemaSha:sha,accountsFile:'credentials.json',authSpacingMs:0,readers:[actor('reader1'),actor('reader2')],observer:actor('observer'),actions:[readPlan],
    environmentProbe:plan('marker','/rest/v1/rpc/get_load_environment'),queue:plan('queue','/rest/v1/rpc/get_load_queue',{queued:'queued',processing:'processing',oldestAgeMs:'oldest_age_ms',serverNow:'server_now'}),queueIntervalMs:5,drainTimeoutMs:100,
    integrity:{before:plan('before','/rest/v1/rpc/get_load_integrity',{baseline:''}),after:plan('after','/rest/v1/rpc/get_load_integrity',null,[{path:'production_entries',sameAsBefore:'baseline.production_entries'},{path:'duplicate_effects',equals:0}])},
    isolationChecks:['reader1','reader2'].map(credential=>({credential,plan:{name:'deny-other-sector',steps:[{path:'/rest/v1/rpc/get_forbidden_resource',body:{},expect:{status:403}}]}})),
    producers:{pcp:{actors:[{...actor('pcp1'),resources:[{batchId:'SYNTH-0001',sourceFileSha256:'1'.repeat(64)},{batchId:'SYNTH-0002',sourceFileSha256:'2'.repeat(64)}]}],plan:mutation},csv:{actors:[{...actor('csv1'),resources:[{batchId:'SYNTH-0003',sourceFileSha256:'3'.repeat(64)},{batchId:'SYNTH-0004',sourceFileSha256:'4'.repeat(64)}]}],plan:mutation}}};
  const profile={sessions:2,durationMs:140,periodMs:100,burst:true,pcp:1,csv:1,producerPeriodMs:100,cacheMode:'unprimed',resourceMode:'distributed'};
  const credentials=Object.fromEntries(Object.keys(users).map(name=>[name,{email:name,password:'private-conformance-password'}]));
  assert.throws(()=>validateManifest({...manifest,actions:[readPlan,readPlan]},profile),/unique/);
  const duplicated=structuredClone(manifest);duplicated.producers.pcp.actors[0].resources[1].sourceFileSha256=duplicated.producers.pcp.actors[0].resources[0].sourceFileSha256;assert.throws(()=>validateManifest(duplicated,profile),/distinct original source/);
  const zeroDeclarations=structuredClone(manifest);zeroDeclarations.producers.csv.actors[0].resources[1].sourceFileSha256=zeroDeclarations.producers.csv.actors[0].resources[0].sourceFileSha256;assert.doesNotThrow(()=>validateManifest(zeroDeclarations,profile));
  try{
    await writeFile(join(folder,'credentials.json'),JSON.stringify(credentials),{mode:0o600});
    const fetcher=async(url,options)=>{
      const path=new URL(url).pathname;requests.push(path);assert.equal(options.redirect,'error');
      if(path==='/auth/v1/token'){const user=users[JSON.parse(options.body).email];return response({access_token:jwt(user),refresh_token:`private-refresh-${user}`,expires_in:3600,user:{id:`00000000-0000-4000-8000-${String(user).padStart(12,'0')}`}});}
      const token=options.headers.Authorization?.slice(7);const subject=token?JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).sub:null;
      if(path==='/auth/v1/user')return response({id:subject});
      assert.equal(options.headers['x-client-info'],`acprod-workspace/1/${sectorId}`);
      if(path.endsWith('get_load_environment'))return response({environment:'disposable',project_ref:'local',fixture_id:'CONFORMANCE',schema_sha:sha});
      if(path.endsWith('get_forbidden_resource'))return response({code:'42501'},403);
      if(path.endsWith('get_load_integrity'))return response({production_entries:0,duplicate_effects:0,committed});
      if(path.endsWith('get_load_queue'))return response({queued:0,processing:0,oldest_age_ms:0,server_now:new Date().toISOString()});
      if(path.endsWith('get_order_consultation_summary_v2'))return response({piece_count:20000,revision:'rev-one'});
      if(path.endsWith('get_order_consultation_initial_v2'))return response({found:true,revision:'rev-one',initial_page:{revision:'rev-one',rows:[{id:'one'}]}});
      if(path.endsWith('get_order_consultation_revision_v2'))return response({found:true,revision:'rev-one'});
      if(path.endsWith('list_order_consultation_pieces_v2')||path.endsWith('list_order_consultation_missing_v2'))return response({revision:'rev-one',rows:[{id:'one'}]});
      if(path.endsWith('enqueue_synthetic_job')){committed+=1;return response({job_id:`job-${committed}`});}
      if(path.endsWith('get_synthetic_job'))return response({state:'completed'});
      throw new Error('Unexpected fixture request');
    };
    const report=await runLoad({manifest,manifestPath:join(folder,'fixture.json'),profile,key:publicKey,confirmation:'disposable:local',fetcher});
    assert.equal(report.independent_authenticated_readers,2);assert.equal(report.independent_authenticated_actors,5);
    assert.equal(requests.filter(path=>path==='/auth/v1/token').length,5);
    assert.equal(report.by_kind.read.scheduled,3);assert.equal(report.by_kind.pcp.scheduled,2);assert.equal(report.by_kind.csv.scheduled,2);
    assert.equal(report.api_profile_passed,true);assert.equal(report.integrity.final_passed,true);assert.equal(report.minimum_profile_exercised,false);
    assert.equal(report.capacity_certification,'NOT_CERTIFIED_BY_API_HARNESS');assert.equal(committed,4);
    const serialized=JSON.stringify(report);
    for(const forbidden of ['private-conformance-password','private-refresh-','access_token','Authorization','reader1'])assert.equal(serialized.includes(forbidden),false);
    const initialManifest={...manifest,openingPlan:{name:'initial-opening',steps:[{path:'/rest/v1/rpc/get_order_consultation_initial_v2',body:{},capture:{revision:'revision'},expect:{status:200,assertions:[{path:'initial_page.revision',sameAs:'revision'}]}}]},
      actions:readPlan.steps.map((step,index)=>({name:['summary','first-page','missing'][index],steps:[step]}))};
    const initialProfile={...profile,durationMs:270,pcp:0,csv:0};
    const initialReport=await runLoad({manifest:initialManifest,manifestPath:join(folder,'fixture.json'),profile:initialProfile,key:publicKey,confirmation:'disposable:local',fetcher});
    assert.equal(initialReport.api_profile_passed,true);assert.equal(initialReport.by_required_read_operation.initial.scheduled,2);assert.equal(initialReport.requests_per_read_action,1);
    const toCached = plan => ({ ...plan, steps: plan.steps.map(step => ({ ...step,
      path: `/rest/v1/rpc/${getConsultationReadApi('cached-v3')[consultationReadRequest(step.path).operation]}` })) });
    const sharedCached = { ...initialManifest, consultationApi: 'cached-v3', machineTopology: 'producers-within-readers',
      openingPlan: toCached(initialManifest.openingPlan), actions: initialManifest.actions.map(toCached),
      producers: { pcp: { ...manifest.producers.pcp, actors: [{ ...manifest.producers.pcp.actors[0], credential: 'reader1' }] },
        csv: { ...manifest.producers.csv, actors: [{ ...manifest.producers.csv.actors[0], credential: 'reader2' }] } } };
    const sharedProfile = { ...initialProfile, pcp: 1, csv: 1, producerPeriodMs: 1800000 };
    assert.throws(() => validateManifest({ ...sharedCached, consultationApi: 'arbitrary' }, sharedProfile), /Unknown/);
    assert.throws(() => validateManifest({ ...sharedCached, actions: initialManifest.actions }, sharedProfile), /consistently/);
    assert.throws(() => validateManifest({ ...sharedCached, openingPlan: initialManifest.openingPlan }, sharedProfile), /selected/);
    assert.throws(() => validateManifest({ ...sharedCached, revisionPolling: { intervalMs: 4000,
      plan: plan('revision', '/rest/v1/rpc/get_order_consultation_revision_v2') } }, sharedProfile), /selected/);
    const actualRequests = [];
    const sharedReport = await runLoad({ manifest: sharedCached, manifestPath: join(folder, 'fixture.json'), profile: sharedProfile,
      key: publicKey, confirmation: 'disposable:local', fetcher: async (url, options) => {
        actualRequests.push(new URL(url).pathname);
        // The disposable HTTP fixture serves identical DTOs for either API.
        return fetcher(url.replace(/_cached_v3$/, '_v2'), options);
      } });
    assert.equal(sharedReport.api_profile_passed, true);
    assert.equal(sharedReport.consultation_api, 'cached-v3');
    assert.equal(sharedReport.independent_authenticated_machines, 2);
    assert.equal(sharedReport.independent_authenticated_actors, 3);
    assert.equal(sharedReport.technical_observer_sessions, 1);
    assert.equal(sharedReport.uploaders_within_readers, 2);
    assert.equal(actualRequests.filter(path => path === '/auth/v1/token').length, 3);
    assert.equal(sharedReport.by_kind.pcp.scheduled, 1);assert.equal(sharedReport.by_kind.csv.scheduled, 1);
    assert.equal(sharedReport.by_kind.pcp.succeeded, 1);assert.equal(sharedReport.by_kind.csv.succeeded, 1);
    assert.equal(sharedReport.minimum_profile_exercised, false);
    const consultationRequests = actualRequests.filter(path => consultationReadRequest(path));
    assert.ok(consultationRequests.length >= 2);
    assert.ok(consultationRequests.every(path => consultationReadRequest(path).api === 'cached-v3'));
    assert.equal(readOperation(`/rest/v1/rpc/${getConsultationReadApi('cached-v3').pieces}`, { p_after: null }), 'first_page');
    assert.equal(readOperation(`/rest/v1/rpc/${getConsultationReadApi('cached-v3').pieces}`, { p_after: 'cursor' }), null);
    for (const forbidden of ['private-conformance-password', 'private-refresh-', 'access_token', 'Authorization', 'reader1']) assert.equal(JSON.stringify(sharedReport).includes(forbidden), false);
    for(const fault of ['server_timeout','transport_timeout','assertion']){
      let observerCalls=0;
      const faultFetcher=async(url,options)=>{
        if(url.endsWith('get_load_integrity')&&++observerCalls===2){
          if(fault==='transport_timeout')throw new DOMException('private-observer-message','AbortError');
          if(fault==='server_timeout')return response({code:'57014',message:'private-observer-message'},500);
          return response({production_entries:0,duplicate_effects:1,private_value:'private-observer-message'});
        }
        return fetcher(url,options);
      };
      const failed=await runLoad({manifest:initialManifest,manifestPath:join(folder,'fixture.json'),profile:initialProfile,key:publicKey,confirmation:'disposable:local',fetcher:faultFetcher});
      assert.equal(failed.api_profile_passed,false);assert.equal(failed.integrity.baseline_passed,true);assert.equal(failed.integrity.final_passed,false);
      assert.equal(failed.integrity.final.requests,1);assert.ok(failed.integrity.final.elapsed_ms>=0);
      assert.equal(failed.integrity.final.code,{server_timeout:'http_500',transport_timeout:'timeout',assertion:'assertion_or_transport'}[fault]);
      assert.equal(failed.integrity.final.operations[0].status,{server_timeout:500,transport_timeout:null,assertion:200}[fault]);
      assert.equal(failed.integrity.final.server_code,fault==='server_timeout'?'57014':null);
      for(const forbidden of ['private-observer-message','private_value','private-conformance-password','private-refresh-','access_token','Authorization','reader1'])assert.equal(JSON.stringify(failed).includes(forbidden),false);
    }
    let stalePage=true;const staleFetcher=async(url,options)=>{if(stalePage&&url.endsWith('list_order_consultation_pieces_v2')){stalePage=false;return response({code:'40001',message:'CONSULTATION_REVISION_CHANGED'},409);}return fetcher(url,options);};
    const recovered=await runLoad({manifest:initialManifest,manifestPath:join(folder,'fixture.json'),profile:initialProfile,key:publicKey,confirmation:'disposable:local',fetcher:staleFetcher});
    assert.equal(recovered.api_profile_passed,true);assert.equal(recovered.read_recovery.transient_revision_errors,1);assert.equal(recovered.read_recovery.controlled_resnapshots,1);
    assert.equal(recovered.raw_required_read_attempts.first_page.failed,1);assert.equal(recovered.by_required_read_operation.first_page.failed,0);assert.ok(recovered.requests_per_read_action>1);
    const pollingReport=await runLoad({manifest:{...manifest,revisionPolling:{intervalMs:4000,jitterMs:200,plan:plan('resource-revision','/rest/v1/rpc/get_order_consultation_revision_v2',null,[{path:'found',equals:true}])}},
      manifestPath:join(folder,'fixture.json'),profile:{...profile,durationMs:4201,periodMs:5000,pcp:0,csv:0},key:publicKey,confirmation:'disposable:local',fetcher});
    assert.equal(pollingReport.by_kind.read.scheduled,2);assert.equal(pollingReport.by_kind.revision.scheduled,2);
    assert.equal(pollingReport.by_kind.revision.succeeded,2);assert.equal(pollingReport.revision_polling.included,true);
    assert.equal(pollingReport.revision_polling.offered_poll_arrivals,2);
    assert.equal(pollingReport.revision_polling.gated_before_initial_revision,0);
    assert.equal(pollingReport.revision_polling.eligible_poll_arrivals,2);
    assert.equal(pollingReport.revision_polling.actual_revision_http_requests,2);
    assert.equal(pollingReport.by_required_read_operation.summary.scheduled,2);
    const gated=await runLoad({manifest:{...initialManifest,readTimeoutMs:8000,revisionPolling:{intervalMs:4000,jitterMs:200,plan:{name:'resource-revision',steps:[{path:'/rest/v1/rpc/get_order_consultation_revision_v2',body:{},capture:{revision:'revision'},expect:{status:200}}]}}},
      manifestPath:join(folder,'fixture.json'),profile:{...profile,durationMs:4201,periodMs:5000,pcp:0,csv:0},key:publicKey,confirmation:'disposable:local',
      fetcher:async(url,options)=>{if(url.endsWith('get_order_consultation_initial_v2'))await new Promise(resolve=>setTimeout(resolve,4500));return fetcher(url,options);}});
    assert.equal(gated.by_kind.read.scheduled,2);assert.equal(gated.by_kind.read.succeeded,2);
    assert.equal(gated.revision_polling.offered_poll_arrivals,2);assert.equal(gated.revision_polling.gated_before_initial_revision,2);
    assert.equal(gated.by_kind.revision.scheduled,0);assert.equal(gated.revision_polling.actual_revision_http_requests,0);
    assert.equal(gated.revision_polling.interval_plus_request_p95_ms,null);assert.equal(gated.revision_polling.revision_detection_budget_passed,false);
    assert.equal(gated.revision_polling.scopes_with_post_ready_poll,0);assert.equal(gated.api_profile_passed,false);
    for(const sample of gated.samples.filter(s=>s.kind==='revision')){assert.equal(sample.gated,true);assert.equal(sample.success,null);assert.equal(sample.requests,0);}
  }finally{await rm(folder,{recursive:true,force:true});}
});
