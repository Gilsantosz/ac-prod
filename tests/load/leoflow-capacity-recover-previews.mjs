import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {CAPACITY_PROJECT_REF} from './leoflow-capacity-auth-fixture.mjs';
import {createSession,executePlan,readPrivateJson,digest,sleep,assertDistinctSessions} from './leoflow-load-core.mjs';
import {durableCsvPlan} from './leoflow-durable-plans.mjs';

const rpc=(name,body,extra={})=>({name,path:'/rest/v1/rpc/'+name,body,expect:{status:200},...extra});
const safe=result=>{const {context,...metrics}=result;return metrics;};
const readJson=async path=>{try{return JSON.parse(await readFile(path,'utf8'));}catch{throw new Error('Invalid explicit recovery evidence JSON.');}};

export function recoveryPreviewBindings(manifest,report){
  if(manifest.target?.classification!=='staging'||manifest.target?.projectRef!==CAPACITY_PROJECT_REF||manifest.target?.supabaseUrl!==`https://${CAPACITY_PROJECT_REF}.supabase.co`||report.schema_sha!==manifest.schemaSha||report.fixture_id!==manifest.fixtureId||report.profile?.pcp!==4||report.profile?.csv!==4||report.api_profile_passed!==false)throw new Error('Recovery requires the exact failed four-pair staging canary evidence.');
  const pcps=report.samples.filter(s=>s.kind==='pcp');
  if(pcps.length!==4||pcps.some(s=>s.sequence!==0||s.success!==true)||new Set(pcps.map(s=>s.slot)).size!==4)throw new Error('All four original PCP plans, including images, must finish before preview recovery.');
  return manifest.producers.csv.actors.map((actor,slot)=>{
    if(actor.resources.length!==1||actor.credential!==`csv-${slot+1}`)throw new Error('Recovery is restricted to the existing one-arrival CSV actors.');
    const resource=actor.resources[0],checkpoints=report.checkpoint_observations.filter(o=>o.producer_kind==='csv'&&o.actor_slot===slot&&o.arrival_sequence===0&&o.kind==='external_preview');
    const ids=[...new Set(checkpoints.map(o=>o.job_id))];
    if(ids.length!==1||checkpoints.at(-1)?.state!=='failed')throw new Error('Each original actor must have one recorded failed preview receipt.');
    return {slot,actor,resource,previewId:ids[0]};
  });
}

export function explicitPreviewRecoveryPlan(variant='few_missing'){
  const plan=durableCsvPlan(variant);
  return {...plan,name:'explicit-original-preview-recovery',steps:[
    rpc('resume_file_job_v1',{p_job_id:{$value:'previewJobId'}},{receipt:true,expect:{status:200,assertions:[{path:'job_id',equals:{$value:'previewJobId'}},{path:'kind',equals:'external_preview'},{path:'batch_id',equals:{$value:'resource.id'}}]}}),
    ...plan.steps.slice(1),
  ]};
}

