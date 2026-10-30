import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,writeFile,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { prepareAppFixture } from './leoflow-capacity-app-fixture.mjs';
import { CAPACITY_PROJECT_REF } from './leoflow-capacity-auth-fixture.mjs';

test('canonical observer detects wrong pieces, route/ownership corruption and fabricated production independently of job counters',async()=>{
  const folder=await mkdtemp('/private/tmp/leoflow-observer-unit-'),db=new PGlite();
  const aliases=[...Array.from({length:100},(_,i)=>`reader-${String(i+1).padStart(3,'0')}`),...Array.from({length:4},(_,i)=>`pcp-${i+1}`),...Array.from({length:4},(_,i)=>`csv-${i+1}`),'canonical-observer'];
  const users=aliases.map(alias=>({id:randomUUID(),alias,email:`unit.${alias}@acprod.test`})),nonce=randomUUID(),runTag='unit-canonical-fixture',sourceSha='a'.repeat(40);
  try{
    await writeFile(join(folder,'auth-manifest.json'),JSON.stringify({project_ref:CAPACITY_PROJECT_REF,count:109,run_tag:runTag,guard_nonce:nonce,users}),{mode:0o600});
    await prepareAppFixture({directory:folder,schemaSha:sourceSha});
    const manifest=JSON.parse(await readFile(join(folder,'app-manifest.json'),'utf8'));
    await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.uid',true),'')::uuid$$;
      CREATE TABLE public.profiles(id uuid PRIMARY KEY,active boolean);
      CREATE TABLE private.leoflow_capacity_fixture_registry_v1(run_tag text,project_ref text,guard_nonce uuid);
      CREATE TABLE private.leoflow_capacity_app_scopes_v1(run_tag text PRIMARY KEY,project_ref text,source_sha text,observer_id uuid,payload jsonb);
      CREATE TABLE private.leoflow_capacity_expected_batches_v1(run_tag text,batch_id uuid,sector_id uuid,scenario text,volume integer,expected_missing integer,expected_replacements integer,expected_missing_uids jsonb,group_uids jsonb,expected_file_hash text);
      CREATE TABLE public.promob_import_batches(id uuid,imported_by uuid,total_parts integer,status text,raw_xml_storage_path text);
      CREATE TABLE public.production_pieces(id uuid,piece_uid text,pcp_import_batch_id uuid,is_replacement boolean,original_piece_id uuid,completed_steps text[],route_steps text[]);
      CREATE TABLE public.production_lots(id uuid,pcp_import_batch_id uuid,production_order_id uuid);
      CREATE TABLE public.pcp_piece_images(id uuid,batch_id uuid,file_key text,sha256 text,byte_size bigint,diagram_analysis jsonb,storage_path text,uploaded_by uuid);
      CREATE TABLE public.replacement_orders(id uuid,original_piece_id uuid,status text DEFAULT 'requested');
      CREATE TABLE public.production_entries(id uuid,lot_id uuid,production_order_id uuid);
      CREATE TABLE public.production_stage_readings(id uuid,lot_id uuid,piece_id uuid);
      CREATE TABLE private.external_packaging_evidence(piece_id uuid,step_code text);
      CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid);
      CREATE TABLE private.external_packaging_imports(id uuid,file_bytes bytea,batch_id uuid,source_kind text,state text,is_active boolean);
      CREATE TABLE private.file_jobs_v1(id uuid,created_by uuid,kind text,resource_id uuid,batch_id uuid,state text,accepted_at timestamptz,original_bytes bytea,file_hash text,processed integer,total integer);`);
    await db.query('INSERT INTO private.leoflow_capacity_fixture_registry_v1 VALUES($1,$2,$3)',[runTag,CAPACITY_PROJECT_REF,nonce]);
    await db.query('INSERT INTO private.leoflow_capacity_app_scopes_v1 VALUES($1,$2,$3,$4,$5::jsonb)',[runTag,CAPACITY_PROJECT_REF,sourceSha,manifest.observer_id,JSON.stringify(manifest)]);
    await db.query('INSERT INTO public.profiles VALUES($1,true)',[manifest.observer_id]);
    await db.exec(await readFile(join(folder,'install-observer-after-jobs.sql'),'utf8'));
    await db.query("SELECT set_config('fixture.uid',$1,false)",[manifest.observer_id]);
    const batch=randomUUID(),importId=randomUUID(),producer=users.find(user=>user.alias==='pcp-1').id,sector=manifest.sectors[0].id;
    await db.query("INSERT INTO public.promob_import_batches VALUES($1,$2,10,'completed',$3)",[batch,producer,runTag+'/nominal/composition.tsv']);
    const pieces=Array.from({length:10},(_,index)=>({id:randomUUID(),uid:`0000000000000000000000000${String(index+1).padStart(2,'0')}`}));
    for(let index=0;index<10;index+=1){
      await db.query("INSERT INTO public.production_pieces VALUES($1,$2,$3,false,NULL,$4::text[],ARRAY['cut','edge','separation','packaging'])",[pieces[index].id,pieces[index].uid,batch,index<3?[]:['cut','edge','separation','packaging']]);
      await db.query("INSERT INTO private.ws_ownership VALUES('production_pieces',$1,$2)",[pieces[index].id,sector]);
      if(index<3)await db.query('INSERT INTO public.replacement_orders(id,original_piece_id) VALUES($1,$2)',[randomUUID(),pieces[index].id]);
    }
    await db.query("INSERT INTO private.ws_ownership VALUES('promob_import_batches',$1,$2)",[batch,sector]);
    await db.query("INSERT INTO private.leoflow_capacity_expected_batches_v1 VALUES($1,$2,$3,'few_missing',10,3,3,$4::jsonb,'[]',NULL)",[runTag,batch,sector,JSON.stringify(pieces.slice(0,3).map(piece=>piece.uid))]);
    await db.query("INSERT INTO private.external_packaging_imports VALUES($1,'original'::bytea,$2,'official_csv','completed',true)",[importId,batch]);
    // Deliberately dishonest progress: the independent observer reads actual
    // pieces and the retained import bytes, not these job totals/counters.
    await db.query("INSERT INTO private.file_jobs_v1 VALUES($1,$2,'external',$3,$4,'completed',now(),NULL,encode(sha256('original'::bytea),'hex'),999,999)",[randomUUID(),producer,importId,batch]);
    const observe=async()=> (await db.query('SELECT public.get_leoflow_load_integrity_v1($1) data',[runTag])).rows[0].data;
    let result=await observe();assert.equal(result.original_pieces,10);assert.equal(result.unexpected_missing,0);assert.equal(result.unexpected_missing_identity,0);assert.equal(result.unexpected_replacements,0);assert.equal(result.original_hash_mismatches,0);assert.equal(result.cross_sector_ownership_mismatches,0);assert.equal(result.pcp_count_mismatches,0);
    const imageExpectations=['FIXTURE-IMAGE.PNG','FIXTURE-IMAGE-HEAVY.PNG'].map((fileKey,index)=>({fileKey,sha256:String(index+1).repeat(64),bytes:index?773603:4050,storage_path:`${batch}/nominal-one/${fileKey}`,analysis:{status:'detected',sides:['top'],horizontal_axis:0}}));
    await db.query('INSERT INTO private.leoflow_capacity_file_expectations_v1(run_tag,batch_id,sector_id,producer_id,source_sha,expectation) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[runTag,batch,sector,producer,sourceSha,JSON.stringify({original_uids:pieces.map(p=>p.uid),images:imageExpectations})]);
    for(const image of imageExpectations)await db.query('INSERT INTO public.pcp_piece_images VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8)',[randomUUID(),batch,image.fileKey,image.sha256,image.bytes,JSON.stringify(image.analysis),image.storage_path,producer]);
    result=await observe();assert.equal(result.original_identity_mismatches,0);assert.equal(result.image_association_mismatches,0);assert.equal(result.image_b1_mismatches,0);
    await db.query("UPDATE public.production_pieces SET piece_uid='wrong-source-unit' WHERE id=$1",[pieces[9].id]);assert.equal((await observe()).original_identity_mismatches,2);await db.query('UPDATE public.production_pieces SET piece_uid=$2 WHERE id=$1',[pieces[9].id,pieces[9].uid]);
    await db.query("UPDATE public.pcp_piece_images SET storage_path='wrong/path' WHERE file_key='FIXTURE-IMAGE.PNG'");assert.equal((await observe()).image_association_mismatches,1);await db.query("UPDATE public.pcp_piece_images SET storage_path=$1 WHERE file_key='FIXTURE-IMAGE.PNG'",[imageExpectations[0].storage_path]);
    await db.query("UPDATE public.pcp_piece_images SET diagram_analysis='{}'::jsonb WHERE file_key='FIXTURE-IMAGE.PNG'");assert.equal((await observe()).image_b1_mismatches,1);await db.query("UPDATE public.pcp_piece_images SET diagram_analysis=$1::jsonb WHERE file_key='FIXTURE-IMAGE.PNG'",[JSON.stringify(imageExpectations[0].analysis)]);
    await db.query("UPDATE private.leoflow_capacity_expected_batches_v1 SET expected_file_hash=encode(sha256('original'::bytea),'hex') WHERE batch_id=$1",[batch]);
    assert.equal((await observe()).official_source_hash_mismatches,0);
    await db.query("UPDATE private.external_packaging_imports SET is_active=false WHERE id=$1",[importId]);assert.equal((await observe()).official_source_hash_mismatches,1);
    await db.query("UPDATE private.external_packaging_imports SET is_active=true WHERE id=$1",[importId]);
    await db.query("INSERT INTO public.replacement_orders VALUES($1,$2,'completed')",[randomUUID(),pieces[0].id]);result=await observe();assert.equal(result.unexpected_replacements,0);assert.equal(result.duplicate_effects,0);assert.equal(result.replacement_requests_total,4);assert.equal(result.replacement_requests_closed,1);
    await db.query("UPDATE private.leoflow_capacity_expected_batches_v1 SET scenario='equivalent_quantity',group_uids=$2::jsonb WHERE batch_id=$1",[batch,JSON.stringify(pieces.slice(0,5).map(piece=>piece.uid))]);assert.equal((await observe()).equivalent_group_mismatches,0);
    await db.query("UPDATE public.production_pieces SET completed_steps=CASE WHEN id=$1 THEN ARRAY['cut','edge','separation','packaging'] ELSE '{}'::text[] END WHERE id IN($1,$2)",[pieces[0].id,pieces[7].id]);assert.ok((await observe()).equivalent_group_mismatches>0);
    await db.query("UPDATE public.production_pieces SET completed_steps=CASE WHEN id=$1 THEN '{}'::text[] ELSE ARRAY['cut','edge','separation','packaging'] END WHERE id IN($1,$2)",[pieces[0].id,pieces[7].id]);
    await db.query("UPDATE private.leoflow_capacity_expected_batches_v1 SET scenario='few_missing',group_uids='[]'::jsonb WHERE batch_id=$1",[batch]);
    const faultBatch=randomUUID();await db.query("INSERT INTO public.promob_import_batches VALUES($1,$2,6,'processed',$3)",[faultBatch,producer,runTag+'/fault-revocation/one/composition.tsv']);
    await db.query("INSERT INTO private.file_jobs_v1 VALUES($1,$2,'external',$3,$4,'stopped',now(),NULL,'bad-hash',0,6)",[randomUUID(),producer,randomUUID(),faultBatch]);result=await observe();assert.equal(result.excluded_fault_jobs,1);assert.equal(result.unfinished_jobs,0);assert.equal(result.original_hash_mismatches,0);assert.equal(result.pcp_count_mismatches,0);
    await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['packaging'] WHERE id=$1",[pieces[3].id]);result=await observe();assert.equal(result.route_prefix_mismatches,1);
    await db.query("DELETE FROM private.ws_ownership WHERE resource_id=$1",[pieces[4].id]);result=await observe();assert.equal(result.cross_sector_ownership_mismatches,1);
    await db.query("UPDATE private.external_packaging_imports SET file_bytes='corrupt'::bytea WHERE id=$1",[importId]);result=await observe();assert.equal(result.original_hash_mismatches,1);
    await db.query('INSERT INTO public.production_lots VALUES($1,$2,$3)',[randomUUID(),batch,producer]);
    await db.query('INSERT INTO public.production_entries VALUES($1,NULL,$2)',[randomUUID(),producer]);result=await observe();assert.equal(result.production_entries,1);
    await db.query("SELECT set_config('fixture.uid',$1,false)",[producer]);await assert.rejects(observe(),error=>error.code==='42501');
  }finally{await db.close();await rm(folder,{recursive:true,force:true});}
});
