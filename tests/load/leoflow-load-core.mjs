import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';

const PRODUCTION_REF = 'uozuzdfvnufsjsonswag';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MATRIX = [1, 10, 25, 50, 100, 150, 200];
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const digest = value => createHash('sha256').update(value).digest('hex');
export const field = (value, path) => String(path || '').split('.').filter(Boolean).reduce((current, key) => current?.[key], value);

export function assertLoadTarget(target, confirmation) {
  if (!['staging', 'disposable'].includes(target?.classification)) throw new Error('An explicitly classified staging/disposable target is required.');
  if (!/^[a-z0-9-]{3,40}$/.test(target.projectRef || '') || target.projectRef === PRODUCTION_REF) throw new Error('Production or invalid Supabase project is forbidden.');
  const url = new URL(target.supabaseUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use a bare Supabase origin.');
  if ((!local && (url.protocol !== 'https:' || url.hostname !== `${target.projectRef}.supabase.co`)) || (local && target.classification !== 'disposable')) throw new Error('Only the exact staging Supabase host or disposable localhost is permitted.');
  if (target.frontendUrl) {
    const ui = new URL(target.frontendUrl);
    if (/(^|\.)leoflow\.net$/i.test(ui.hostname) || /^ac-prod2(?:\.|$)/i.test(ui.hostname) || ui.hostname.includes(PRODUCTION_REF)) throw new Error('Production frontend is forbidden.');
  }
  if (confirmation !== `${target.classification}:${target.projectRef}`) throw new Error('LEOFLOW_LOAD_CONFIRM must identify this exact non-production target.');
  return url.origin;
}

export function assertPublicKey(key) {
  if (typeof key !== 'string' || !key || key.startsWith('sb_secret_')) throw new Error('A staging publishable key is required; privileged keys are forbidden.');
  if (key.split('.').length === 3) {
    let claims;
    try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()); } catch { throw new Error('Invalid API key.'); }
    if (claims.role !== 'anon') throw new Error('Only publishable/anon keys may be used by the load generator.');
  } else if (!key.startsWith('sb_publishable_')) throw new Error('Use a Supabase publishable key or legacy anon JWT.');
}

export function validateIdentity(token, expectedId) {
  let claims;
  try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); } catch { throw new Error('Invalid authenticated session token.'); }
  if (claims.role !== 'authenticated' || !uuid.test(claims.sub || '') || !uuid.test(claims.session_id || '') || claims.sub !== expectedId) throw new Error('A real, independent authenticated user/session is required.');
  return { subject: claims.sub, session: claims.session_id };
}

export function assertDistinctSessions(sessions) {
  if (new Set(sessions.map(session => session.subject)).size !== sessions.length || new Set(sessions.map(session => session.session)).size !== sessions.length) throw new Error('Every reader/producer/observer must have an independent user and session.');
}

