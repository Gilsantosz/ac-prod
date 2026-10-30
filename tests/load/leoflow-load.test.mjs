import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertLoadTarget,assertPublicKey,validateIdentity,assertDistinctSessions,arrivalSchedule,dispatchArrivals,summarize,assertRelativeRequest,assertPayload,template,executePlan,readPrivateJson } from './leoflow-load-core.mjs';
import { runLoad } from './leoflow-100-machines.mjs';

const sectorId='10000000-0000-4000-8000-000000000001';
const sha='a'.repeat(40);
const target={classification:'disposable',projectRef:'local',supabaseUrl:'http://127.0.0.1:54321'};
const publicKey='sb_publishable_conformance_only';
const jwt=(user,role='authenticated')=>`x.${Buffer.from(JSON.stringify({sub:`00000000-0000-4000-8000-${String(user).padStart(12,'0')}`,session_id:`11111111-1111-4111-8111-${String(user).padStart(12,'0')}`,role})).toString('base64url')}.signature`;
const response=(payload,status=200,headers={})=>new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json',...headers}});
const readPlan={name:'summary',steps:[{path:'/rest/v1/rpc/get_summary',body:{batch:{'$value':'resource.batchId'}},expect:{status:200,assertions:[{path:'piece_count',equals:20000}]}}]};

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
    environmentProbe:plan('marker','/rest/v1/rpc/get_load_environment'),queue:plan('queue','/rest/v1/rpc/get_load_queue',{queued:'queued',processing:'processing',oldestAgeMs:'oldest_age_ms'}),queueIntervalMs:5,drainTimeoutMs:100,
    integrity:{before:plan('before','/rest/v1/rpc/get_load_integrity',{baseline:''}),after:plan('after','/rest/v1/rpc/get_load_integrity',null,[{path:'production_entries',sameAsBefore:'baseline.production_entries'},{path:'duplicate_effects',equals:0}])},
    isolationChecks:['reader1','reader2'].map(credential=>({credential,plan:{name:'deny-other-sector',steps:[{path:'/rest/v1/rpc/get_forbidden_resource',body:{},expect:{status:403}}]}})),
    producers:{pcp:{actors:[{...actor('pcp1'),resources:[{batchId:'SYNTH-0001'},{batchId:'SYNTH-0002'}]}],plan:mutation},csv:{actors:[{...actor('csv1'),resources:[{batchId:'SYNTH-0003'},{batchId:'SYNTH-0004'}]}],plan:mutation}}};
  const profile={sessions:2,durationMs:140,periodMs:100,burst:true,pcp:1,csv:1,producerPeriodMs:100,cacheMode:'unprimed',resourceMode:'distributed'};
  const credentials=Object.fromEntries(Object.keys(users).map(name=>[name,{email:name,password:'private-conformance-password'}]));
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
      if(path.endsWith('get_load_queue'))return response({queued:0,processing:0,oldest_age_ms:0});
      if(path.endsWith('get_summary'))return response({piece_count:20000});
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
  }finally{await rm(folder,{recursive:true,force:true});}
});
