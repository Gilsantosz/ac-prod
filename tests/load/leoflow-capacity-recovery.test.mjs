import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fixtureTemplate} from './leoflow-fixture-template.mjs';
import {digest} from './leoflow-load-core.mjs';
import {recoverPreviews,recoveryPreviewBindings,explicitPreviewRecoveryPlan} from './leoflow-capacity-recover-previews.mjs';

const project='smnsihksrhzbkhcbdjfu',sha='b'.repeat(40),fix='f'.repeat(64),origin=`https://${project}.supabase.co`;
const response=(data,status=200)=>new Response(JSON.stringify(data),{status});
async function fixture(){
  const dir=await mkdtemp('/private/tmp/leoflow-recovery-test-'),sector=randomUUID(),manifest=fixtureTemplate(),report={schema_sha:sha,fixture_id:'capacity-parent-canary',profile:{pcp:4,csv:4},api_profile_passed:false,samples:Array.from({length:4},(_,slot)=>({kind:'pcp',slot,sequence:0,success:true})),checkpoint_observations:[]};
  manifest.schemaSha=sha;manifest.fixtureId=report.fixture_id;manifest.target={classification:'staging',projectRef:project,supabaseUrl:origin};manifest.accountsFile=join(dir,'accounts.json');manifest.observer={credential:'canonical-observer',sectorId:sector};
  const users=new Map(),credentials={},jobs=[];
  for(const alias of ['canonical-observer','csv-1','csv-2','csv-3','csv-4']){credentials[alias]={email:alias,password:'mock-auth-only'};users.set(alias,{id:randomUUID(),session:randomUUID()});}
  for(let slot=0;slot<4;slot++){
    const id=randomUUID(),preview=randomUUID(),importId=randomUUID(),apply=randomUUID(),base64=Buffer.from(`synthetic-official-${slot}`).toString('base64'),officialSha=digest(Buffer.from(base64,'base64'));
    const context={id,generalLotCode:'CANARY'+slot,csv:{few_missing:{base64,sha256:officialSha,expected:{declared_missing_quantity:10}}},images:[{},{}]},raw=JSON.stringify(context),contextFile=join(dir,`source-${slot}.json`);
    await writeFile(contextFile,raw,{mode:0o600});
    manifest.producers.csv.actors[slot]={credential:`csv-${slot+1}`,sectorId:sector,resources:[{id,contextFile,contextSha256:digest(raw),sourceFileSha256:officialSha}]};
    report.checkpoint_observations.push({producer_kind:'csv',actor_slot:slot,arrival_sequence:0,kind:'external_preview',job_id:preview,state:'failed'});
    jobs.push({id,preview,importId,apply,slot,sector});
  }
  const proof={project_ref:project,ready:true,source_sha:sha,migration_sha256:fix,untrusted_secret_field:'must-not-copy'};
  const paths={manifestPath:join(dir,'fixture.json'),originalReportPath:join(dir,'original.json'),publicKeyFile:join(dir,'key.json'),backendProofPath:join(dir,'proof.json'),output:join(dir,'recovery.json')};
  for(const [path,value] of [[paths.manifestPath,manifest],[paths.originalReportPath,{reports:[report]}],[paths.publicKeyFile,{project_ref:project,publishable_key:'sb_publishable_mock'}],[paths.backendProofPath,proof],[manifest.accountsFile,credentials]])await writeFile(path,JSON.stringify(value),{mode:0o600});
  return {dir,manifest,report,proof,paths,jobs,users};
}

function backend(data,{lostApplyAck=false}={}){
  const resumed=new Set(),applied=new Set(),requests=[];let snapshots=0;
  const oracle=after=>Object.fromEntries([...data.manifest.integrity.after.steps[0].expect.assertions.map(r=>[r.path,0]),['original_pieces',4000],['registered_expectations',4],['replacement_requests_total',after?40:0],['replacement_requests_closed',0],['replacement_pieces',0]]);
  const fetcher=async(url,options)=>{
    const path=new URL(url).pathname,body=typeof options.body==='string'?JSON.parse(options.body):{};requests.push(path);
    if(path==='/auth/v1/token'){const user=data.users.get(body.email);return response({user:{id:user.id},access_token:`x.${Buffer.from(JSON.stringify({sub:user.id,session_id:user.session,role:'authenticated'})).toString('base64url')}.x`,refresh_token:'mock-refresh',expires_in:3600});}
    const subject=JSON.parse(Buffer.from(options.headers.Authorization.split('.')[1],'base64url')).sub;
    if(path==='/auth/v1/user')return response({id:subject});
    const alias=[...data.users].find(([,u])=>u.id===subject)[0],job=data.jobs.find(j=>alias===`csv-${j.slot+1}`);
    if(path.endsWith('get_leoflow_load_environment_v1'))return response({project_ref:project,fixture_id:data.manifest.fixtureId,schema_sha:sha});
    if(path.endsWith('get_leoflow_load_integrity_v1'))return response(oracle(snapshots++>0));
    if(path.endsWith('file_processing_capabilities_v1')){assert.equal(options.method,'GET');assert.equal(options.body,undefined);return response({external:true,pcp:true});}
    if(path.endsWith('resume_file_job_v1')){assert.equal(body.p_job_id,job.preview);assert.equal(resumed.has(job.preview),false);resumed.add(job.preview);return response({job_id:job.preview,kind:'external_preview',batch_id:job.id});}
    if(path.endsWith('queue_external_packaging_v1')){assert.equal(body.p_import_id,job.importId);assert.equal(body.p_confirmation,'CANARY'+job.slot);applied.add(job.apply);if(lostApplyAck)throw Error('ACK lost');return response({job_id:job.apply,kind:'external',durable:true});}
    if(path.endsWith('get_file_job_v1')){
      const preview=body.p_job_id===job.preview;assert.equal(preview||body.p_job_id===job.apply,true);
      return response({job_id:body.p_job_id,batch_id:job.id,sector_id:job.sector,kind:preview?'external_preview':'external',state:preview&&!resumed.has(job.preview)?'failed':'completed',error_code:resumed.has(job.preview)?null:'55P03',resource_id:job.importId,processed:1000,total:1000,updated_at:new Date().toISOString(),completed_at:new Date().toISOString()});
    }
    throw Error('Unapproved recovery endpoint '+path);
  };
  return {fetcher,resumed,applied,requests};
}