export function assertRelativeRequest(step, readOnly = false) {
  if (!step || !/^\/(rest\/v1\/|storage\/v1\/object\/)/.test(step.path || '') || step.path.startsWith('//') || /[\r\n#]/.test(step.path)) throw new Error('Request must use a relative REST/Storage path.');
  const path = new URL(step.path, 'https://staging.invalid').pathname;
  if (!path.startsWith('/rest/v1/') && !path.startsWith('/storage/v1/object/')) throw new Error('Path escapes the permitted staging API.');
  const method = step.method || 'POST';
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw new Error('Unsupported request method.');
  if (readOnly && !['GET', 'HEAD'].includes(method) && !(method === 'POST' && /^\/rest\/v1\/rpc\/(get_|list_|search_|can_|has_)/.test(path))) throw new Error('Load reads/observers must use read-only endpoints.');
}

export function validatePlan(plan, readOnly = false) {
  if (!plan?.name || !Array.isArray(plan.steps) || plan.steps.length === 0) throw new Error('Each workload plan requires a name and real HTTP steps.');
  for (const step of plan.steps) {
    if(step.forEach){
      if(!/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(step.as||'')||['constructor','prototype','resource','sectorId'].includes(step.as))throw new Error('Invalid bounded upload-part binding.');
      validatePlan({name:plan.name,steps:step.steps},readOnly);continue;
    }
    assertRelativeRequest(step, readOnly || Boolean(step.poll));
    if (!Number.isInteger(step.expect?.status)) throw new Error('Every request requires an exact expected HTTP status.');
    if (readOnly && step.expect.status !== 200) throw new Error('Nominal read actions must expect HTTP 200.');
    if (step.poll && (!step.poll.path || !Object.hasOwn(step.poll, 'equals') || !(step.poll.maxMs > 0 && step.poll.maxMs <= 900000))) throw new Error('A bounded poll with a terminal condition is required.');
    if (step.rawFile && !/^[a-f0-9]{64}$/.test(step.sha256 || '') && !(step.sha256 && typeof step.sha256==='object' && typeof step.sha256.$value==='string')) throw new Error('Uploaded fixtures require a verified SHA-256.');
  }
}

export function template(value, context, pathMode = false) {
  if (Array.isArray(value)) return value.map(item => template(item, context));
  if (value && typeof value === 'object') {
    if (Object.keys(value).length === 1 && Object.hasOwn(value, '$value')) {
      const result = field(context, value.$value);
      if (result === undefined) throw new Error('Fixture request references an unavailable value.');
      return result;
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, template(item, context)]));
  }
  if (typeof value === 'string') return value.replace(/\{\{([\w.]+)\}\}/g, (_, key) => {
    const result = field(context, key);
    if (result === undefined || typeof result === 'object') throw new Error('Invalid fixture template value.');
    return pathMode ? encodeURIComponent(String(result)) : String(result);
  });
  return value;
}

export function assertPayload(payload, assertions = [], before = {}) {
  for (const rule of assertions) {
    const actual = field(payload, rule.path);
    if (Object.hasOwn(rule, 'equals') && JSON.stringify(actual) !== JSON.stringify(rule.equals)) throw new Error('Canonical response assertion failed.');
    if (rule.exists && actual === undefined) throw new Error('Canonical response field is missing.');
    if (Object.hasOwn(rule, 'maximumLength') && (!Array.isArray(actual) || actual.length > rule.maximumLength)) throw new Error('Canonical page bound assertion failed.');
    if (Object.hasOwn(rule, 'minimum') && !(typeof actual === 'number' && actual >= rule.minimum)) throw new Error('Canonical minimum assertion failed.');
    if (Object.hasOwn(rule, 'maximum') && !(typeof actual === 'number' && actual <= rule.maximum)) throw new Error('Canonical maximum assertion failed.');
    if (rule.sameAsBefore && (actual===undefined || field(before,rule.sameAsBefore)===undefined || JSON.stringify(actual) !== JSON.stringify(field(before, rule.sameAsBefore)))) throw new Error('Independent canonical invariant changed.');
  }
}

export function arrivalSchedule({ sessions, durationMs, periodMs = 5000, burst = true, pcp = 0, csv = 0, producerPeriodMs = 60000 }) {
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 200 || !(durationMs > 0 && durationMs <= 7200000) || !(periodMs >= 100)) throw new Error('Invalid bounded arrival profile.');
  if (![pcp,csv].every(value=>Number.isInteger(value)&&value>=0&&value<=100) || !(producerPeriodMs >= 100)) throw new Error('Invalid producer profile.');
  const upperBound=(burst?sessions:0)+Math.ceil(durationMs/periodMs)*sessions+Math.ceil(durationMs/producerPeriodMs)*(pcp+csv);
  if(upperBound>2_000_000)throw new Error('Profile exceeds the bounded generator budget.');
  const out = [];
  if (burst) for (let slot = 0; slot < sessions; slot += 1) out.push({ kind:'read', phase:'burst', slot, sequence:0, dueMs:0 });
  for (let sequence = 0; ; sequence += 1) {
    const dueMs = periodMs + sequence * periodMs / sessions;
    if (dueMs >= durationMs) break;
    out.push({kind:'read',phase:'sustained',slot:sequence % sessions,sequence:Math.floor(sequence / sessions) + 1,dueMs});
  }
  for (const [kind, count] of [['pcp',pcp],['csv',csv]]) for (let slot=0;slot<count;slot+=1) {
    for(let sequence=0,dueMs=0;dueMs<durationMs;sequence+=1,dueMs=sequence*producerPeriodMs) out.push({kind,phase:'mixed',slot,sequence,dueMs});
  }
  if (out.length > 2_000_000) throw new Error('Profile exceeds the bounded generator budget.');
  return out.sort((a,b)=>a.dueMs-b.dueMs);
}

