import { randomUUID,createHash } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { CAPACITY_PROJECT_REF,assertCapacityFixtureTarget } from './leoflow-capacity-auth-fixture.mjs';
import { createSession,assertDistinctSessions } from './leoflow-load-core.mjs';
import {capacityPairingSql,capacityPairingCleanupSql} from './leoflow-capacity-pairing-sql.mjs';

const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const save=(file,value)=>writeFile(file,value,{mode:0o600,flag:'wx'});

/** Creates reviewable staging-only SQL. No network or database write happens
 * here. Existing users, sectors, production facts and old fixtures are kept. */
export async function prepareAppFixture({directory,schemaSha,observerOnly=false}){
  if(!/^[a-f0-9]{40}$/.test(schemaSha||''))throw new Error('The exact installed source/schema commit is required.');
  const out=resolve(directory);if(!out.startsWith('/private/tmp/'))throw new Error('Fixture artifacts must remain in /private/tmp.');
  const auth=JSON.parse(await readFile(join(out,'auth-manifest.json'),'utf8'));assertCapacityFixtureTarget(auth.project_ref);
  if(auth.users.length!==109||auth.count!==109)throw new Error('This operational fixture requires 100 readers, 4 PCP, 4 CSV and an observer.');
  const observer=auth.users.find(user=>user.alias==='canonical-observer');if(!observer)throw new Error('The independent observer is missing.');
  const previous=observerOnly?JSON.parse(await readFile(join(out,'app-manifest.json'),'utf8')):null;
  const sectors=previous?.sectors||['A','B'].map(letter=>({id:randomUUID(),letter,name:`${auth.run_tag}-${letter}`,cells:['cut','edge','separation','packaging'].map((stage,index)=>({id:randomUUID(),name:`${auth.run_tag}-${letter}-${stage}`,stage,step:index+1}))}));
  const actors=previous?.actors||auth.users.map(user=>{
    const reader=/^reader-(\d+)$/.exec(user.alias),pcp=/^pcp-(\d+)$/.exec(user.alias),csv=/^csv-(\d+)$/.exec(user.alias);
    const kind=reader?'reader':pcp?'pcp':csv?'csv':'observer';
    const sectorIndex=reader?(Number(reader[1])<=50?0:1):pcp?(Number(pcp[1])<=2?0:1):csv?(Number(csv[1])<=2?0:1):0;
    return {id:user.id,alias:user.alias,kind,sectorId:sectors[sectorIndex].id,sectorIds:kind==='observer'?sectors.map(sector=>sector.id):[sectors[sectorIndex].id]};
  });
  const manifest={format:'leoflow-capacity-app-fixture-v1',project_ref:CAPACITY_PROJECT_REF,run_tag:auth.run_tag,guard_nonce:auth.guard_nonce,schema_sha:schemaSha,observer_id:observer.id,sectors,actors};
  const guard=`DO $guard$ BEGIN IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${q(auth.run_tag)} AND project_ref=${q(CAPACITY_PROJECT_REF)} AND guard_nonce=${q(auth.guard_nonce)}::uuid) THEN RAISE EXCEPTION 'CAPACITY_FIXTURE_GUARD_MISMATCH';END IF;END $guard$;`;
  const sql=`BEGIN;
${guard}
CREATE TABLE IF NOT EXISTS private.leoflow_capacity_app_scopes_v1(run_tag text PRIMARY KEY,project_ref text NOT NULL,source_sha text NOT NULL,observer_id uuid NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS private.leoflow_capacity_expected_batches_v1(run_tag text NOT NULL,batch_id uuid NOT NULL,sector_id uuid NOT NULL,scenario text NOT NULL,volume integer NOT NULL,expected_missing integer NOT NULL,expected_replacements integer NOT NULL,expected_missing_uids jsonb NOT NULL DEFAULT '[]',group_uids jsonb NOT NULL DEFAULT '[]',expected_file_hash text,PRIMARY KEY(run_tag,batch_id));
ALTER TABLE private.leoflow_capacity_app_scopes_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.leoflow_capacity_expected_batches_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.leoflow_capacity_app_scopes_v1,private.leoflow_capacity_expected_batches_v1 FROM PUBLIC,anon,authenticated;
INSERT INTO private.leoflow_capacity_app_scopes_v1(run_tag,project_ref,source_sha,observer_id,payload) VALUES(${q(auth.run_tag)},${q(CAPACITY_PROJECT_REF)},${q(schemaSha)},${q(observer.id)}::uuid,${q(JSON.stringify(manifest))}::jsonb) ON CONFLICT(run_tag) DO NOTHING;
DO $guard$ BEGIN IF (SELECT payload FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=${q(auth.run_tag)}) IS DISTINCT FROM ${q(JSON.stringify(manifest))}::jsonb THEN RAISE EXCEPTION 'CAPACITY_SCOPE_ALREADY_EXISTS_PRESERVED';END IF;END $guard$;
INSERT INTO public.sectors(id,name,description,active,created_by) SELECT (s->>'id')::uuid,s->>'name','Isolated synthetic capacity fixture',true,${q(observer.id)}::uuid FROM jsonb_array_elements(${q(JSON.stringify(sectors))}::jsonb) s ON CONFLICT(id) DO NOTHING;
INSERT INTO public.cells(id,name,description,active) SELECT (c->>'id')::uuid,c->>'name','Synthetic route cell; no operator production',true FROM jsonb_array_elements(${q(JSON.stringify(sectors))}::jsonb) s CROSS JOIN LATERAL jsonb_array_elements(s->'cells') c ON CONFLICT(id) DO NOTHING;
INSERT INTO public.sector_cells(sector_id,cell_id) SELECT (s->>'id')::uuid,(c->>'id')::uuid FROM jsonb_array_elements(${q(JSON.stringify(sectors))}::jsonb) s CROSS JOIN LATERAL jsonb_array_elements(s->'cells') c ON CONFLICT DO NOTHING;
INSERT INTO public.sector_profiles(sector_id,profile_id) SELECT target::uuid,(a->>'id')::uuid FROM jsonb_array_elements(${q(JSON.stringify(actors))}::jsonb) a CROSS JOIN LATERAL jsonb_array_elements_text(a->'sectorIds') target ON CONFLICT DO NOTHING;
UPDATE public.profiles p SET permissions=jsonb_build_object('view_order_consultation',true)||CASE WHEN a->>'kind'='pcp' THEN '{"manage_pcp":true,"view_pcp":true}'::jsonb WHEN a->>'kind'='csv' THEN '{"manage_external_packaging":true}'::jsonb ELSE '{}'::jsonb END,
managed_cells=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id IN(SELECT value::uuid FROM jsonb_array_elements_text(a->'sectorIds'))),
access_scope=jsonb_build_object('cells',ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id IN(SELECT value::uuid FROM jsonb_array_elements_text(a->'sectorIds')))),permission_version=permission_version+1
FROM jsonb_array_elements(${q(JSON.stringify(actors))}::jsonb) a WHERE p.id=(a->>'id')::uuid AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p.id AND u.raw_app_meta_data->>'leoflow_capacity_fixture'=${q(auth.run_tag)});
COMMIT;
SELECT ${q(CAPACITY_PROJECT_REF)} AS project_ref,(SELECT count(*) FROM public.sectors WHERE id IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(${q(JSON.stringify(sectors))}::jsonb))) AS synthetic_sectors,(SELECT count(*) FROM public.sector_profiles WHERE profile_id IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(${q(JSON.stringify(actors))}::jsonb))) AS scoped_grants;
`;
  const observerSql=`BEGIN;
${guard}
DO $guard$ BEGIN IF to_regclass('private.file_jobs_v1') IS NULL OR to_regclass('private.external_packaging_imports') IS NULL THEN RAISE EXCEPTION 'CAPACITY_REAL_JOB_CONTRACT_NOT_INSTALLED';END IF;END $guard$;
UPDATE private.leoflow_capacity_app_scopes_v1 SET source_sha=${q(schemaSha)},payload=jsonb_set(payload,'{schema_sha}',to_jsonb(${q(schemaSha)}::text)) WHERE run_tag=${q(auth.run_tag)} AND project_ref=${q(CAPACITY_PROJECT_REF)};
CREATE OR REPLACE FUNCTION public.get_leoflow_load_environment_v1(p_fixture_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE scope private.leoflow_capacity_app_scopes_v1;
BEGIN
 SELECT * INTO scope FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=p_fixture_id AND project_ref=${q(CAPACITY_PROJECT_REF)};
 IF NOT FOUND OR auth.uid() IS DISTINCT FROM scope.observer_id OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN RAISE EXCEPTION 'CAPACITY_OBSERVER_REQUIRED' USING errcode='42501';END IF;
 IF scope.source_sha IS DISTINCT FROM(SELECT source_sha FROM private.leoflow_capacity_instrumentation_journal_v1 ORDER BY installed_at DESC LIMIT 1) THEN RAISE EXCEPTION 'CAPACITY_INSTALLED_SOURCE_CHANGED' USING errcode='40001';END IF;
 RETURN jsonb_build_object('environment','staging','project_ref',scope.project_ref,'fixture_id',scope.run_tag,'schema_sha',scope.source_sha,'nominal_original_prefix',scope.run_tag||'/','excluded_fault_prefix',scope.run_tag||'/fault-');
END $fn$;
CREATE OR REPLACE FUNCTION public.get_leoflow_load_queue_v1(p_fixture_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb;
BEGIN
 PERFORM public.get_leoflow_load_environment_v1(p_fixture_id);
 WITH actors AS MATERIALIZED(SELECT (a->>'id')::uuid id FROM private.leoflow_capacity_app_scopes_v1 s CROSS JOIN LATERAL jsonb_array_elements(s.payload->'actors') a WHERE s.run_tag=p_fixture_id), jobs AS(SELECT j.* FROM private.file_jobs_v1 j JOIN actors a ON a.id=j.created_by JOIN public.promob_import_batches b ON b.id=j.batch_id WHERE starts_with(coalesce(b.raw_xml_storage_path,''),p_fixture_id||'/') AND NOT starts_with(coalesce(b.raw_xml_storage_path,''),p_fixture_id||'/fault-'))
 SELECT jsonb_build_object('server_now',clock_timestamp(),'receiving_unaccepted',count(*) FILTER(WHERE state='receiving' AND accepted_at IS NULL),'queued',count(*) FILTER(WHERE accepted_at IS NOT NULL AND state IN('queued','validating','waiting_pcp','recoverable')),'processing',count(*) FILTER(WHERE accepted_at IS NOT NULL AND state='processing'),'oldest_age_ms',coalesce(max(greatest(0,extract(epoch FROM(clock_timestamp()-accepted_at))*1000)) FILTER(WHERE accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable')),0),'excluded_fault_jobs',(SELECT count(*) FROM private.file_jobs_v1 j JOIN actors a ON a.id=j.created_by JOIN public.promob_import_batches b ON b.id=j.batch_id WHERE starts_with(coalesce(b.raw_xml_storage_path,''),p_fixture_id||'/fault-'))) INTO result FROM jobs;
 RETURN result;
END $fn$;
CREATE OR REPLACE FUNCTION public.get_leoflow_load_integrity_v1(p_fixture_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb;
BEGIN
 PERFORM public.get_leoflow_load_environment_v1(p_fixture_id);
 WITH actors AS MATERIALIZED(SELECT (a->>'id')::uuid id FROM private.leoflow_capacity_app_scopes_v1 s CROSS JOIN LATERAL jsonb_array_elements(s.payload->'actors') a WHERE s.run_tag=p_fixture_id),
 batches AS MATERIALIZED(SELECT b.* FROM public.promob_import_batches b JOIN actors a ON a.id=b.imported_by WHERE starts_with(coalesce(b.raw_xml_storage_path,''),p_fixture_id||'/') AND NOT starts_with(coalesce(b.raw_xml_storage_path,''),p_fixture_id||'/fault-')),
 pieces AS MATERIALIZED(SELECT p.* FROM public.production_pieces p JOIN batches b ON b.id=p.pcp_import_batch_id),
 lots AS MATERIALIZED(SELECT l.* FROM public.production_lots l JOIN batches b ON b.id=l.pcp_import_batch_id),
 actual AS(SELECT b.id,b.total_parts,count(p.id) FILTER(WHERE NOT coalesce(p.is_replacement,false) AND p.original_piece_id IS NULL) original_count,count(p.id) FILTER(WHERE NOT coalesce(p.is_replacement,false) AND p.original_piece_id IS NULL AND NOT('packaging'=ANY(coalesce(p.completed_steps,'{}')))) missing_count FROM batches b LEFT JOIN pieces p ON p.pcp_import_batch_id=b.id GROUP BY b.id,b.total_parts),
 expected AS(SELECT e.*,a.original_count,a.missing_count FROM private.leoflow_capacity_expected_batches_v1 e JOIN actual a ON a.id=e.batch_id WHERE e.run_tag=p_fixture_id)
 SELECT jsonb_build_object(
 'original_pieces',(SELECT count(*) FROM pieces WHERE NOT coalesce(is_replacement,false) AND original_piece_id IS NULL),
 'replacement_pieces',(SELECT count(*) FROM pieces WHERE coalesce(is_replacement,false) OR original_piece_id IS NOT NULL),
 'production_entries',(SELECT count(*) FROM public.production_entries p WHERE p.lot_id IN(SELECT id FROM lots) OR p.production_order_id IN(SELECT production_order_id FROM lots)),
 'operator_stage_readings',(SELECT count(*) FROM public.production_stage_readings p WHERE p.lot_id IN(SELECT id FROM lots) OR p.piece_id IN(SELECT id FROM pieces)),
 'duplicate_effects',(SELECT coalesce(sum(count-1),0) FROM(SELECT count(*) count FROM pieces GROUP BY piece_uid HAVING count(*)>1 UNION ALL SELECT count(*) count FROM public.replacement_orders r JOIN pieces p ON p.id=r.original_piece_id WHERE r.status NOT IN('completed','cancelled','Finalizada','Cancelada') GROUP BY r.original_piece_id HAVING count(*)>1) duplicate),
 'unexpected_missing',(SELECT coalesce(sum(abs(missing_count-expected_missing)+abs(original_count-volume)),0) FROM expected),
 'unexpected_missing_identity',(SELECT count(*) FROM pieces p JOIN expected e ON e.batch_id=p.pcp_import_batch_id WHERE e.scenario IN('few_missing','all_missing','zero_missing') AND NOT coalesce(p.is_replacement,false) AND (NOT('packaging'=ANY(coalesce(p.completed_steps,'{}')))) IS DISTINCT FROM (e.expected_missing_uids ? p.piece_uid)),
 'unexpected_replacements',(SELECT coalesce(sum(abs((SELECT count(*) FROM public.replacement_orders r JOIN pieces p ON p.id=r.original_piece_id WHERE p.pcp_import_batch_id=e.batch_id AND r.status NOT IN('completed','cancelled','Finalizada','Cancelada'))-e.expected_replacements)),0) FROM expected e),
 'replacement_requests_total',(SELECT count(*) FROM public.replacement_orders r JOIN pieces p ON p.id=r.original_piece_id),
 'replacement_requests_closed',(SELECT count(*) FROM public.replacement_orders r JOIN pieces p ON p.id=r.original_piece_id WHERE r.status IN('completed','cancelled','Finalizada','Cancelada')),
 'official_source_hash_mismatches',(SELECT count(*) FROM expected e WHERE e.expected_file_hash IS NOT NULL AND (SELECT count(*) FROM private.external_packaging_imports i WHERE i.batch_id=e.batch_id AND i.source_kind='official_csv' AND i.state='completed' AND i.is_active AND encode(sha256(i.file_bytes),'hex')=e.expected_file_hash)<>1),
 'equivalent_group_mismatches',(SELECT coalesce(sum(abs((SELECT count(*) FROM pieces p WHERE p.pcp_import_batch_id=e.batch_id AND e.group_uids ? p.piece_uid AND NOT('packaging'=ANY(coalesce(p.completed_steps,'{}'))))-e.expected_missing)+(SELECT count(*) FROM pieces p WHERE p.pcp_import_batch_id=e.batch_id AND NOT(e.group_uids ? p.piece_uid) AND NOT('packaging'=ANY(coalesce(p.completed_steps,'{}'))))+abs((SELECT count(*) FROM pieces p WHERE p.pcp_import_batch_id=e.batch_id AND e.group_uids ? p.piece_uid)-jsonb_array_length(e.group_uids))),0) FROM expected e WHERE e.scenario='equivalent_quantity'),
 'original_identity_mismatches',(SELECT coalesce(sum((SELECT count(*) FROM pieces p WHERE p.pcp_import_batch_id=f.batch_id AND NOT(f.expectation->'original_uids' ? p.piece_uid))+(SELECT count(*) FROM jsonb_array_elements_text(f.expectation->'original_uids') u WHERE NOT EXISTS(SELECT 1 FROM pieces p WHERE p.pcp_import_batch_id=f.batch_id AND p.piece_uid=u))),0) FROM private.leoflow_capacity_file_expectations_v1 f JOIN batches b ON b.id=f.batch_id WHERE f.run_tag=p_fixture_id),
 'image_association_mismatches',(SELECT coalesce(sum(abs((SELECT count(*) FROM public.pcp_piece_images i WHERE i.batch_id=f.batch_id)-jsonb_array_length(f.expectation->'images'))+(SELECT count(*) FROM jsonb_array_elements(f.expectation->'images') e WHERE NOT EXISTS(SELECT 1 FROM public.pcp_piece_images i WHERE i.batch_id=f.batch_id AND i.file_key=e->>'fileKey' AND i.sha256=e->>'sha256' AND i.byte_size=(e->>'bytes')::bigint AND i.storage_path=e->>'storage_path' AND i.uploaded_by=f.producer_id))),0) FROM private.leoflow_capacity_file_expectations_v1 f JOIN batches b ON b.id=f.batch_id WHERE f.run_tag=p_fixture_id),
 'image_b1_mismatches',(SELECT count(*) FROM private.leoflow_capacity_file_expectations_v1 f JOIN batches b ON b.id=f.batch_id CROSS JOIN LATERAL jsonb_array_elements(f.expectation->'images') e WHERE f.run_tag=p_fixture_id AND NOT EXISTS(SELECT 1 FROM public.pcp_piece_images i WHERE i.batch_id=f.batch_id AND i.file_key=e->>'fileKey' AND i.diagram_analysis->>'status'=e->'analysis'->>'status' AND i.diagram_analysis->'sides'=e->'analysis'->'sides' AND i.diagram_analysis->'horizontal_axis'=e->'analysis'->'horizontal_axis')),
 'unexpected_automatic_substitutes',(SELECT count(*) FROM pieces WHERE coalesce(is_replacement,false) OR original_piece_id IS NOT NULL),
 'shipping_inferred',(SELECT count(*) FROM private.external_packaging_evidence v JOIN pieces p ON p.id=v.piece_id WHERE v.step_code='shipping'),
 'route_prefix_mismatches',(SELECT count(*) FROM pieces p WHERE 'packaging'=ANY(coalesce(p.completed_steps,'{}')) AND NOT coalesce(p.route_steps,'{}')<@p.completed_steps),
 'cross_sector_ownership_mismatches',(SELECT count(*) FROM pieces p LEFT JOIN private.ws_ownership own ON own.relation_name='production_pieces' AND own.resource_id=p.id::text LEFT JOIN private.ws_ownership batch_own ON batch_own.relation_name='promob_import_batches' AND batch_own.resource_id=p.pcp_import_batch_id::text WHERE own.sector_id IS NULL OR batch_own.sector_id IS NULL OR own.sector_id<>batch_own.sector_id),
 'unfinished_jobs',(SELECT count(*) FROM private.file_jobs_v1 j JOIN actors a ON a.id=j.created_by JOIN batches b ON b.id=j.batch_id WHERE j.state<>'completed'),
 'original_hash_mismatches',(SELECT count(*) FROM private.file_jobs_v1 j JOIN actors a ON a.id=j.created_by JOIN batches b ON b.id=j.batch_id LEFT JOIN private.external_packaging_imports imported ON j.kind='external' AND imported.id=j.resource_id WHERE j.accepted_at IS NOT NULL AND(CASE WHEN j.kind='external' THEN imported.file_bytes ELSE j.original_bytes END IS NULL OR encode(sha256(CASE WHEN j.kind='external' THEN imported.file_bytes ELSE j.original_bytes END),'hex')<>j.file_hash)),
 'pcp_count_mismatches',(SELECT count(*) FROM actual a JOIN batches b ON b.id=a.id WHERE b.status IN('imported','completed','processed') AND a.original_count IS DISTINCT FROM b.total_parts::bigint),
 'excluded_fault_jobs',(SELECT count(*) FROM private.file_jobs_v1 j JOIN actors a ON a.id=j.created_by JOIN public.promob_import_batches b ON b.id=j.batch_id WHERE starts_with(coalesce(b.raw_xml_storage_path,''),p_fixture_id||'/fault-')),
 'registered_expectations',(SELECT count(*) FROM expected)) INTO result;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.get_leoflow_load_environment_v1(text),public.get_leoflow_load_queue_v1(text),public.get_leoflow_load_integrity_v1(text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_leoflow_load_environment_v1(text),public.get_leoflow_load_queue_v1(text),public.get_leoflow_load_integrity_v1(text) TO authenticated;
COMMIT;
NOTIFY pgrst,'reload schema';
`;
  if(!observerOnly){await save(join(out,'app-manifest.json'),JSON.stringify(manifest,null,2)+'\n');await save(join(out,'seed-app.sql'),sql);}
  const pairedObserverSql=observerSql.replace("COMMIT;\nNOTIFY pgrst",()=>capacityPairingSql({projectRef:CAPACITY_PROJECT_REF,sourceSha:schemaSha})+"\nCOMMIT;\nNOTIFY pgrst");
  const observerFile=join(out,observerOnly?`install-observer-after-jobs-${createHash('sha256').update(pairedObserverSql).digest('hex').slice(0,12)}.sql`:'install-observer-after-jobs.sql');await save(observerFile,pairedObserverSql);
  await save(join(out,`cleanup-paired-instrumentation-${schemaSha.slice(0,12)}.sql`),capacityPairingCleanupSql({sourceSha:schemaSha}));
  return {project_ref:CAPACITY_PROJECT_REF,run_tag:auth.run_tag,sectors:2,cells:8,actors:109,observer:observer.id,observer_sql:observerFile,prepared_only:true};
}

