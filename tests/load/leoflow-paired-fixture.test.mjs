import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {capacityPairingSql,capacityPairingCleanupSql} from './leoflow-capacity-pairing-sql.mjs';
import {planCapacityRun,sourceExpectation,prepareCapacityRun} from './leoflow-capacity-prepare-run.mjs';
import {writeSyntheticFiles} from './leoflow-synthetic-files.mjs';
import {durablePcpPlan} from './leoflow-durable-plans.mjs';
import {createSession,executePlan} from './leoflow-load-core.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');

test('paired preparation has explicit quotas, unique arrivals and no duplicated CSV composition population',()=>{
  assert.throws(()=>planCapacityRun({parentFixture:'capacity-parent',runLabel:'r30'}),/quota exceeded/);
  const plan=planCapacityRun({parentFixture:'capacity-parent',runLabel:'r30',durationMs:1800000,maxBatches:120,maxPieces:120000,maxImageBytes:128*1024*1024});
  assert.equal(plan.entries.length,120);assert.equal(plan.totals.potentialOriginalPieces,120000);assert.equal(plan.pcpCsvShareOneBatch,true);
  assert.equal(new Set(plan.entries.map(e=>e.arrivalKey)).size,120);assert.equal(plan.industrialEffectsBeforeLoad,0);
  assert.equal(plan.totals.images,240);assert.ok(plan.totals.imageBytes>=120*524288);
  assert.equal(plan.originalArchiveMode,'arrival_required');
  assert.throws(()=>planCapacityRun({parentFixture:'capacity-parent',runLabel:'r30',prearchiveOriginalCanary:true,durationMs:120000}),/limited/);
  assert.throws(()=>planCapacityRun({parentFixture:'capacity-parent',runLabel:'big',prearchiveOriginalCanary:true,durationMs:60000,volumes:[5000]}),/limited/);
  assert.throws(()=>durablePcpPlan({originalPrearchived:true}),/prepared canary/);
});

