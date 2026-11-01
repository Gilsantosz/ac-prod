import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {CAPACITY_PROJECT_REF,assertCapacityFixtureTarget} from './leoflow-capacity-auth-fixture.mjs';
import {makeSyntheticFiles,writeSyntheticFiles,syntheticPcpImage} from './leoflow-synthetic-files.mjs';
import {fixtureTemplate} from './leoflow-fixture-template.mjs';
import {durablePcpPlan,durableCsvPlan} from './leoflow-durable-plans.mjs';
import {readPrivateJson,createSession,executePlan,digest,sleep} from './leoflow-load-core.mjs';

const rpc=(name,body,extra={})=>({path:'/rest/v1/rpc/'+name,body,expect:{status:200},...extra});
const save=(file,value,flag='w')=>writeFile(file,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag});

export function planCapacityRun({parentFixture,runLabel,durationMs=1800000,producerPeriodMs=60000,pairs=4,volumes=[1000],scenario='few_missing',prearchiveOriginalCanary=false,maxBatches=8,maxPieces=20000,maxOriginalBytes=32*1024*1024,maxImageBytes=16*1024*1024}){
  if(!/^[a-z0-9-]{6,28}$/.test(parentFixture||'')||!/^[a-z0-9]{1,8}$/.test(runLabel||''))throw new Error('Use an immutable parent fixture and a short unique run label.');
  if(![1,2,3,4].includes(pairs)||!(durationMs>0&&durationMs<=7200000)||!(producerPeriodMs>=1000)||!volumes.length||volumes.some(v=>![1000,5000,10000,20000].includes(v))||!['few_missing','all_missing','equivalent_quantity','zero_missing'].includes(scenario))throw new Error('Invalid bounded paired workload.');
  if(typeof prearchiveOriginalCanary!=='boolean'||prearchiveOriginalCanary&&(durationMs>60000||volumes.some(v=>v!==1000)))throw new Error('Prearchived originals are limited to the explicit <=60s, 1k integration canary.');
  const fixtureId=parentFixture+'-'+runLabel,arrivals=Math.ceil(durationMs/producerPeriodMs),entries=[];
  const sizes=new Map([...new Set(volumes)].map(volume=>[volume,makeSyntheticFiles({runTag:fixtureId,volume,version:1}).pcp.length]));
  for(let sequence=0;sequence<arrivals;sequence++)for(let pair=1;pair<=pairs;pair++){
    const volume=volumes[(sequence*pairs+pair-1)%volumes.length],arrivalKey=`nominal-p${pair}-n${String(sequence+1).padStart(4,'0')}`;
    entries.push({pair,sequence,volume,arrivalKey,originalBytes:sizes.get(volume)});
  }
  if(prearchiveOriginalCanary&&entries.length>4)throw new Error('Prearchived integration canary is limited to four new batches.');
  const totalPieces=entries.reduce((n,e)=>n+e.volume,0),originalBytes=entries.reduce((n,e)=>n+e.originalBytes,0);
  const imageBytes=syntheticPcpImage().length+syntheticPcpImage({heavy:true}).length;
  if(![maxBatches,maxPieces,maxOriginalBytes,maxImageBytes].every(v=>Number.isSafeInteger(v)&&v>0)||entries.length>maxBatches||totalPieces>maxPieces||originalBytes>maxOriginalBytes||entries.length*imageBytes>maxImageBytes)throw new Error(`Preparation quota exceeded: ${entries.length} paired batches, ${totalPieces} potential pieces, ${originalBytes} original bytes and ${entries.length*imageBytes} image bytes. Raise explicit staging quotas only after reviewing the budget.`);
  return {format:'leoflow-paired-run-plan-v1',fixtureId,parentFixture,runLabel,durationMs,producerPeriodMs,pairs,scenario,volumes,arrivalsPerProducer:arrivals,entries,
    totals:{batches:entries.length,potentialOriginalPieces:totalPieces,originalBytes,images:entries.length*2,imageBytes:entries.length*imageBytes},quotas:{maxBatches,maxPieces,maxOriginalBytes,maxImageBytes},
    industrialEffectsBeforeLoad:0,pcpCsvShareOneBatch:true,originalArchiveMode:prearchiveOriginalCanary?'canary_prearchived':'arrival_required',
    profileLimitations:prearchiveOriginalCanary?['Original Storage upload/readback occurs during setup; this canary does not measure that arrival phase.','Canonical batch creation and durable receiving setup occur before load.','Original durable parts, normalized rows, acceptance, consumer, paired CSV and images remain measured.']:[]};
}