function percentile(values, fraction) { if (!values.length) return null; return values[Math.max(0,Math.ceil(values.length*fraction)-1)]; }
export function summarize(samples) {
  const observed=samples.filter(sample=>sample.started).map(sample=>sample.latencyMs).sort((a,b)=>a-b);
  const slo=samples.map(sample=>sample.success?sample.latencyMs:Infinity).sort((a,b)=>a-b);
  const finite=value=>Number.isFinite(value)?Math.round(value*100)/100:null;
  return { scheduled:samples.length,started:samples.filter(s=>s.started).length,completed:samples.filter(s=>s.started&&s.finished).length,
    succeeded:samples.filter(s=>s.success).length,failed:samples.filter(s=>s.started&&!s.success).length,dropped:samples.filter(s=>!s.started).length,
    delayed:samples.filter(s=>s.delayMs>10).length,timeouts:samples.filter(s=>s.code==='timeout').length,
    p95_ms:finite(percentile(slo,.95)),p99_ms:finite(percentile(slo,.99)),p95_unbounded:percentile(slo,.95)===Infinity,p99_unbounded:percentile(slo,.99)===Infinity,
    observed_all_started_p95_ms:finite(percentile(observed,.95)),observed_all_started_p99_ms:finite(percentile(observed,.99)),
    request_count:samples.reduce((n,s)=>n+(s.requests||0),0),request_bytes:samples.reduce((n,s)=>n+(s.requestBytes||0),0),response_bytes:samples.reduce((n,s)=>n+(s.responseBytes||0),0),
    http_429:samples.reduce((n,s)=>n+(s.http429||0),0),retry_count:samples.reduce((n,s)=>n+(s.retries||0),0),
    codes:Object.fromEntries([...new Set(samples.map(s=>s.code).filter(Boolean))].map(code=>[code,samples.filter(s=>s.code===code).length])) };
}

export async function dispatchArrivals(events, task, { maxInFlight = 500, maxDelayMs = 1000, now = () => performance.now(), wait = sleep, onSample = () => {} } = {}) {
  const startedAt=now(), active=new Set(), samples=[];
  for(const event of events) {
    const due=startedAt+event.dueMs;
    if(now()<due) await wait(due-now());
    const delayMs=Math.max(0,now()-due);
    if(active.size>=maxInFlight || delayMs>maxDelayMs) {
      const sample={...event,started:false,finished:false,success:false,delayMs,latencyMs:delayMs,code:active.size>=maxInFlight?'generator_capacity':'generator_late'};
      samples.push(sample);onSample(sample);continue;
    }
    const work=Promise.resolve().then(()=>task(event)).then(result=>({ ...event,...result,started:true,finished:true,delayMs,latencyMs:now()-due }),error=>({ ...event,started:true,finished:true,success:false,delayMs,latencyMs:now()-due,code:error.name==='AbortError'||error.name==='TimeoutError'?'timeout':'unhandled' }))
      .then(sample=>{samples.push(sample);onSample(sample);}).finally(()=>active.delete(work));
    active.add(work);
  }
  await Promise.all(active);
  return {samples,elapsedMs:now()-startedAt};
}