for(const volume of [1000,3500])test(`registered${volume} staging batches publish exact routes; forged actors, foreign batches and cleanup drift fail closed`,async()=>{
  const pcpOnly=volume===3500,arrivalKey=pcpOnly?'factory-p1-n0001':'nominal-p1-n0001';
  const db=new PGlite(),folder=await mkdtemp('/private/tmp/leoflow-paired-unit-'),project='smnsihksrhzbkhcbdjfu',source='b'.repeat(40),parent='capacity-parent',run=parent+'-unit';
  const observer=randomUUID(),producer=randomUUID(),foreignActor=randomUUID(),sector=randomUUID(),batch=randomUUID(),job=randomUUID(),lot=randomUUID();
  try{
    const files=await writeSyntheticFiles({directory:join(folder,'bytes'),runTag:run,volumes:[volume]});const context=JSON.parse(await readFile(files.volumes[0].context_file,'utf8'));
    const expectation={...sourceExpectation({...context,id:batch,arrivalKey},{sourceSha:source,scenario:pcpOnly?'all_missing':'few_missing'}),...(pcpOnly?{expectation_mode:'pcp_only'}:{})},original=await readFile(context.originalFile);
    const cells=['cut','edge','separation','packaging'].map((stage,index)=>({name:'unit-'+stage,stage,step:index+1}));
    await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.uid',true),'')::uuid$$;
      CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
      CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.sector',true),'')::uuid$$;
      CREATE FUNCTION private.file_job_sector_v1() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT CASE WHEN current_setting('fixture.worker',true)='true' THEN private.ws_requested_sector() END$$;
      CREATE TABLE private.leoflow_capacity_fixture_registry_v1(run_tag text PRIMARY KEY,project_ref text,guard_nonce uuid);
      CREATE TABLE private.leoflow_capacity_app_scopes_v1(run_tag text PRIMARY KEY,project_ref text,source_sha text,observer_id uuid,payload jsonb);
      CREATE TABLE private.leoflow_capacity_expected_batches_v1(run_tag text,batch_id uuid,sector_id uuid,scenario text,volume integer,expected_missing integer,expected_replacements integer,expected_missing_uids jsonb,group_uids jsonb,expected_file_hash text,PRIMARY KEY(run_tag,batch_id));
      CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,imported_by uuid,status text,raw_xml_storage_path text,file_size bigint,total_parts integer);
      CREATE TABLE private.file_jobs_v1(id uuid,kind text,batch_id uuid,created_by uuid,sector_id uuid,state text,original_path text,file_hash text,total integer,original_bytes bytea,created_at timestamptz DEFAULT now(),accepted_at timestamptz,lease_until timestamptz);
      CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid);
      CREATE TABLE public.production_pieces(id uuid,pcp_import_batch_id uuid);
      CREATE TABLE public.production_lots(id uuid,pcp_import_batch_id uuid,current_cell text);
      CREATE TABLE public.production_routes(lot_id uuid,step_order integer,step_name text,cell_name text,required boolean,status text);
      CREATE FUNCTION public.get_leoflow_load_environment_v1(p_fixture_id text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN IF auth.uid() IS DISTINCT FROM (SELECT observer_id FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=p_fixture_id) THEN RAISE EXCEPTION 'observer only' USING errcode='42501';END IF;RETURN '{}'::jsonb;END$$;`);
    const payload={actors:[{id:producer,kind:'pcp',sectorId:sector}],sectors:[{id:sector,cells}]};
    await db.query('INSERT INTO private.leoflow_capacity_fixture_registry_v1 VALUES($1,$2,$3)',[parent,project,randomUUID()]);
    await db.query('INSERT INTO private.leoflow_capacity_app_scopes_v1 VALUES($1,$2,$3,$4,$5::jsonb)',[parent,project,source,observer,JSON.stringify(payload)]);
    await db.exec(capacityPairingSql({projectRef:project,sourceSha:source}));
    for(const role of ['authenticated','service_role']){assert.equal((await db.query("SELECT has_function_privilege($1,'private.leoflow_capacity_publish_registered_batch_v1()','EXECUTE') allowed",[role])).rows[0].allowed,false);assert.equal((await db.query("SELECT has_table_privilege($1,'private.leoflow_capacity_file_expectations_v1','SELECT,INSERT,UPDATE,DELETE') allowed",[role])).rows[0].allowed,false);}
    await db.query("SELECT set_config('fixture.uid',$1,false),set_config('fixture.sector',$2,false)",[observer,sector]);
    await db.query('SELECT public.register_leoflow_load_run_v1($1,$2,$3)',[parent,run,source]);
    await db.query("INSERT INTO public.promob_import_batches VALUES($1,$2,'pending',$3,$4,0)",[batch,producer,run+'/'+arrivalKey+'/composition.tsv',original.length]);
    await db.query("INSERT INTO private.file_jobs_v1(id,kind,batch_id,created_by,sector_id,state,original_path,file_hash,total,original_bytes) VALUES($1,'pcp',$2,$3,$4,'receiving',$5,$6,$8,$7)",[job,batch,producer,sector,run+'/'+arrivalKey+'/composition.tsv',sha(original),original,volume]);
    await db.query("INSERT INTO private.ws_ownership VALUES('promob_import_batches',$1,$2)",[batch,sector]);
    const register=()=>db.query('SELECT public.register_leoflow_load_batch_v1($1,$2,$3::jsonb)',[run,batch,JSON.stringify(expectation)]);
    await db.query("SELECT set_config('fixture.uid',$1,false)",[producer]);await assert.rejects(register(),e=>e.code==='42501');
    await db.query("SELECT set_config('fixture.uid',$1,false)",[observer]);
    await db.query("UPDATE public.promob_import_batches SET raw_xml_storage_path='foreign/real.tsv' WHERE id=$1",[batch]);await assert.rejects(register(),e=>e.code==='42501');
    await db.query('UPDATE public.promob_import_batches SET raw_xml_storage_path=NULL WHERE id=$1',[batch]);await assert.rejects(register(),e=>e.code==='42501');
    await db.query('UPDATE public.promob_import_batches SET raw_xml_storage_path=$2 WHERE id=$1',[batch,run+'/'+arrivalKey+'/composition.tsv']);
    await register();await register();assert.equal((await db.query('SELECT count(*) n FROM private.leoflow_capacity_expected_batches_v1')).rows[0].n,1);
    const expected=(await db.query('SELECT expected_replacements,expected_file_hash FROM private.leoflow_capacity_expected_batches_v1')).rows[0];assert.equal(expected.expected_replacements,pcpOnly?0:expectation.expected_missing);if(pcpOnly)assert.equal(expected.expected_file_hash,null);
    await db.query('INSERT INTO public.production_lots VALUES($1,$2,NULL)',[lot,batch]);await db.query('INSERT INTO public.production_pieces SELECT gen_random_uuid(),$1 FROM generate_series(1,$2)',[batch,volume]);
    await db.query("SELECT set_config('fixture.uid',$1,false)",[foreignActor]);await assert.rejects(db.query("UPDATE public.promob_import_batches SET status='processed',total_parts=$2 WHERE id=$1",[batch,volume]),e=>e.code==='42501');
    assert.equal((await db.query('SELECT count(*) n FROM public.production_routes')).rows[0].n,0);
    await db.query("SELECT set_config('fixture.uid',$1,false)",[producer]);
    await assert.rejects(db.query("UPDATE public.promob_import_batches SET status='processed',total_parts=$2 WHERE id=$1",[batch,volume]),e=>e.code==='42501');
    await db.query("SELECT set_config('fixture.worker','true',false)");await db.query("UPDATE private.file_jobs_v1 SET state='processing',accepted_at=now(),lease_until=now()+interval '1 minute' WHERE id=$1",[job]);
    await db.query("UPDATE private.file_jobs_v1 SET original_bytes='bad'::bytea WHERE id=$1",[job]);await assert.rejects(db.query("UPDATE public.promob_import_batches SET status='processed',total_parts=$2 WHERE id=$1",[batch,volume]),e=>e.code==='42501');
    await db.query('UPDATE private.file_jobs_v1 SET original_bytes=$2 WHERE id=$1',[job,original]);
    await db.query("UPDATE public.promob_import_batches SET status='processed',total_parts=$2 WHERE id=$1",[batch,volume]);
    assert.equal((await db.query('SELECT count(*) n FROM public.production_routes')).rows[0].n,4);assert.equal((await db.query('SELECT current_cell FROM public.production_lots')).rows[0].current_cell,'unit-cut');
    const unrelated=randomUUID();await db.query("INSERT INTO public.promob_import_batches VALUES($1,$2,'pending','existing-unrelated/file.tsv',1,0)",[unrelated,foreignActor]);await db.query("UPDATE public.promob_import_batches SET status='processed' WHERE id=$1",[unrelated]);assert.equal((await db.query('SELECT count(*) n FROM public.production_routes')).rows[0].n,4);
    await assert.rejects(db.exec(capacityPairingCleanupSql({sourceSha:source})),/CAPACITY_ACTIVE_JOBS_PRESERVED/);await db.exec('ROLLBACK');
    await db.query("UPDATE private.file_jobs_v1 SET state='completed' WHERE id=$1",[job]);
    const definition=(await db.query("SELECT pg_get_functiondef('private.leoflow_capacity_publish_registered_batch_v1()'::regprocedure) definition")).rows[0].definition;
    await db.exec("CREATE OR REPLACE FUNCTION private.leoflow_capacity_publish_registered_batch_v1() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW;END$$;");
    await assert.rejects(db.exec(capacityPairingCleanupSql({sourceSha:source})),/CAPACITY_INSTRUMENTATION_CLEANUP_DRIFT/);await db.exec('ROLLBACK');await db.exec(definition);
    await db.exec(capacityPairingCleanupSql({sourceSha:source}));assert.equal((await db.query('SELECT count(*) n FROM public.production_pieces')).rows[0].n,volume);assert.equal((await db.query('SELECT count(*) n FROM public.production_routes')).rows[0].n,4);
    assert.equal((await db.query("SELECT to_regprocedure('private.leoflow_capacity_publish_registered_batch_v1()') f")).rows[0].f,null);
  }finally{await db.close();await rm(folder,{recursive:true,force:true});}
});

test('canary preparer archives and verifies the owned original before canonical create; measured PCP skips that upload and verifies both images/B1',async()=>{
  const folder=await mkdtemp('/private/tmp/leoflow-pairing-conformance-'),dir=join(folder,'accounts'),out=join(folder,'run');await mkdir(dir);
  const sectors=[{id:randomUUID(),letter:'A'},{id:randomUUID(),letter:'B'}],aliases=[...Array.from({length:200},(_,i)=>`reader-${String(i+1).padStart(3,'0')}`),...Array.from({length:4},(_,i)=>`pcp-${i+1}`),...Array.from({length:4},(_,i)=>`csv-${i+1}`),'canonical-observer'];
  const actors=aliases.map((alias,index)=>({alias,id:randomUUID(),kind:alias.startsWith('reader')?'reader':alias.startsWith('pcp')?'pcp':alias.startsWith('csv')?'csv':'observer',sectorId:sectors[index%2].id}));
  for(let i=1;i<=4;i++)actors.find(a=>a.alias===`csv-${i}`).sectorId=actors.find(a=>a.alias===`pcp-${i}`).sectorId;
  actors.find(a=>a.alias==='reader-001').sectorId=sectors[0].id;
  const credentials=Object.fromEntries(actors.map(a=>[a.alias,{email:a.alias,password:'private-test-only'}])),project='smnsihksrhzbkhcbdjfu',key='sb_publishable_conformance',source='c'.repeat(40),batch=randomUUID(),job=randomUUID(),requests=[],objects=new Map(),images=new Map();
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
  const fetcher=async(url,options)=>{
    const parsed=new URL(url),path=parsed.pathname;requests.push(path);
    if(path==='/auth/v1/token'){const a=actors.find(a=>a.alias===JSON.parse(options.body).email),claims={sub:a.id,session_id:randomUUID(),role:'authenticated'};return json({user:{id:a.id},access_token:`x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`,refresh_token:'private-refresh',expires_in:3600});}
    if(path==='/auth/v1/user')return json({id:JSON.parse(Buffer.from(options.headers.Authorization.split('.')[1],'base64url')).sub});
    if(path.endsWith('register_leoflow_load_run_v1'))return json({registered:true});
    if(path.endsWith('create_pcp_import_batch')){
      const body=JSON.parse(options.body),subject=JSON.parse(Buffer.from(options.headers.Authorization.split('.')[1],'base64url')).sub;
      const archive=objects.get('/storage/v1/object/productive-backups/'+body.p_file.raw_xml_storage_path);
      // Match the real canonical prerequisite; the old permissive mock hid it.
      if(!archive||archive.owner!==subject)return json({code:'22023',message:'Owned original required'},400);
      assert.equal(archive.verified,true);return json({id:batch});
    }
    if(path.endsWith('begin_pcp_file_job_v1'))return json({job_id:job,state:'receiving',durable:false});
    if(path.endsWith('register_leoflow_load_batch_v1')){const body=JSON.parse(options.body);assert.equal(body.p_batch_id,batch);assert.equal(body.p_expectation.images.length,2);assert.ok(body.p_expectation.images.some(i=>i.bytes>=524288));return json({registered:true});}
    if(path.startsWith('/storage/v1/object/')){
      if(options.method==='GET'){const value=objects.get(path.replace('/authenticated/','/'));value.verified=true;return new Response(value.bytes);}
      if(objects.has(path))return json({code:'Duplicate'},409);
      objects.set(path,{bytes:options.body,owner:JSON.parse(Buffer.from(options.headers.Authorization.split('.')[1],'base64url')).sub,verified:false});return json({Key:'retained-original'});
    }
    if(path.endsWith('stage_pcp_file_job_part_v1')){assert.equal(JSON.parse(options.body).p_job_id,job);return json({job_id:job});}
    if(path.endsWith('accept_pcp_file_job_v1'))return json({job_id:job,durable:true});
    if(path.endsWith('get_file_job_v1'))return json({job_id:job,kind:'pcp',batch_id:batch,state:'completed',processed:1000,total:1000,updated_at:new Date().toISOString(),completed_at:new Date().toISOString()});
    if(path==='/rest/v1/pcp_piece_images'){
      if(options.method==='POST'){const image=JSON.parse(options.body);images.set(image.file_key,{...image,id:randomUUID(),diagram_analysis:{status:'pending'}});return json({},201);}
      const file=parsed.searchParams.get('file_key').slice(3);return json([images.get(file)]);
    }
    if(path.endsWith('set_pcp_image_edges')){const b=JSON.parse(options.body),image=[...images.values()].find(i=>i.id===b.p_image_id);image.diagram_analysis={status:b.p_status,sides:b.p_sides,horizontal_axis:b.p_horizontal_axis};return json(image.diagram_analysis);}
    throw Error('Unexpected conformance endpoint '+path);
  };
  const previous=process.env.LEOFLOW_CAPACITY_PREPARE_TARGET;process.env.LEOFLOW_CAPACITY_PREPARE_TARGET=project;
  try{
    await writeFile(join(dir,'app-manifest-209.json'),JSON.stringify({project_ref:project,run_tag:'capacity-parent',actors,sectors}),{mode:0o600});await writeFile(join(dir,'accounts-209.private.json'),JSON.stringify(credentials),{mode:0o600});await writeFile(join(dir,'key.json'),JSON.stringify({project_ref:project,publishable_key:key}),{mode:0o600});
    const unavailable=planCapacityRun({parentFixture:'capacity-parent',runLabel:'mock',durationMs:1000,producerPeriodMs:1000,pairs:1});
    await assert.rejects(prepareCapacityRun({directory:dir,outputDirectory:out,publicKeyFile:join(dir,'key.json'),sourceSha:source,batchA:randomUUID(),batchB:randomUUID(),plan:unavailable,fetcher}),/full arrival-time preparation is not implemented/);assert.equal(requests.length,0);
    const plan=planCapacityRun({parentFixture:'capacity-parent',runLabel:'mock',durationMs:1000,producerPeriodMs:1000,pairs:1,prearchiveOriginalCanary:true});
    const result=await prepareCapacityRun({directory:dir,outputDirectory:out,publicKeyFile:join(dir,'key.json'),sourceSha:source,batchA:randomUUID(),batchB:randomUUID(),plan,fetcher});
    assert.equal(result.receiving_unaccepted,1);assert.equal(result.accepted_jobs,0);assert.equal(result.industrial_effects,0);
    assert.equal(requests.some(p=>p.endsWith('stage_pcp_file_job_part_v1')||p.endsWith('accept_pcp_file_job_v1')||p.endsWith('queue_external_packaging_preview_v1')),false);
    assert.equal(result.original_archive_measured,false);assert.ok(result.archive_setup_bytes>0);assert.ok(result.archive_setup_duration_ms>0);
    assert.ok(result.profile_limitations.some(value=>value.includes('does not measure')));
    const archiveUploadsBefore=requests.filter(p=>p.startsWith('/storage/v1/object/productive-backups/')).length;assert.equal(archiveUploadsBefore,1);
    const state=JSON.parse(await readFile(join(out,'preparation.private.json'),'utf8')),context=JSON.parse(await readFile(state.entries[0].contextFile,'utf8')),a=actors.find(a=>a.alias==='pcp-1');
    const session=await createSession({origin:`https://${project}.supabase.co`,key,sectorId:a.sectorId,credential:credentials[a.alias],fetcher});
    const manifest=JSON.parse(await readFile(join(out,'fixture.json'),'utf8'));assert.equal(manifest.originalArchiveMeasured,false);assert.equal(context.originalArchive.verified,true);
    const measured=await executePlan(manifest.producers.pcp.plan,{origin:`https://${project}.supabase.co`,key,session,context:{fixtureId:plan.fixtureId,resource:context},fetcher,timeoutMs:10000});
    assert.equal(measured.success,true,measured.code);assert.equal(images.size,2);assert.equal(measured.checkpoints.length,1);assert.equal(measured.checkpoints[0].processed,1000);
    assert.equal([...images.values()].every(i=>i.diagram_analysis.status==='detected'&&i.diagram_analysis.sides[0]==='top'),true);
    assert.equal(requests.filter(p=>p.endsWith('create_pcp_import_batch')).length,1);assert.equal(requests.filter(p=>p.endsWith('begin_pcp_file_job_v1')).length,1);
    assert.equal(requests.filter(p=>p.startsWith('/storage/v1/object/productive-backups/')).length,archiveUploadsBefore);
    assert.ok(measured.operations.some(o=>o.name==='stage-pcp-original-part'));assert.ok(measured.operations.some(o=>o.name==='stage-pcp-rows-part'));
  }finally{if(previous===undefined)delete process.env.LEOFLOW_CAPACITY_PREPARE_TARGET;else process.env.LEOFLOW_CAPACITY_PREPARE_TARGET=previous;await rm(folder,{recursive:true,force:true});}
});