export function sourceExpectation(context,{sourceSha,scenario}){
  const uids=context.rowsParts.flatMap(part=>part.rows.map(row=>row.physicalBarcode)),expected=context.csv[scenario].expected;
  return {source_sha:sourceSha,scenario,volume:context.volume,original_sha256:context.originalSha256,original_bytes:context.originalBytes,original_uids:uids,
    expected_missing:expected.declared_missing_quantity,missing_uids:scenario==='all_missing'?uids:scenario==='few_missing'?uids.slice(-expected.declared_missing_quantity):[],
    group_uids:scenario==='equivalent_quantity'?uids.slice(0,10):[],official_sha256:context.csv[scenario].sha256,image_sha256:context.imageSha256,
    images:context.images.map(({file,...image})=>({...image,...(context.id&&context.arrivalKey?{storage_path:`${context.id}/${context.arrivalKey}/${image.fileKey}`}:{})}))};
}

/** Canary setup archives the owned original required by canonical batch creation.
 * No durable parts, normalized rows, acceptance, preview or industrial effect. */
export async function prepareCapacityRun({directory,outputDirectory,publicKeyFile,sourceSha,batchA,batchB,plan,fetcher=fetch,resume=false}){
  const dir=resolve(directory),out=resolve(outputDirectory);
  if(!out.startsWith('/private/tmp/')||!/^[a-f0-9]{40}$/.test(sourceSha||'')||process.env.LEOFLOW_CAPACITY_PREPARE_TARGET!==CAPACITY_PROJECT_REF)throw new Error('Explicit staging confirmation, final source SHA and private output directory are required.');
  if(plan.originalArchiveMode!=='canary_prearchived')throw new Error('Canonical batch creation requires an owned Storage original. Use explicit prearchive-original-canary for the limited integration canary; full arrival-time preparation is not implemented.');
  const app=JSON.parse(await readFile(join(dir,'app-manifest-209.json'),'utf8'));assertCapacityFixtureTarget(app.project_ref);
  if(plan.parentFixture!==app.run_tag||plan.industrialEffectsBeforeLoad!==0)throw new Error('Plan does not belong to this synthetic parent fixture.');
  const checked=planCapacityRun({parentFixture:plan.parentFixture,runLabel:plan.runLabel,durationMs:plan.durationMs,producerPeriodMs:plan.producerPeriodMs,pairs:plan.pairs,volumes:plan.volumes,scenario:plan.scenario,prearchiveOriginalCanary:true,...plan.quotas});
  if(JSON.stringify(checked)!==JSON.stringify(plan))throw new Error('The immutable quota plan was modified.');
  if([batchA,batchB].some(id=>!/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id||'')))throw new Error('Verified existing canonical A/B batches are required before any preparation write.');
  for(let pair=1;pair<=plan.pairs;pair++)if(app.actors.find(a=>a.alias===`pcp-${pair}`)?.sectorId!==app.actors.find(a=>a.alias===`csv-${pair}`)?.sectorId)throw new Error('Paired PCP/CSV actors must belong to the same verified sector.');
  const key=await readPrivateJson(publicKeyFile),accounts=await readPrivateJson(join(dir,'accounts-209.private.json'));
  if(key.project_ref!==CAPACITY_PROJECT_REF||!key.publishable_key?.startsWith('sb_publishable_'))throw new Error('Staging publishable key identity mismatch.');
  await mkdir(out,{mode:0o700,recursive:true});const stateFile=join(out,'preparation.private.json');
  const state=resume?await readPrivateJson(stateFile):{format:'leoflow-paired-run-preparation-v1',project_ref:CAPACITY_PROJECT_REF,source_sha:sourceSha,plan,entries:[],prepared:false,industrial_writes:false};
  if(state.source_sha!==sourceSha||JSON.stringify(state.plan)!==JSON.stringify(plan))throw new Error('Existing preparation/source/plan must be preserved.');
  if(!resume)await save(stateFile,state,'wx');
  const sessions=new Map(),origin=`https://${CAPACITY_PROJECT_REF}.supabase.co`;
  const actor=alias=>{const a=app.actors.find(a=>a.alias===alias);if(!a)throw new Error('Missing dedicated synthetic actor.');return a;};
  let lastLogin=0;
  const session=async alias=>{if(!sessions.has(alias)){if(Date.now()-lastLogin<2100)await sleep(2100-(Date.now()-lastLogin));const a=actor(alias),value=await createSession({origin,key:key.publishable_key,sectorId:a.sectorId,credential:accounts[alias],fetcher});if(value.subject!==a.id)throw new Error('Unexpected real Auth subject.');sessions.set(alias,value);lastLogin=Date.now();}return sessions.get(alias);};
  const request=async(alias,name,steps)=>{const result=await executePlan({name,steps},{origin,key:key.publishable_key,session:await session(alias),fetcher,timeoutMs:25000});if(!result.success){const error=new Error(`Preparation stopped at ${name}; reconcile saved receipts before another mutation.`);error.safeContext=result.context;error.code=result.code;error.serverCode=result.serverCode;throw error;}return result;};
  await request('canonical-observer','register-run',[rpc('register_leoflow_load_run_v1',{p_parent_fixture:app.run_tag,p_run_id:plan.fixtureId,p_source_sha:sourceSha})]);
  for(const entry of plan.entries){
    let saved=state.entries.find(e=>e.arrivalKey===entry.arrivalKey);
    if(saved?.phase==='registered_receiving')continue;
    if(saved&&!['files_ready','original_archived'].includes(saved.phase))throw new Error('An uncertain archive/batch creation/begin/registration is preserved. Reconcile its exact receipt before resuming.');
    const folder=join(out,entry.arrivalKey);
    if(!saved){
      const files=await writeSyntheticFiles({directory:folder,runTag:plan.fixtureId,volumes:[entry.volume],version:entry.sequence*4+entry.pair});
      saved={...entry,phase:'files_ready',contextFile:files.volumes[0].context_file};state.entries.push(saved);await save(stateFile,state);
    }
    const context=JSON.parse(await readFile(saved.contextFile,'utf8')),pcp=`pcp-${entry.pair}`;
    try{
      const archivePath=`${plan.fixtureId}/${entry.arrivalKey}/composition.tsv`;
      if(saved.phase==='files_ready'){
        saved.phase='archiving_original';await save(stateFile,state);const startedAt=new Date().toISOString();
        const archive=await request(pcp,'canary-setup-archive-original',[
          {name:'setup-archive-pcp-original',path:`/storage/v1/object/productive-backups/${archivePath}`,method:'POST',rawFile:context.originalFile,sha256:context.originalSha256,maxBytes:12*1024*1024,contentType:'text/tab-separated-values',expect:{status:200}},
          {name:'setup-verify-pcp-original',path:`/storage/v1/object/authenticated/productive-backups/${archivePath}`,method:'GET',responseSha256:context.originalSha256,expect:{status:200}},
        ]);
        saved.originalArchive={path:archivePath,sha256:context.originalSha256,bytes:context.originalBytes,verified:true,started_at:startedAt,finished_at:new Date().toISOString(),duration_ms:archive.durationMs,request_bytes:archive.requestBytes,response_bytes:archive.responseBytes,excluded_from_measured_arrival:true};
        saved.phase='original_archived';await save(stateFile,state);
      }
      if(!saved.originalArchive?.verified||saved.originalArchive.path!==archivePath||saved.originalArchive.sha256!==context.originalSha256||saved.originalArchive.bytes!==context.originalBytes)throw new Error('Verified setup archive identity mismatch.');
      saved.phase='creating_batch';await save(stateFile,state);
      const receipt=(await request(pcp,'create-paired-receiving',[rpc('create_pcp_import_batch',{p_file:{file_name:'composition.tsv',general_lot_code:context.generalLotCode,file_size:context.originalBytes,source_format:'tsv',total_lines:context.volume,valid_lines:context.volume,raw_xml_storage_path:archivePath}},{capture:{batchId:'id'}}),
        rpc('begin_pcp_file_job_v1',{p_batch_id:{$value:'batchId'},p_file_hash:context.originalSha256,p_file_bytes:context.originalBytes,p_rows:context.volume,p_metadata:context.metadata},{capture:{jobId:'job_id'}})])).context;
      saved.id=receipt.batchId;saved.jobId=receipt.jobId;saved.phase='receiving';await save(stateFile,state);
      await request('canonical-observer','register-source-expectation',[rpc('register_leoflow_load_batch_v1',{p_fixture_id:plan.fixtureId,p_batch_id:saved.id,p_expectation:sourceExpectation({...context,id:saved.id,arrivalKey:entry.arrivalKey},{sourceSha,scenario:plan.scenario})})]);
      const prepared={...context,id:saved.id,jobId:saved.jobId,arrivalKey:entry.arrivalKey,originalArchive:saved.originalArchive},raw=JSON.stringify(prepared),file=join(folder,'prepared-context.json');
      await writeFile(file,raw,{mode:0o600,flag:'wx'});saved.contextFile=file;saved.contextSha256=digest(raw);saved.originalSha256=context.originalSha256;saved.officialSha256=context.csv[plan.scenario].sha256;saved.phase='registered_receiving';await save(stateFile,state);
    }catch(error){saved.id=error.safeContext?.batchId??saved.id??null;saved.jobId=error.safeContext?.jobId??saved.jobId??null;saved.errorCode=error.code??'preparation_guard';saved.serverCode=error.serverCode??null;await save(stateFile,state);throw error;}
  }
  const manifest=fixtureTemplate();Object.assign(manifest,{bindingRequired:false,fixtureId:plan.fixtureId,schemaSha:sourceSha,accountsFile:join(dir,'accounts-209.private.json'),producerPeriodMs:plan.producerPeriodMs,
    target:{classification:'staging',projectRef:CAPACITY_PROJECT_REF,supabaseUrl:origin,frontendUrl:'http://127.0.0.1:4173'},preparation:state.plan,
    profileLimitations:plan.profileLimitations,originalArchiveMeasured:false});
  const batches=Object.fromEntries(app.sectors.map(s=>[s.id,s.letter==='A'?batchA:batchB]));
  if(Object.values(batches).some(id=>!/^[0-9a-f-]{36}$/.test(id||'')))throw new Error('Existing canonical A/B consultation batches are required; future receiving batches cannot serve a valid opening burst.');
  manifest.readers=app.actors.filter(a=>a.kind==='reader').sort((a,b)=>a.alias.localeCompare(b.alias)).map(a=>({credential:a.alias,sectorId:a.sectorId,resources:[{kind:'general_lot',id:batches[a.sectorId]}]}));
  const observer=actor('canonical-observer');manifest.observer={credential:observer.alias,sectorId:observer.sectorId};
  manifest.producers=Object.fromEntries(['pcp','csv'].map(kind=>[kind,{actors:Array.from({length:plan.pairs},(_,i)=>{const a=actor(`${kind}-${i+1}`);return {credential:a.alias,sectorId:a.sectorId,resources:state.entries.filter(e=>e.pair===i+1).map(e=>({id:e.id,jobId:e.jobId,arrivalKey:e.arrivalKey,contextFile:e.contextFile,contextSha256:e.contextSha256,sourceFileSha256:kind==='pcp'?e.originalSha256:e.officialSha256}))};}),plan:kind==='pcp'?durablePcpPlan({prepared:true,originalPrearchived:true}):durableCsvPlan(plan.scenario)}]));
  const foreign=app.sectors.find(s=>s.id!==manifest.readers[0].sectorId);
  manifest.isolationChecks=[{credential:'reader-001',resource:{id:batches[foreign.id]},plan:{name:'reader-cannot-read-other-sector',steps:[rpc('get_order_consultation_summary_v2',{p_kind:'general_lot',p_target_id:{$value:'resource.id'}},{expect:{status:200,assertions:[{path:'found',equals:false}]}})]}},
    {credential:'reader-001',resource:{id:foreign.id},plan:{name:'reader-cannot-enter-other-sector',steps:[rpc('get_active_sector_context_v1',{p_sector_id:{$value:'resource.id'}},{expect:{status:403}})]}}];
  state.prepared=true;state.finished_at=new Date().toISOString();state.manifest_sha256=digest(JSON.stringify(manifest));await save(stateFile,state);await save(join(out,'fixture.json'),manifest,'wx');
  return {project_ref:CAPACITY_PROJECT_REF,fixture_id:plan.fixtureId,source_sha:sourceSha,prepared:true,receiving_unaccepted:state.entries.length,accepted_jobs:0,industrial_effects:0,original_archive_measured:false,profile_limitations:plan.profileLimitations,archive_setup_bytes:state.entries.reduce((sum,e)=>sum+e.originalArchive.bytes,0),archive_setup_duration_ms:state.entries.reduce((sum,e)=>sum+e.originalArchive.duration_ms,0),totals:plan.totals,manifest:join(out,'fixture.json')};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
  const {values}=parseArgs({options:{mode:{type:'string',default:'plan'},directory:{type:'string'},output:{type:'string'},'public-key-file':{type:'string'},'source-sha':{type:'string'},'run-label':{type:'string'},'duration-seconds':{type:'string',default:'1800'},'producer-period-seconds':{type:'string',default:'60'},pairs:{type:'string',default:'4'},volumes:{type:'string',default:'1000'},scenario:{type:'string',default:'few_missing'},'prearchive-original-canary':{type:'boolean',default:false},'max-batches':{type:'string',default:'8'},'max-pieces':{type:'string',default:'20000'},'max-original-bytes':{type:'string',default:String(32*1024*1024)},'max-image-bytes':{type:'string',default:String(16*1024*1024)},'batch-a':{type:'string'},'batch-b':{type:'string'},resume:{type:'boolean',default:false}}});
  const app=JSON.parse(await readFile(join(values.directory,'app-manifest-209.json'),'utf8'));assertCapacityFixtureTarget(app.project_ref);
  const plan=planCapacityRun({parentFixture:app.run_tag,runLabel:values['run-label'],durationMs:Number(values['duration-seconds'])*1000,producerPeriodMs:Number(values['producer-period-seconds'])*1000,pairs:Number(values.pairs),volumes:values.volumes.split(',').map(Number),scenario:values.scenario,prearchiveOriginalCanary:values['prearchive-original-canary'],maxBatches:Number(values['max-batches']),maxPieces:Number(values['max-pieces']),maxOriginalBytes:Number(values['max-original-bytes']),maxImageBytes:Number(values['max-image-bytes'])});
  if(values.mode==='plan')console.log(JSON.stringify(plan));else if(values.mode==='prepare')console.log(JSON.stringify(await prepareCapacityRun({directory:values.directory,outputDirectory:values.output,publicKeyFile:values['public-key-file'],sourceSha:values['source-sha'],batchA:values['batch-a'],batchB:values['batch-b'],plan,resume:values.resume})));else throw new Error('Use mode plan or prepare.');
}catch(error){console.error(error.message);process.exitCode=1;}}