export async function readPrivateJson(path) {
  const info=await stat(path);
  if(process.platform!=='win32' && (info.mode & 0o077)) throw new Error('Credential file must be readable only by its owner (chmod 600).');
  try {return JSON.parse(await readFile(path,'utf8'));}catch{throw new Error('Invalid private credential JSON.');}
}

export async function createSession({ origin, key, credential, sectorId, fetcher = fetch }) {
  if (!credential?.email || !credential?.password || !uuid.test(sectorId || '')) throw new Error('Each actor needs staging credentials and a sector UUID.');
  const auth=async(path,body)=>{
    let response;
    try {response=await fetcher(`${origin}${path}`,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{apikey:key,'Content-Type':'application/json',...(body?{}:{Authorization:`Bearer ${session.accessToken}`})},...(body?{body:JSON.stringify(body)}:{})});}
    catch {throw new Error('Staging authentication transport failed.');}
    if(!response.ok)throw new Error(`Staging authentication returned HTTP ${response.status}.`);
    return response.json();
  };
  const login=await auth('/auth/v1/token?grant_type=password',{email:credential.email,password:credential.password});
  const identity=validateIdentity(login.access_token,login.user?.id);
  const session={...identity,sectorId,accessToken:login.access_token,refreshToken:login.refresh_token,expiresAt:Date.now()+Number(login.expires_in||3600)*1000,refreshing:null};
  const user=await auth('/auth/v1/user');
  if(user.id!==session.subject)throw new Error('Auth API identity verification failed.');
  session.refresh=async()=>{
    if(session.expiresAt-Date.now()>60000)return;
    if(!session.refreshing)session.refreshing=(async()=>{
      const refreshed=await auth('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refreshToken});
      const identity=validateIdentity(refreshed.access_token,session.subject);
      if(identity.session!==session.session)throw new Error('Refresh changed the authenticated session.');
      session.accessToken=refreshed.access_token;session.refreshToken=refreshed.refresh_token;session.expiresAt=Date.now()+Number(refreshed.expires_in||3600)*1000;
    })().finally(()=>{session.refreshing=null;});
    await session.refreshing;
  };
  return session;
}

