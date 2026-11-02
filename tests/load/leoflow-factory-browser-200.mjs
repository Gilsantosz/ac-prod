import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,appendFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {freemem,totalmem,loadavg} from 'node:os';
import {chromium} from 'playwright';
import {validateManifest} from './leoflow-100-machines.mjs';
import {independentActors} from './leoflow-session-topology.mjs';
import {createFactoryArrivalController} from './leoflow-factory-arrival-controller.mjs';
import {assertLoadTarget,assertPublicKey,assertDistinctSessions,createSession,executePlan,readPrivateJson,resolveFixturePath,digest,sleep} from './leoflow-load-core.mjs';

export const PROFILE=Object.freeze({sessions:200,durationMs:900000,periodMs:5000,burst:true,pcp:3,csv:7,producerPeriodMs:1800000,cacheMode:'unprimed',resourceMode:'popular'});
const percentile=(a,q)=>a.length?[...a].sort((x,y)=>x-y)[Math.ceil(a.length*q)-1]:null;
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
const shaPattern=/^[a-f0-9]{40}$/;
export function assertBrowser200Binding({manifest,source,build,readiness,baseURL}){
 validateManifest(manifest,PROFILE);
 assert.equal(manifest.factoryArrival.measurementProfile,'simultaneous-200-15m-v1');
 assert.equal(manifest.executedSourceSha,source);assert.equal(manifest.schemaSha,source);
 assert.match(source,shaPattern);assert.equal(build.source_sha,source);assert.equal(build.project_ref,'smnsihksrhzbkhcbdjfu');
 assert.equal(build.consultation_api,manifest.consultationApi);assert.equal(build.durable,true);assert.equal(build.paging,true);
 const ui=new URL(baseURL);assert.equal(ui.origin,'http://127.0.0.1:4174');assert.equal(ui.pathname,'/ac-prod/');
 assert.equal(readiness.source_sha,source);assert.equal(readiness.project_ref,'smnsihksrhzbkhcbdjfu');
 for(const key of ['official_ci_passed','lower_safety_admission_passed','runtime_contract_verified','instrumentation_verified','independent_source_oracle_passed','csv_seeds_verified','current_plan_only'])assert.equal(readiness[key],true,'Missing admission proof: '+key);
 assert.equal(readiness.measurement_scope,'already_authenticated_navigation');
 assert.equal(typeof readiness.cold_opening_slo_passed,'boolean','Preserve the separate cold-opening result');
 assert.equal(readiness.machines,200);assert.equal(readiness.pcp,3);assert.equal(readiness.csv,7);assert.equal(readiness.duration_ms,900000);
 return true;
}