export async function verifyAppFixture({directory,publicKeyFile,fetcher=fetch,aliases=['reader-001','reader-051','pcp-1','csv-1','canonical-observer']}){
  const out=resolve(directory),manifest=JSON.parse(await readFile(join(out,'app-manifest.json'),'utf8'));
  assertCapacityFixtureTarget(manifest.project_ref);
  const credentials=JSON.parse(await readFile(join(out,'accounts.private.json'),'utf8')),keyConfig=JSON.parse(await readFile(publicKeyFile,'utf8'));
  if(keyConfig.project_ref!==CAPACITY_PROJECT_REF||!keyConfig.publishable_key?.startsWith('sb_publishable_'))throw new Error('Staging key target mismatch.');
  const sessions=[],checks=[];
  for(const alias of aliases){
    const actor=manifest.actors.find(value=>value.alias===alias);
    const session=await createSession({origin:`https://${CAPACITY_PROJECT_REF}.supabase.co`,key:keyConfig.publishable_key,credential:credentials[alias],sectorId:actor.sectorId,fetcher});sessions.push(session);
    const call=async(name,body)=>{
      const response=await fetcher(`https://${CAPACITY_PROJECT_REF}.supabase.co/rest/v1/rpc/${name}`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{apikey:keyConfig.publishable_key,Authorization:`Bearer ${session.accessToken}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(response.ok)return {status:response.status,data:await response.json()};
      let errorCode=null;try{const failure=await response.json();if(/^[A-Z0-9_]{1,20}$/.test(failure.code||''))errorCode=failure.code;}catch{}
      return {status:response.status,data:null,errorCode};
    };
    const list=await call('list_sectors_v1',{}),context=await call('get_active_sector_context_v1',{p_sector_id:actor.sectorId});
    const ids=Array.isArray(list.data)?list.data.map(value=>value.id):[];
    const allowedMatch=list.status===200&&actor.sectorIds.every(id=>ids.includes(id))&&ids.every(id=>actor.sectorIds.includes(id))&&ids.length===actor.sectorIds.length;
    const forbidden=manifest.sectors.find(sector=>!actor.sectorIds.includes(sector.id));
    const denied=forbidden?await call('get_active_sector_context_v1',{p_sector_id:forbidden.id}):null;
    checks.push({alias,list_status:list.status,list_error_code:list.errorCode??null,own_context_status:context.status,allowed_scope_matches:allowedMatch,other_sector_status:denied?.status??null,passed:allowedMatch&&context.status===200&&(!forbidden||denied.status===403)});
  }
  assertDistinctSessions(sessions);
  const result={project_ref:CAPACITY_PROJECT_REF,run_tag:manifest.run_tag,synthetic_sectors:2,synthetic_cells:8,verified_actor_classes:checks.length,checks,passed:checks.every(check=>check.passed),production_writes:false,credentials_disclosed:false};
  await writeFile(join(out,aliases.length===5?'scope-verification.json':'scope-verification-followup.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});return result;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const {values}=parseArgs({options:{directory:{type:'string'},'schema-sha':{type:'string'},mode:{type:'string',default:'prepare'},'public-key-file':{type:'string'},actors:{type:'string'}}});
    const result=values.mode==='verify'?await verifyAppFixture({directory:values.directory,publicKeyFile:values['public-key-file'],...(values.actors?{aliases:values.actors.split(',')}:{})}):['prepare','observer'].includes(values.mode)?await prepareAppFixture({directory:values.directory,schemaSha:values['schema-sha'],observerOnly:values.mode==='observer'}):null;
    if(!result)throw new Error('Unsupported scoped fixture mode.');console.log(JSON.stringify(result));if(result.passed===false)process.exitCode=1;
  }
  catch(error){console.error(error.message);process.exitCode=1;}
}