export async function recoverPreviews({manifestPath,originalReportPath,publicKeyFile,backendProofPath,output,fetcher=fetch,authSpacingMs=2100}){
  const [manifest,raw,proof,key]=await Promise.all([readJson(manifestPath),readJson(originalReportPath),readJson(backendProofPath),readPrivateJson(publicKeyFile)]);
  if(key.project_ref!==CAPACITY_PROJECT_REF||!key.publishable_key?.startsWith('sb_publishable_')||proof.project_ref!==CAPACITY_PROJECT_REF||proof.ready!==true||!/^[a-f0-9]{40}$/.test(proof.source_sha||'')||!/^[a-f0-9]{64}$/.test(proof.migration_sha256||'')||process.env.LEOFLOW_CAPACITY_RECOVER_CONFIRM!==`staging:${CAPACITY_PROJECT_REF}:${proof.migration_sha256}`||!Number.isSafeInteger(authSpacingMs)||authSpacingMs<0||authSpacingMs>60000)throw new Error('Explicit applied-fix proof and staging recovery confirmation are required.');
  const reports=raw.reports||[raw],matches=reports.filter(r=>r.fixture_id===manifest.fixtureId&&r.schema_sha===manifest.schemaSha);
  if(matches.length!==1)throw new Error('Select exactly the original failed canary report.');
  const original=matches[0],bindings=recoveryPreviewBindings(manifest,original),out=resolve(output);
  if(!out.startsWith('/private/tmp/'))throw new Error('Recovery receipts require a new private temporary output file.');
  await mkdir(dirname(out),{recursive:true,mode:0o700});
  const safeProof=Object.fromEntries(['project_ref','ready','source_sha','migration_sha256','live_migration_version','worker_function_md5','applied_at','environment_sha'].filter(key=>Object.hasOwn(proof,key)).map(key=>[key,proof[key]]));
  const state={format:'leoflow-explicit-preview-recovery-v1',project_ref:CAPACITY_PROJECT_REF,fixture_id:manifest.fixtureId,original_source_sha:manifest.schemaSha,recovery_source_sha:proof.source_sha,recovery_runner_sha256:digest(await readFile(new URL(import.meta.url))),backend_proof:safeProof,backend_proof_basis:'Operator-provided applied-fix attestation; original staging environment and current authenticated capabilities are independently read before mutation.',started_at:new Date().toISOString(),original_report_sha256:digest(await readFile(originalReportPath)),original_canary_still_failed:true,capacity_certified:false,entries:[],success:false};
  await writeFile(out,JSON.stringify(state,null,2)+'\n',{mode:0o600,flag:'wx'});
  const save=()=>writeFile(out,JSON.stringify(state,null,2)+'\n',{mode:0o600});
  try{
    const origin=`https://${CAPACITY_PROJECT_REF}.supabase.co`,credentials=await readPrivateJson(resolve(dirname(manifestPath),manifest.accountsFile)),sessions=new Map();
    for(const actor of [manifest.observer,...bindings.map(b=>b.actor)]){
      if(sessions.size)await sleep(authSpacingMs);
      sessions.set(actor.credential,await createSession({origin,key:key.publishable_key,sectorId:actor.sectorId,credential:credentials[actor.credential],fetcher}));
    }
    assertDistinctSessions([...sessions.values()]);
    const execute=(plan,actor,context={},readOnly=false)=>executePlan(plan,{origin,key:key.publishable_key,session:sessions.get(actor.credential),context,fetcher,readOnly,timeoutMs:900000});
    const observer=manifest.observer,observerContext={fixtureId:manifest.fixtureId,schemaSha:manifest.schemaSha};
    const environment=structuredClone(manifest.environmentProbe);environment.steps[0].expect.assertions=[{path:'project_ref',equals:CAPACITY_PROJECT_REF},{path:'fixture_id',equals:manifest.fixtureId},{path:'schema_sha',equals:proof.environment_sha??manifest.schemaSha}];
    if(!(await execute(environment,observer,observerContext,true)).success)throw new Error('Recovery environment/source marker mismatch.');
    const snapshot=async()=>{
      const result=await execute({name:'independent-recovery-integrity',steps:[rpc('get_leoflow_load_integrity_v1',{p_fixture_id:manifest.fixtureId},{capture:{integrity:''}})]},observer,{},true);
      if(!result.success)throw new Error('Independent recovery integrity read failed.');return result.context.integrity;
    };
    state.before=await snapshot();
    if(state.before.original_pieces!==4000||state.before.image_association_mismatches!==0||state.before.image_b1_mismatches!==0||state.before.production_entries!==0||state.before.operator_stage_readings!==0||state.before.shipping_inferred!==0)throw new Error('Original PCP/image or production-preservation baseline is not ready.');
    // Verify every original failed receipt and capability before resuming any.
    for(const binding of bindings){
      const path=resolve(dirname(manifestPath),binding.resource.contextFile);if((await stat(path)).size>64*1024*1024)throw new Error('Private context bound exceeded.');
      const bytes=await readFile(path);if(digest(bytes)!==binding.resource.contextSha256)throw new Error('Immutable recovery context changed.');
      binding.context={...JSON.parse(bytes.toString()),...binding.resource};
      const variant=manifest.producers.csv.plan.fixtureVariant,source=binding.context.csv?.[variant];
      if(!source||source.sha256!==binding.resource.sourceFileSha256||digest(Buffer.from(source.base64,'base64'))!==source.sha256)throw new Error('Original official source bytes/hash changed.');
      const checks=await execute({name:'original-preview-recovery-preflight',steps:[
        {name:'file-processing-capabilities',path:'/rest/v1/rpc/file_processing_capabilities_v1',method:'GET',expect:{status:200,assertions:[{path:'external',equals:true},{path:'pcp',equals:true}]}},
        rpc('get_file_job_v1',{p_job_id:binding.previewId},{expect:{status:200,assertions:[{path:'job_id',equals:binding.previewId},{path:'batch_id',equals:binding.resource.id},{path:'sector_id',equals:binding.actor.sectorId},{path:'kind',equals:'external_preview'},{path:'state',equals:'failed'},{path:'error_code',equals:'55P03'}]}}),
      ]},binding.actor,{},true);
      if(!checks.success)throw new Error('Original preview is no longer the expected recoverable lock failure.');
      state.entries.push({slot:binding.slot,batch_id:binding.resource.id,preview_job_id:binding.previewId,official_sha256:source.sha256,phase:'verified_failed_55P03'});
    }
    await save();
    for(const binding of bindings){
      const entry=state.entries.find(e=>e.slot===binding.slot);entry.phase='explicit_resume_requested';await save();
      const plan=explicitPreviewRecoveryPlan(manifest.producers.csv.plan.fixtureVariant),phases=['resume','preview','apply_receipt','apply_terminal'];
      let context={resource:binding.context,previewJobId:binding.previewId};entry.phase_results=[];
      for(let index=0;index<plan.steps.length;index++){
        entry.phase=phases[index]+'_requested';await save();
        const result=await execute({...plan,name:plan.name+'-'+phases[index],steps:[plan.steps[index]]},binding.actor,context);
        context=result.context??context;entry.phase_results.push({phase:phases[index],metrics:safe(result)});
        entry.import_id=context.importId??null;entry.apply_job_id=context.applyJobId??null;entry.phase=result.success?phases[index]+'_acknowledged':'uncertain_or_failed_preserved';await save();
        if(!result.success)throw new Error('Explicit recovery stopped; reconcile the saved original/apply receipts before any further mutation.');
      }
      entry.phase='completed';await save();
    }
    state.after=await snapshot();
    const plan=structuredClone(manifest.integrity.after);plan.steps[0].expect.assertions=plan.steps[0].expect.assertions.map(rule=>rule.sameAsBefore?{path:rule.path,equals:state.before[rule.path]}:rule);
    const validation=await execute(plan,observer,observerContext,true);state.independent_oracle_passed=validation.success;
    const expectedMissing=bindings.reduce((sum,b)=>sum+b.context.csv[manifest.producers.csv.plan.fixtureVariant].expected.declared_missing_quantity,0),expectedImages=bindings.reduce((sum,b)=>sum+b.context.images.length,0);
    state.expected={original_pieces:4000,completed_original_pieces:4000-expectedMissing,missing:expectedMissing,open_replacement_requests:expectedMissing,images:expectedImages};
    state.success=validation.success&&state.after.original_pieces===4000&&state.after.registered_expectations===4&&state.after.replacement_requests_total===expectedMissing&&state.after.replacement_requests_closed===0&&state.after.replacement_pieces===0;
    state.verified_totals_basis='Actual original/replacement counters plus independent zero-mismatch assertions for each registered source population, physical missing identity, active official bytes/hash, image associations and B1; expected totals are not job counters.';
    state.finished_at=new Date().toISOString();await save();return state;
  }catch(error){state.failure=error.message;state.finished_at=new Date().toISOString();await save();throw error;}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
  const {values}=parseArgs({options:{manifest:{type:'string'},'original-report':{type:'string'},'public-key-file':{type:'string'},'backend-proof':{type:'string'},output:{type:'string'}}});
  if(Object.values(values).length!==5)throw new Error('Explicit original manifest/report, private key, applied backend proof and new recovery output are required.');
  const result=await recoverPreviews({manifestPath:values.manifest,originalReportPath:values['original-report'],publicKeyFile:values['public-key-file'],backendProofPath:values['backend-proof'],output:values.output});console.log(JSON.stringify({success:result.success,original_canary_still_failed:true,capacity_certified:false,expected:result.expected,output:values.output}));if(!result.success)process.exitCode=1;
}catch(error){console.error(error.message);process.exitCode=1;}}