export async function executePlan(plan, { origin,key,session,context={},baseDir='.',fetcher=fetch,readOnly=false,before={},timeoutMs=15000 }) {
  const metrics={success:false,requests:0,requestBytes:0,responseBytes:0,http429:0,retries:0,operations:[]};
  const captured={...context,sectorId:session.sectorId,actorId:session.subject,requestKey:context.requestKey||randomUUID()};
  metrics.context=captured;
  const planStarted=performance.now();let transferCompletedAt=null;
  const signal=AbortSignal.timeout(plan.timeoutMs||timeoutMs);
  try {
    await session.refresh();
    const queue=plan.steps.map(step=>({step,locals:{}}));
    for(let queueIndex=0;queueIndex<queue.length;queueIndex+=1) {
      const {step,locals}=queue[queueIndex],localContext={...captured,...locals};
      if(step.forEach){
        const items=template(step.forEach,localContext);
        if(!Array.isArray(items)||items.length>20000||queue.length+items.length*step.steps.length>50000)throw new Error('upload_part_budget');
        const added=items.flatMap(item=>step.steps.map(child=>({step:child,locals:{...locals,[step.as]:item}})));
        queue.splice(queueIndex+1,0,...added);continue;
      }
      const pollStarted=performance.now();
      for(;;) {
        const request={...step,path:template(step.path,localContext,true)};
        assertRelativeRequest(request,readOnly||Boolean(step.poll));
        let body=step.body===undefined?undefined:JSON.stringify(template(step.body,localContext));
        if(step.rawFile) {
          const filePath=resolve(baseDir,template(step.rawFile,localContext)),fileInfo=await stat(filePath);
          if(fileInfo.size>Math.min(step.maxBytes||12*1024*1024,/\.csv$/i.test(filePath)?2*1024*1024:12*1024*1024))throw new Error('fixture_too_large');
          body=await readFile(filePath);
          if(digest(body)!==template(step.sha256,localContext))throw new Error('fixture_hash');
        }
        metrics.requests+=1;metrics.requestBytes+=body?Buffer.byteLength(body):0;
        const operation={name:step.name||`${plan.name}:${plan.steps.indexOf(step)+1}`,started:true,finished:false,success:false,requestBytes:body?Buffer.byteLength(body):0,responseBytes:0,latencyMs:0};
        const operationStarted=performance.now();metrics.operations.push(operation);
        const response=await fetcher(`${origin}${request.path}`,{method:step.method||'POST',redirect:'error',signal,
          headers:{apikey:key,Authorization:`Bearer ${session.accessToken}`,'Content-Type':step.contentType||'application/json','x-client-info':`acprod-workspace/1/${session.sectorId}`},...(body===undefined?{}:{body})});
        const bytes=Buffer.from(await response.arrayBuffer());metrics.responseBytes+=bytes.length;
        operation.finished=true;operation.latencyMs=performance.now()-operationStarted;operation.status=response.status;operation.responseBytes=bytes.length;
        if(response.status===429){metrics.http429+=1;metrics.retryAfter=response.headers.get('retry-after');}
        if(response.status!==step.expect.status){metrics.code=`http_${response.status}`;try{const failure=JSON.parse(bytes.toString());if(/^[A-Z0-9_]{1,20}$/.test(failure.code||''))metrics.serverCode=failure.code;}catch{}return metrics;}
        if(step.rawFile){metrics.uploadedBytes=(metrics.uploadedBytes||0)+body.length;transferCompletedAt=performance.now();}
        if(step.transferPart)transferCompletedAt=performance.now();
        if(step.receipt){metrics.receiptMs=performance.now()-(transferCompletedAt??operationStarted);transferCompletedAt=null;}
        let payload=null;
        if(bytes.length){try{payload=JSON.parse(bytes.toString());}catch{if(step.expect.assertions?.length||step.capture||step.poll)throw new Error('invalid_json');}}
        assertPayload(payload,template(step.expect.assertions||[],localContext),before);
        operation.success=true;
        for(const [name,path] of Object.entries(step.capture||{})){const value=field(payload,path);if(value===undefined)throw new Error('missing_capture');captured[name]=value;localContext[name]=value;}
        if(!step.poll || JSON.stringify(field(payload,step.poll.path))===JSON.stringify(step.poll.equals))break;
        if((step.poll.terminalFailures||[]).includes(field(payload,step.poll.path)))throw new Error('job_terminal_failure');
        if(performance.now()-pollStarted>=step.poll.maxMs)throw new Error('job_poll_timeout');
        await sleep(step.poll.intervalMs||1000);
        if(signal.aborted)throw signal.reason;
      }
    }
    metrics.success=true;metrics.context=captured;metrics.durationMs=performance.now()-planStarted;return metrics;
  } catch(error) {
    metrics.code=error.name==='AbortError'||error.name==='TimeoutError'?'timeout': ['fixture_hash','fixture_too_large','invalid_json','missing_capture','job_terminal_failure','job_poll_timeout'].includes(error.message)?error.message:'assertion_or_transport';
    const pending=metrics.operations.at(-1);if(pending&&!pending.finished){pending.finished=true;pending.latencyMs=performance.now()-planStarted;pending.code=metrics.code;}
    return metrics;
  }
}

export async function saveReport(path, report) {
  // Reports contain numeric slots, hashes and counters, never request payloads,
  // account names, access/refresh tokens, passwords or original source files.
  await writeFile(path,JSON.stringify(report,null,2)+'\n',{mode:0o600});
}

export function resolveFixturePath(manifestPath, path) { return resolve(dirname(manifestPath),path); }
