import { readFile,writeFile,stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { resolve,join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CAPACITY_PROJECT_REF,assertCapacityFixtureTarget } from './leoflow-capacity-auth-fixture.mjs';
import { createSession,executePlan,digest } from './leoflow-load-core.mjs';
import { legacyPcpFixtureSeedPlan } from './leoflow-durable-plans.mjs';

export async function seedCanonicalPcpFixture({directory,contextFile,actorAlias,publicKeyFile,output,resume=false,fetcher=fetch}){
  const dir=resolve(directory),app=JSON.parse(await readFile(join(dir,'app-manifest.json'),'utf8'));
  assertCapacityFixtureTarget(app.project_ref);
  if(process.env.LEOFLOW_CAPACITY_SEED_TARGET!==CAPACITY_PROJECT_REF)throw new Error('Explicit capacity-test seed target confirmation is required.');
  const actor=app.actors.find(actor=>actor.alias===actorAlias&&actor.kind==='pcp');if(!actor)throw new Error('Only a dedicated synthetic PCP producer may prepare these fixtures.');
  const accountPath=join(dir,'accounts.private.json');if((await stat(accountPath)).mode&0o077)throw new Error('Unsafe private account file permissions.');
  const accounts=JSON.parse(await readFile(accountPath,'utf8')),keyConfig=JSON.parse(await readFile(publicKeyFile,'utf8'));
  if(keyConfig.project_ref!==CAPACITY_PROJECT_REF||!keyConfig.publishable_key?.startsWith('sb_publishable_'))throw new Error('Staging key target mismatch.');
  const context=JSON.parse(await readFile(contextFile,'utf8'));
  if(!context.runTag?.startsWith(app.run_tag)||![1000,5000,10000,20000].includes(context.volume)||digest(await readFile(context.originalFile))!==context.originalSha256)throw new Error('Versioned synthetic file identity/hash validation failed.');
  if(!Array.isArray(context.rowsParts)||context.rowsParts.some(part=>!Number.isInteger(part.lastRow)||typeof part.finalize!=='boolean'))throw new Error('Regenerate the current versioned fixture context before seeding.');
  const origin=`https://${CAPACITY_PROJECT_REF}.supabase.co`,session=await createSession({origin,key:keyConfig.publishable_key,credential:accounts[actorAlias],sectorId:actor.sectorId,fetcher});
  let checkpoint;
  if(resume){
    checkpoint=JSON.parse(await readFile(output,'utf8'));
    if(checkpoint.project_ref!==CAPACITY_PROJECT_REF||checkpoint.actor_alias!==actorAlias||checkpoint.original_sha256!==context.originalSha256||!checkpoint.batch_id)throw new Error('No confirmed matching batch receipt to resume. Reconcile uncertain creation before continuing.');
    const info=await fetcher(`${origin}/rest/v1/promob_import_batches?id=eq.${checkpoint.batch_id}&select=id,imported_by,status,raw_xml_storage_path,file_size`,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{apikey:keyConfig.publishable_key,Authorization:`Bearer ${session.accessToken}`,'x-client-info':`acprod-workspace/1/${actor.sectorId}`}});
    const rows=info.ok?await info.json():null;
    if(!Array.isArray(rows)||rows.length!==1||rows[0].imported_by!==session.subject||rows[0].raw_xml_storage_path!==`${app.run_tag}/${checkpoint.request_key}/composition.tsv`||rows[0].file_size!==context.originalBytes||rows[0].status==='cancelled')throw new Error('Canonical batch/original/owner receipt is not safe to resume.');
    // Replaying the same committed row numbers/piece UIDs is the documented
    // idempotent canonical path, after receipt validation, never another batch.
  }else{
    checkpoint={project_ref:CAPACITY_PROJECT_REF,run_tag:app.run_tag,actor_alias:actorAlias,sector_id:actor.sectorId,original_sha256:context.originalSha256,context_file:resolve(contextFile),request_key:randomUUID(),batch_id:null,success:false,phase:'receiving',production_writes:false};
    await writeFile(output,JSON.stringify(checkpoint,null,2)+'\n',{mode:0o600,flag:'wx'});
  }
  const started=performance.now();
  const result=await executePlan(legacyPcpFixtureSeedPlan({resume}),{origin,key:keyConfig.publishable_key,session,context:{fixtureId:app.run_tag,resource:context,requestKey:checkpoint.request_key,...(resume?{batchId:checkpoint.batch_id}:{})},fetcher,readOnly:false});
  const report={...checkpoint,batch_id:result.context?.batchId||checkpoint.batch_id,success:result.success,phase:result.success?'processed':'requires_receipt_review',elapsed_ms:Math.round(performance.now()-started),requests:result.requests,request_bytes:result.requestBytes,response_bytes:result.responseBytes,error_code:result.code||null,server_code:result.serverCode||null,operations:result.operations,original_pieces_expected:context.volume,credentials_disclosed:false};
  await writeFile(output,JSON.stringify(report,null,2)+'\n',{mode:0o600});
  return {project_ref:CAPACITY_PROJECT_REF,actor_alias:actorAlias,batch_id:report.batch_id,success:result.success,pieces_expected:context.volume,elapsed_ms:report.elapsed_ms,requests:report.requests,error_code:report.error_code,server_code:report.server_code,private_receipt:resolve(output),production_writes:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const {values}=parseArgs({options:{directory:{type:'string'},'context-file':{type:'string'},actor:{type:'string'},'public-key-file':{type:'string'},output:{type:'string'},resume:{type:'boolean',default:false}}});
    const result=await seedCanonicalPcpFixture({directory:values.directory,contextFile:values['context-file'],actorAlias:values.actor,publicKeyFile:values['public-key-file'],output:values.output,resume:values.resume});console.log(JSON.stringify(result));if(!result.success)process.exitCode=1;
  }catch(error){console.error(error.message);process.exitCode=1;}
}