test('explicit recovery uses the same four failed previews and independent CSV Auth, journals apply receipts and leaves the failed canary intact',async()=>{
  const data=await fixture(),api=backend(data),previous=process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM;process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM=`staging:${project}:${fix}`;
  try{
    const original=await readFile(data.paths.originalReportPath),result=await recoverPreviews({...data.paths,fetcher:api.fetcher,authSpacingMs:0});
    assert.equal(result.success,true);assert.equal(result.original_canary_still_failed,true);assert.equal(result.capacity_certified,false);assert.equal(api.resumed.size,4);assert.equal(api.applied.size,4);
    assert.deepEqual(result.expected,{original_pieces:4000,completed_original_pieces:3960,missing:40,open_replacement_requests:40,images:8});
    assert.equal(api.requests.some(p=>p.includes('/storage/')||p.includes('queue_external_packaging_preview')||p.includes('create_pcp')||p.includes('stage_pcp')),false);
    assert.equal(result.entries.every(e=>e.phase==='completed'&&e.import_id&&e.apply_job_id&&e.phase_results.length===4),true);
    assert.deepEqual(await readFile(data.paths.originalReportPath),original);
    const saved=await readFile(data.paths.output,'utf8');for(const value of ['mock-auth-only','mock-refresh','must-not-copy','access_token','Authorization'])assert.equal(saved.includes(value),false);
  }finally{if(previous===undefined)delete process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM;else process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM=previous;await rm(data.dir,{recursive:true,force:true});}
});

test('lost apply ACK stops recovery once and preserves the known import/original preview for exact reconciliation',async()=>{
  const data=await fixture(),api=backend(data,{lostApplyAck:true}),previous=process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM;process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM=`staging:${project}:${fix}`;
  try{
    await assert.rejects(recoverPreviews({...data.paths,fetcher:api.fetcher,authSpacingMs:0}),/reconcile/);
    const saved=JSON.parse(await readFile(data.paths.output,'utf8'));assert.equal(api.resumed.size,1);assert.equal(api.applied.size,1);assert.equal(saved.entries[0].preview_job_id,data.jobs[0].preview);assert.equal(saved.entries[0].import_id,data.jobs[0].importId);assert.equal(saved.entries[0].apply_job_id,null);assert.equal(saved.entries[0].phase,'uncertain_or_failed_preserved');assert.equal(saved.success,false);
  }finally{if(previous===undefined)delete process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM;else process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM=previous;await rm(data.dir,{recursive:true,force:true});}
});

test('recovery refuses unfinished PCP/image evidence, mismatched staging and missing failed receipts before mutations',()=>{
  const manifest=fixtureTemplate(),report={schema_sha:sha,fixture_id:'capacity-parent-canary',profile:{pcp:4,csv:4},api_profile_passed:false,samples:[],checkpoint_observations:[]};manifest.schemaSha=sha;manifest.fixtureId=report.fixture_id;manifest.target={classification:'staging',projectRef:project,supabaseUrl:origin};
  assert.throws(()=>recoveryPreviewBindings(manifest,report),/PCP plans/);const prod=structuredClone(manifest);prod.target.projectRef='uozuzdfvnufsjsonswag';assert.throws(()=>recoveryPreviewBindings(prod,report),/exact failed/);
  assert.equal(explicitPreviewRecoveryPlan().steps[0].path,'/rest/v1/rpc/resume_file_job_v1');assert.equal(explicitPreviewRecoveryPlan().steps.some(s=>s.path.endsWith('queue_external_packaging_preview_v1')),false);
});