// Two hundred isolated browser contexts, not two DOM probes plus an API load.
// Each context and its uploader use the SAME independently authenticated session.
// The host is shared: its scheduling/paint pressure is recorded separately.
export async function runBrowser200({manifestPath,keyFile,buildDir,output,baseURL='http://127.0.0.1:4174/ac-prod/',chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',confirmation}){
 const source=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 assert.equal(execFileSync('git',['remote','get-url','origin'],{encoding:'utf8'}).trim(),'https://github.com/Gilsantosz/ac-prod.git');
 assert.equal(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),'','Use the frozen clean source');
 const manifest=JSON.parse(await readFile(manifestPath,'utf8')),baseDir=dirname(resolve(manifestPath));
 const build=JSON.parse(await readFile(resolve(buildDir,'staging-browser-build.json'),'utf8'));
 const readiness=JSON.parse(await readFile(resolveFixturePath(manifestPath,manifest.readinessFile),'utf8'));
 assertBrowser200Binding({manifest,source,build,readiness,baseURL});
 const lowerBytes=await readFile(resolveFixturePath(manifestPath,readiness.lower_report_file));assert.equal(digest(lowerBytes),readiness.lower_report_sha256);
 const lower=JSON.parse(lowerBytes).reports;assert.equal(lower.length,1);const prior=lower[0];
 assert.equal(prior.profile.sessions,10);assert.equal(prior.profile.pcp,0);assert.equal(prior.profile.csv,0);
 for(const key of ['failed','dropped','timeouts','http_429','retry_count'])assert.equal(prior.by_kind.read[key],0,'Lower read safety failed');
 assert.equal(prior.integrity.baseline_passed,true);assert.equal(prior.integrity.final_passed,true);assert.ok([...prior.isolation.before,...prior.isolation.after].every(x=>x.passed));
 assert.equal(prior.execution_provenance.executed_source_sha,readiness.lower_report_source_sha);
 assert.equal(prior.execution_provenance.cache_install_sha256,readiness.cache_install_sha256);
 assert.equal(prior.by_required_read_operation.initial.p95_ms<=2000,readiness.cold_opening_slo_passed);
 const origin=assertLoadTarget({...manifest.target,frontendUrl:baseURL},confirmation);
 const keyConfig=await readPrivateJson(keyFile);assert.equal(keyConfig.project_ref,manifest.target.projectRef);const key=keyConfig.publishable_key;assertPublicKey(key);
 assert.equal(digest(key),build.public_key_sha256);
 const accounts=await readPrivateJson(resolveFixturePath(manifestPath,manifest.accountsFile));
 const actors=independentActors(manifest,PROFILE),sessions=[],sessionMap=new Map();
 const out=resolve(output);assert.ok(out.startsWith('/private/tmp/'),'Private evidence directory required');await mkdir(out,{mode:0o700,recursive:true});
 await save(resolve(out,'started.json'),{format:'leoflow-browser200-start-v1',source_sha:source,manifest_sha256:digest(JSON.stringify(manifest)),started_at:new Date().toISOString(),profile:PROFILE,production_writes:false});
 for(const actor of actors){
  const session=await createSession({origin,key,credential:accounts[actor.credential],sectorId:actor.sectorId});
  sessions.push(session);sessionMap.set(actor.credential,session);await sleep(manifest.authSpacingMs??2100);
  if(sessions.length%25===0||sessions.length===201)console.log(JSON.stringify({phase:'authenticated_admission',independent_sessions:sessions.length,planned:201}));
 }
 assertDistinctSessions(sessions);const observer=sessionMap.get(manifest.observer.credential);
 const observe=(plan,before={})=>executePlan(plan,{origin,key,session:observer,baseDir,context:{fixtureId:manifest.fixtureId,schemaSha:manifest.schemaSha},before,readOnly:true});
 const receiptFile=resolveFixturePath(manifestPath,manifest.factoryArrival.receiptFile);assert.ok(receiptFile.startsWith('/private/tmp/'));
 await writeFile(receiptFile,'',{mode:0o600,flag:'wx'});
 const controller=createFactoryArrivalController({fixtureId:manifest.fixtureId,parentFixture:manifest.factoryArrival.parentFixture,schemaSha:manifest.schemaSha,origin,key,observerSession:observer,baseDir,onReceipt:r=>appendFile(receiptFile,JSON.stringify(r)+'\n',{mode:0o600})});
 assert.equal((await controller.registerRun()).success,true,'Run registration failed');
 const environment=structuredClone(manifest.environmentProbe);
 environment.steps.at(-1).expect.assertions=[...(environment.steps.at(-1).expect.assertions||[]),{path:'environment',equals:'staging'},{path:'project_ref',equals:manifest.target.projectRef},{path:'schema_sha',equals:source},{path:'fixture_id',equals:manifest.fixtureId}];
 assert.equal((await observe(environment)).success,true,'Environment/source proof failed');
 const baseline=await observe(manifest.integrity.before);assert.equal(baseline.success,true,'Canonical baseline failed');
 const isolation=async()=>{
  const results=[];for(const c of manifest.isolationChecks){const r=await executePlan(c.plan,{origin,key,session:sessionMap.get(c.credential),context:{fixtureId:manifest.fixtureId,schemaSha:source,resource:c.resource||{}},baseDir,readOnly:true});results.push({name:c.plan.name,passed:r.success});}return results;
 };
 const isolationBefore=await isolation();assert.ok(isolationBefore.every(x=>x.passed),'Negative isolation failed');
 const report={format:'leoflow-browser200-factory-v1',source_sha:source,project_ref:manifest.target.projectRef,fixture_id:manifest.fixtureId,manifest_sha256:digest(JSON.stringify(manifest)),build_fingerprint:build.source_fingerprint,profile:PROFILE,
  production_writes:false,intercepted_backend:false,technical_observer_sessions:1,uploaders_within_200:true,measured:false,capacity_passed:false,machines:[],queue:[],producers:[],isolation:{before:isolationBefore},limitations:['Two hundred independent browser contexts run on one16GB generator host, rather than two hundred physical computers. Generator scheduling and paint contention must be assessed separately.','Navigation covers the real order consultation and composition pagination under the recorded scopes; other app modules are not certified.','One simultaneous3PCP/7CSV burst over15minutes; repeated arrivals and longer operation are not certified.']};
 let browser,navigationDone=true,queueLoop,producerTasks=[];const loopDelay=monitorEventLoopDelay({resolution:20});loopDelay.enable();
 report.generator_samples=[];
 const sampleHost=()=>report.generator_samples.push({at:new Date().toISOString(),host_free_bytes:freemem(),host_load_1m:loadavg()[0],node_rss_bytes:process.memoryUsage().rss,event_loop_p95_ms:loopDelay.percentile(95)/1e6});
 sampleHost();const hostTimer=setInterval(sampleHost,5000);
 try{
  browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
  const machines=[];
  // A bounded setup ramp is admission, outside the15-minute measurement.
  for(let offset=0;offset<200;offset+=4){await Promise.all(manifest.readers.slice(offset,offset+4).map(async(actor,i)=>{
   const slot=offset+i,session=sessionMap.get(actor.credential),width=slot%10===0?390:1280;
   const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
   await context.addInitScript(({ref,auth})=>{localStorage.setItem('ac-prod-auth-'+ref,JSON.stringify(auth));},{ref:manifest.target.projectRef,auth:session.browserStorage()});
   await context.route('**/*',route=>{const u=new URL(route.request().url());return u.protocol==='data:'||u.origin===origin||u.origin===new URL(baseURL).origin?route.continue():route.abort('blockedbyclient');});
   const page=await context.newPage(),data={slot,alias:actor.credential,subject:session.subject,session:session.session,sector_id:actor.sectorId,width,actions:[],requests:[],page_errors:0,closed:false};
   report.machines[slot]=data;data.admitted=false;data.admission_phase='opening_page';
   page.on('pageerror',()=>{data.page_errors++;});
   page.on('response',response=>{const u=new URL(response.url());if(u.origin!==origin||!u.pathname.startsWith('/rest/v1/'))return;
    const record={endpoint:u.pathname.split('/').pop(),status:response.status(),at:Date.now(),duration_ms:null};data.requests.push(record);
    void response.finished().then(async()=>{const t=response.request().timing();record.duration_ms=t.responseEnd>=0?t.responseEnd:null;
     if(response.status()>=400){try{const e=await response.json();record.error_code=/^[A-Z0-9]{5,10}$/.test(e.code||'')?e.code:null;record.revision_changed=e.code==='40001'&&e.message==='CONSULTATION_REVISION_CHANGED';}catch{record.revision_changed=false;}}
    }).catch(()=>{});
   });
   const target=actor.resources[0].id;assert.match(target,/^[a-f0-9-]{36}$/);
   const opened=Date.now();await page.goto(new URL('consulta-pedidos?kind=general_lot&id='+target,baseURL).href,{waitUntil:'domcontentloaded',timeout:60000});
   data.admission_phase='validating_sector';
   await page.getByLabel('Trocar setor').waitFor({timeout:60000});assert.equal(await page.getByLabel('Trocar setor').inputValue(),actor.sectorId);
   data.admission_phase='loading_consultation';
   await page.getByLabel(/^Selecionar peça /).first().waitFor({timeout:60000});data.setup_opening_ms=Date.now()-opened;
   data.admission_phase='validating_identity';
   const identity=await page.evaluate(ref=>{const a=JSON.parse(localStorage.getItem('ac-prod-auth-'+ref)||'null');if(!a?.access_token)return null;const c=JSON.parse(atob(a.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/')));return{sub:c.sub,session:c.session_id,visible:document.visibilityState==='visible'};},manifest.target.projectRef);
   assert.equal(identity.sub,session.subject);assert.equal(identity.session,session.session);assert.equal(identity.visible,true);
   await page.evaluate(()=>{window.__lf200={paints:[],longTasks:[]};document.addEventListener('pointerdown',()=>{const s=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>window.__lf200.paints.push(performance.now()-s)));},true);new PerformanceObserver(list=>{const a=window.__lf200.longTasks;a.push(...list.getEntries().map(e=>e.duration));if(a.length>5000)a.splice(0,a.length-5000);}).observe({type:'longtask'});});
   machines[slot]={page,context,data};data.admitted=true;data.admission_phase='ready';
  }));if((offset+4)%20===0)console.log(JSON.stringify({phase:'browser_admission',ready:offset+4,planned:200}));}
  assert.equal(machines.length,200);assert.equal(new Set(report.machines.map(x=>x.subject)).size,200);assert.equal(new Set(report.machines.map(x=>x.session)).size,200);
  assert.equal((await observe(environment)).success,true,'Environment changed during setup');
  const prepared=[];
  for(const kind of ['pcp','csv'])for(let slot=0;slot<(kind==='pcp'?3:7);slot++){
   const actor=manifest.producers[kind].actors[slot],binding=actor.resources[0],bytes=await readFile(resolveFixturePath(manifestPath,binding.contextFile));assert.equal(digest(bytes),binding.contextSha256);
   const resource={...JSON.parse(bytes.toString()),...binding};assert.equal(resource.volume,3500);assert.equal(resource.sourceFileSha256,kind==='pcp'?resource.originalSha256:resource.csv[manifest.producers[kind].plan.fixtureVariant].sha256);
   prepared.push({kind,slot,actor,resource});
  }
  const began=Date.now();report.started_at=new Date(began).toISOString();report.measured=true;navigationDone=false;
  queueLoop=(async()=>{while(!navigationDone){const r=await observe(manifest.queue);report.queue.push({at:new Date().toISOString(),passed:r.success,queued:r.context?.queued,processing:r.context?.processing});await writeFile(resolve(out,'progress.json'),JSON.stringify({source_sha:source,measured_ms:Date.now()-began,browser_contexts:200,finished_uploads:report.producers.length,failed_uploads:report.producers.filter(p=>!p.success).length,queued:r.context?.queued,processing:r.context?.processing})+'\n',{mode:0o600});await sleep(5000);}})();
  producerTasks=prepared.map(({kind,slot,actor,resource})=>(async()=>{
   const offered=Date.now(),r=await controller.execute({event:{kind,slot,sequence:0},plan:manifest.producers[kind].plan,session:sessionMap.get(actor.credential),context:{fixtureId:manifest.fixtureId,schemaSha:source,resource,actorSlot:slot,iteration:0}});
   const {context:ignored,...safe}=r;report.producers.push({kind,slot,subject:sessionMap.get(actor.credential).subject,offered_at:new Date(offered).toISOString(),offered_delay_ms:offered-began,...safe});
  })().catch(()=>{controller.failArrival();report.producers.push({kind,slot,success:false,code:'producer_guard_or_source_failed'});}));
  const navigation=machines.map(async({page,data},slot)=>{
   for(let sequence=0;sequence<PROFILE.durationMs/PROFILE.periodMs;sequence++){
    const due=sequence===0?began:began+slot*PROFILE.periodMs/200+sequence*PROFILE.periodMs,start=Date.now();
    if(start<due)await sleep(due-start);
    const action={sequence,scheduled_at:new Date(due).toISOString(),started_at:new Date().toISOString(),delay_ms:Math.max(0,Date.now()-due),success:false};data.actions.push(action);
    if(Date.now()-began>PROFILE.durationMs+15000){action.code='generator_admission_late';action.elapsed_ms=0;continue;}
    try{
     const first=page.getByLabel(/^Selecionar peça /).first(),old=await first.getAttribute('aria-label');
     const name=sequence%2===0?'Próxima':'Anterior',button=page.getByRole('button',{name,exact:true});
     if(!await button.isEnabled()){
      if(name==='Anterior')await first.click({timeout:15000});
      else throw new Error('navigation_not_ready');
     }else{
      await button.click({timeout:15000});
      await page.waitForFunction(previous=>{const e=document.querySelector('[aria-label^="Selecionar peça "]');return Boolean(e&&e.getAttribute('aria-label')!==previous)||[...document.querySelectorAll('[role="status"]')].some(n=>n.textContent==='A composição mudou. A consulta foi reiniciada para conferir a nova revisão.');},old,{timeout:15000});
      await first.waitFor({state:'visible',timeout:15000});
      if(await first.getAttribute('aria-label')===old){
       action.controlled_resnapshot=true;
       if(name==='Próxima'){await button.click({timeout:15000});await page.waitForFunction(previous=>{const e=document.querySelector('[aria-label^="Selecionar peça "]');return Boolean(e&&e.getAttribute('aria-label')!==previous);},old,{timeout:15000});}
      }
     }
     action.success=true;
    }catch{action.code='browser_navigation_failed';}
    action.elapsed_ms=Date.now()-Date.parse(action.started_at);
   }
  });
  await Promise.all(navigation);navigationDone=true;await queueLoop;await Promise.allSettled(producerTasks);report.ended_at=new Date().toISOString();report.observed_duration_ms=Date.now()-began;
  // Only accepted jobs are reconciled; no additional synthetic arrivals follow.
  const drainAt=Date.now();let queue;
  do{queue=await observe(manifest.queue);if(queue.success&&queue.context.queued+queue.context.processing===0)break;await sleep(5000);}while(Date.now()-drainAt<600000);
  const canonical=await observe(manifest.integrity.after,baseline.context||{});report.integrity={baseline_passed:baseline.success,final_passed:canonical.success,queue_drained:queue.success&&queue.context.queued+queue.context.processing===0};report.isolation.after=await isolation();
  for(const {page,data} of machines){const a=await page.evaluate(ref=>{const s=JSON.parse(localStorage.getItem('ac-prod-auth-'+ref)||'null');const c=s?.access_token?JSON.parse(atob(s.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/'))):{};return{paints:window.__lf200.paints,longTasks:window.__lf200.longTasks,heap:performance.memory?.usedJSHeapSize??null,visible:document.visibilityState==='visible',subject:c.sub,session:c.session_id};},manifest.target.projectRef);Object.assign(data,{interaction_p95_ms:percentile(a.paints,.95),interaction_samples:a.paints.length,long_tasks_ms:a.longTasks,heap_bytes:a.heap,visible_at_end:a.visible,identity_preserved:a.subject===data.subject&&a.session===data.session});}
  report.generator={event_loop_p95_ms:loopDelay.percentile(95)/1e6,event_loop_max_ms:loopDelay.max/1e6,node_heap_bytes:process.memoryUsage().heapUsed,host_shared:true};
  const actions=report.machines.flatMap(x=>x.actions),successful=actions.filter(x=>x.success).map(x=>x.elapsed_ms);
  const burst=actions.filter(x=>x.sequence===0&&x.success).map(x=>x.elapsed_ms);
  report.navigation={scheduled_actions:36000,actions:actions.length,failed:actions.filter(x=>!x.success).length,p95_ms:percentile(successful,.95),p99_ms:percentile(successful,.99),initial_navigation_p95_ms:percentile(burst,.95),initial_navigation_p99_ms:percentile(burst,.99),initial_navigation_completed:burst.length,machines_with_actions:report.machines.filter(x=>x.actions.length===180&&x.visible_at_end).length,late_generator_actions:actions.filter(x=>x.delay_ms>1000).length};
  report.factory_admissions_blocked=controller.admissionsBlocked();report.factory_receipts=controller.receipts;
  const measuredRequests=report.machines.flatMap(x=>x.requests).filter(x=>x.at>=began);
  report.http_failures=measuredRequests.filter(x=>x.status>=400&&!x.revision_changed);
  report.simultaneous_offering_span_ms=report.producers.length===10?Math.max(...report.producers.map(x=>Date.parse(x.offered_at)))-Math.min(...report.producers.map(x=>Date.parse(x.offered_at))):null;
  const producerReceipts=report.producers.flatMap(x=>(x.operations||[]).filter(o=>o.receipt));
  report.receipt_slo_passed=producerReceipts.length>=10&&producerReceipts.every(x=>x.success&&Number.isFinite(x.receiptMs)&&x.receiptMs<=2000);
  report.capacity_passed=report.navigation.failed===0&&report.navigation.machines_with_actions===200&&report.navigation.late_generator_actions===0&&report.navigation.initial_navigation_completed===200&&report.navigation.initial_navigation_p95_ms<=2000&&report.navigation.initial_navigation_p99_ms<=5000&&report.navigation.p95_ms<=2000&&report.navigation.p99_ms<=5000&&report.machines.every(x=>x.page_errors===0&&x.identity_preserved&&x.interaction_p95_ms!==null&&x.interaction_p95_ms<=200)&&report.producers.length===10&&report.producers.every(x=>x.success)&&report.simultaneous_offering_span_ms!==null&&report.simultaneous_offering_span_ms<=1000&&report.receipt_slo_passed&&report.http_failures.length===0&&!report.factory_admissions_blocked&&report.integrity.final_passed&&report.integrity.queue_drained&&report.isolation.after.every(x=>x.passed)&&report.queue.every(x=>x.passed);
  report.independent_final_oracle_required=true;report.capacity_certification='PENDING_INDEPENDENT_FINAL_ORACLE_AND_PRODUCTION_RELEASE';
 }catch(error){report.failure_phase=report.measured?'measurement':'admission';report.failure_type=error?.name==='TimeoutError'?'timeout':error?.code==='ERR_ASSERTION'?'guard':'runtime';report.capacity_passed=false;throw new Error('Browser factory run failed; sanitized evidence saved.');}
 finally{
  navigationDone=true;if(queueLoop)await queueLoop;await Promise.allSettled(producerTasks);clearInterval(hostTimer);sampleHost();
  report.generator={...report.generator,event_loop_p95_ms:loopDelay.percentile(95)/1e6,event_loop_max_ms:loopDelay.max/1e6,node_heap_bytes:process.memoryUsage().heapUsed,host_total_bytes:totalmem(),host_shared:true};loopDelay.disable();
  if(report.measured&&!report.integrity){const q=await observe(manifest.queue);report.interrupted_final_queue={observed:q.success,queued:q.context?.queued,processing:q.context?.processing};}
  if(browser)await browser.close();for(const m of report.machines.filter(Boolean))m.closed=true;report.all_browser_contexts_closed=true;report.finished_at=new Date().toISOString();await save(resolve(out,'browser200-report.json'),report);
 }
 return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const args=Object.fromEntries(process.argv.slice(2).map(v=>{const i=v.indexOf('=');assert.ok(i>2);return[v.slice(2,i),v.slice(i+1)];}));
 const r=await runBrowser200({manifestPath:args.manifest,keyFile:args['key-file'],buildDir:args['build-dir'],output:args.output,baseURL:args['base-url'],chrome:args.chrome,confirmation:args.confirm});console.log(JSON.stringify({machines:200,capacity_passed:r.capacity_passed,report:resolve(args.output,'browser200-report.json')}));if(!r.capacity_passed)process.exitCode=1;
 }catch{console.error('Browser200 run did not pass. Inspect the private sanitized evidence; no automatic mutation retry.');process.exitCode=1;}
}
