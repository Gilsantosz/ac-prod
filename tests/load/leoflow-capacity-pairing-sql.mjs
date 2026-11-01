const q=value=>"'"+String(value).replaceAll("'","''")+"'";

/** Installed only after the capacity-test registry/nonce has been verified.
 * Nothing runs for an unregistered batch, including the reserved fault corpus. */
export function capacityPairingSql({projectRef,sourceSha}){
  if(projectRef!=='smnsihksrhzbkhcbdjfu'||!/^[a-f0-9]{40}$/.test(sourceSha))throw new Error('Explicit staging source binding required.');
  return `
CREATE TABLE IF NOT EXISTS private.leoflow_capacity_file_expectations_v1(
 run_tag text NOT NULL,batch_id uuid PRIMARY KEY,sector_id uuid NOT NULL,producer_id uuid NOT NULL,source_sha text NOT NULL,
 expectation jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE IF NOT EXISTS private.leoflow_capacity_instrumentation_journal_v1(
 source_sha text PRIMARY KEY,before_function text,before_trigger text,after_function_md5 text,after_trigger_md5 text,installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE private.leoflow_capacity_file_expectations_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.leoflow_capacity_instrumentation_journal_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.leoflow_capacity_file_expectations_v1,private.leoflow_capacity_instrumentation_journal_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $guard$ BEGIN
 IF to_regprocedure('private.leoflow_capacity_publish_registered_batch_v1()') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM private.leoflow_capacity_instrumentation_journal_v1 WHERE after_function_md5=md5(pg_get_functiondef(to_regprocedure('private.leoflow_capacity_publish_registered_batch_v1()'))))
 THEN RAISE EXCEPTION 'CAPACITY_INSTRUMENTATION_FUNCTION_DRIFT';END IF;
 IF EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.promob_import_batches'::regclass AND t.tgname='leoflow_capacity_registered_batch_v1' AND NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_instrumentation_journal_v1 j WHERE j.after_trigger_md5=md5(pg_get_triggerdef(t.oid))))
 THEN RAISE EXCEPTION 'CAPACITY_INSTRUMENTATION_TRIGGER_DRIFT';END IF;
END $guard$;
INSERT INTO private.leoflow_capacity_instrumentation_journal_v1(source_sha,before_function,before_trigger)
VALUES(${q(sourceSha)},(SELECT pg_get_functiondef(oid) FROM pg_proc WHERE oid=to_regprocedure('private.leoflow_capacity_publish_registered_batch_v1()')),
 (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid='public.promob_import_batches'::regclass AND tgname='leoflow_capacity_registered_batch_v1'))
ON CONFLICT(source_sha) DO NOTHING;

CREATE OR REPLACE FUNCTION public.register_leoflow_load_run_v1(p_parent_fixture text,p_run_id text,p_source_sha text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE scope private.leoflow_capacity_app_scopes_v1; nonce uuid;
BEGIN
 PERFORM public.get_leoflow_load_environment_v1(p_parent_fixture);
 SELECT * INTO scope FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=p_parent_fixture AND project_ref=${q(projectRef)};
 SELECT guard_nonce INTO nonce FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=p_parent_fixture AND project_ref=${q(projectRef)};
 IF nonce IS NULL OR p_source_sha IS DISTINCT FROM scope.source_sha OR NOT starts_with(p_run_id,p_parent_fixture||'-') OR length(p_run_id)>64 OR p_run_id!~'^[a-zA-Z0-9_-]+$'
 THEN RAISE EXCEPTION 'CAPACITY_RUN_NAMESPACE_INVALID' USING errcode='22023';END IF;
 INSERT INTO private.leoflow_capacity_fixture_registry_v1(run_tag,project_ref,guard_nonce) VALUES(p_run_id,scope.project_ref,nonce) ON CONFLICT(run_tag) DO NOTHING;
 INSERT INTO private.leoflow_capacity_app_scopes_v1(run_tag,project_ref,source_sha,observer_id,payload)
 VALUES(p_run_id,scope.project_ref,scope.source_sha,scope.observer_id,jsonb_set(scope.payload,'{run_tag}',to_jsonb(p_run_id))) ON CONFLICT(run_tag) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=p_run_id AND source_sha=p_source_sha AND observer_id=scope.observer_id AND project_ref=scope.project_ref)
 THEN RAISE EXCEPTION 'CAPACITY_EXISTING_RUN_PRESERVED' USING errcode='40001';END IF;
 RETURN jsonb_build_object('registered',true,'fixture_id',p_run_id,'source_sha',p_source_sha);
END $fn$;
REVOKE ALL ON FUNCTION public.register_leoflow_load_run_v1(text,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.register_leoflow_load_run_v1(text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.register_leoflow_load_batch_v1(p_fixture_id text,p_batch_id uuid,p_expectation jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE scope private.leoflow_capacity_app_scopes_v1; batch public.promob_import_batches; job private.file_jobs_v1; owner_sector uuid; requested integer; population integer; scenario text; originals jsonb; missing jsonb; groups jsonb; pcp_only boolean;
BEGIN
 PERFORM public.get_leoflow_load_environment_v1(p_fixture_id);
 SELECT * INTO scope FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=p_fixture_id AND project_ref=${q(projectRef)};
 IF p_expectation->>'source_sha' IS DISTINCT FROM scope.source_sha THEN RAISE EXCEPTION 'CAPACITY_SOURCE_SHA_MISMATCH' USING errcode='22023';END IF;
 population:=(p_expectation->>'volume')::integer;requested:=(p_expectation->>'expected_missing')::integer;scenario:=p_expectation->>'scenario';
 originals:=p_expectation->'original_uids';missing:=p_expectation->'missing_uids';groups:=p_expectation->'group_uids';
 pcp_only:=coalesce(p_expectation->>'expectation_mode','paired_csv')='pcp_only';
 IF population IS NULL OR requested IS NULL OR scenario IS NULL OR population NOT IN(1000,3500,5000,10000,20000) OR scenario NOT IN('few_missing','all_missing','zero_missing','equivalent_quantity')
 OR coalesce(p_expectation->>'expectation_mode','paired_csv') NOT IN('paired_csv','pcp_only') OR (pcp_only AND (scenario<>'all_missing' OR population<>3500))
 OR requested NOT BETWEEN 0 AND population OR jsonb_typeof(originals) IS DISTINCT FROM 'array' OR jsonb_array_length(originals)<>population
 OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(originals))<>population
 OR jsonb_typeof(missing) IS DISTINCT FROM 'array' OR jsonb_typeof(groups) IS DISTINCT FROM 'array'
 OR NOT coalesce((p_expectation->>'original_sha256')~'^[a-f0-9]{64}$',false)
 OR NOT coalesce((p_expectation->>'official_sha256')~'^[a-f0-9]{64}$',false)
 OR NOT coalesce((p_expectation->>'image_sha256')~'^[a-f0-9]{64}$',false)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(missing) x WHERE NOT(originals ? x))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(groups) x WHERE NOT(originals ? x))
 OR (scenario='equivalent_quantity' AND (jsonb_array_length(groups)<>10 OR requested<>3 OR jsonb_array_length(missing)<>0))
 OR (scenario<>'equivalent_quantity' AND jsonb_array_length(missing)<>requested)
 OR (scenario='few_missing' AND requested<>greatest(1,population/100)) OR (scenario='all_missing' AND requested<>population) OR (scenario='zero_missing' AND requested<>0)
 OR jsonb_typeof(p_expectation->'images') IS DISTINCT FROM 'array' OR jsonb_array_length(p_expectation->'images')<>2
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_expectation->'images') e WHERE (e->>'bytes')::bigint BETWEEN 524288 AND 1048576)
 OR (SELECT count(DISTINCT e->>'fileKey') FROM jsonb_array_elements(p_expectation->'images') e)<>2
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_expectation->'images') e WHERE NOT coalesce((e->>'sha256')~'^[a-f0-9]{64}$' AND (e->>'width')::integer=640 AND (e->>'height')::integer=480 AND e->'analysis'->>'status'='detected' AND e->'analysis'->'sides'='["top"]'::jsonb AND e->'analysis'->>'horizontal_axis'='0' AND e->>'fileKey' IN('FIXTURE-IMAGE.PNG','FIXTURE-IMAGE-HEAVY.PNG') AND (e->>'bytes')::bigint BETWEEN 1 AND 1048576,false))
 THEN RAISE EXCEPTION 'CAPACITY_EXPECTATION_INVALID' USING errcode='22023';END IF;
 SELECT * INTO batch FROM public.promob_import_batches WHERE id=p_batch_id FOR SHARE;
 IF NOT FOUND OR NOT (starts_with(coalesce(batch.raw_xml_storage_path,''),p_fixture_id||'/nominal-') OR (pcp_only AND coalesce(substring(batch.raw_xml_storage_path FROM length(p_fixture_id)+1)~'^/factory-p[1-3]-n[0-9]{4}/composition[.]tsv$',false))) OR (pcp_only AND NOT coalesce(substring(batch.raw_xml_storage_path FROM length(p_fixture_id)+1)~'^/factory-p[1-3]-n[0-9]{4}/composition[.]tsv$',false)) OR batch.status NOT IN('pending','processing','parsed')
 OR batch.file_size IS DISTINCT FROM (p_expectation->>'original_bytes')::bigint THEN RAISE EXCEPTION 'CAPACITY_BATCH_NOT_RECEIVING' USING errcode='42501';END IF;
 SELECT (a->>'sectorId')::uuid INTO owner_sector FROM jsonb_array_elements(scope.payload->'actors') a WHERE a->>'kind'='pcp' AND (a->>'id')::uuid=batch.imported_by;
 IF owner_sector IS NULL OR NOT EXISTS(SELECT 1 FROM private.ws_ownership WHERE relation_name='promob_import_batches' AND resource_id=batch.id::text AND sector_id=owner_sector)
 THEN RAISE EXCEPTION 'CAPACITY_BATCH_OWNER_REQUIRED' USING errcode='42501';END IF;
 SELECT * INTO job FROM private.file_jobs_v1 WHERE kind='pcp' AND batch_id=batch.id AND created_by=batch.imported_by AND sector_id=owner_sector ORDER BY created_at DESC LIMIT 1;
 IF NOT FOUND OR job.state<>'receiving' OR job.original_path IS DISTINCT FROM batch.raw_xml_storage_path OR job.file_hash IS DISTINCT FROM p_expectation->>'original_sha256' OR job.total IS DISTINCT FROM population
 THEN RAISE EXCEPTION 'CAPACITY_RECEIVING_JOB_REQUIRED' USING errcode='42501';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_expectation->'images') e WHERE e->>'storage_path' IS DISTINCT FROM batch.id::text||'/'||split_part(batch.raw_xml_storage_path,'/',2)||'/'||(e->>'fileKey'))
 THEN RAISE EXCEPTION 'CAPACITY_IMAGE_PATH_INVALID' USING errcode='22023';END IF;
 INSERT INTO private.leoflow_capacity_file_expectations_v1(run_tag,batch_id,sector_id,producer_id,source_sha,expectation)
 VALUES(p_fixture_id,batch.id,owner_sector,batch.imported_by,scope.source_sha,p_expectation) ON CONFLICT(batch_id) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_file_expectations_v1 WHERE batch_id=batch.id AND run_tag=p_fixture_id AND expectation=p_expectation AND producer_id=batch.imported_by)
 THEN RAISE EXCEPTION 'CAPACITY_EXISTING_EXPECTATION_PRESERVED' USING errcode='40001';END IF;
 INSERT INTO private.leoflow_capacity_expected_batches_v1(run_tag,batch_id,sector_id,scenario,volume,expected_missing,expected_replacements,expected_missing_uids,group_uids,expected_file_hash)
 VALUES(p_fixture_id,batch.id,owner_sector,scenario,population,requested,CASE WHEN pcp_only THEN 0 ELSE requested END,missing,groups,CASE WHEN pcp_only THEN NULL ELSE p_expectation->>'official_sha256' END) ON CONFLICT(run_tag,batch_id) DO NOTHING;
 RETURN jsonb_build_object('registered',true,'batch_id',batch.id,'job_id',job.id,'sector_id',owner_sector,'source_sha',scope.source_sha);
END $fn$;
REVOKE ALL ON FUNCTION public.register_leoflow_load_batch_v1(text,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.register_leoflow_load_batch_v1(text,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION private.leoflow_capacity_publish_registered_batch_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE planned private.leoflow_capacity_file_expectations_v1; scope private.leoflow_capacity_app_scopes_v1; sector jsonb; job private.file_jobs_v1;
BEGIN
 SELECT * INTO planned FROM private.leoflow_capacity_file_expectations_v1 WHERE batch_id=NEW.id;
 IF NOT FOUND THEN RETURN NEW;END IF;
 SELECT * INTO scope FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=planned.run_tag AND project_ref=${q(projectRef)};
 SELECT value INTO sector FROM jsonb_array_elements(scope.payload->'sectors') WHERE (value->>'id')::uuid=planned.sector_id;
 SELECT * INTO job FROM private.file_jobs_v1 WHERE kind='pcp' AND batch_id=NEW.id AND created_by=planned.producer_id ORDER BY created_at DESC LIMIT 1;
 IF scope.run_tag IS NULL OR sector IS NULL OR planned.source_sha IS DISTINCT FROM scope.source_sha
 OR planned.source_sha IS DISTINCT FROM(SELECT source_sha FROM private.leoflow_capacity_instrumentation_journal_v1 ORDER BY installed_at DESC LIMIT 1)
 OR NEW.imported_by IS DISTINCT FROM planned.producer_id OR private.file_job_actor_v1() IS DISTINCT FROM planned.producer_id
 OR private.ws_requested_sector() IS DISTINCT FROM planned.sector_id
 OR job.state IS DISTINCT FROM 'processing' OR job.accepted_at IS NULL OR job.lease_until IS NULL OR job.lease_until<=clock_timestamp()
 OR private.file_job_sector_v1() IS DISTINCT FROM planned.sector_id
 OR NOT (starts_with(coalesce(NEW.raw_xml_storage_path,''),planned.run_tag||'/nominal-') OR (coalesce(planned.expectation->>'expectation_mode'='pcp_only',false) AND coalesce(substring(NEW.raw_xml_storage_path FROM length(planned.run_tag)+1)~'^/factory-p[1-3]-n[0-9]{4}/composition[.]tsv$',false)))
 OR NEW.raw_xml_storage_path IS DISTINCT FROM job.original_path OR NEW.file_size IS DISTINCT FROM (planned.expectation->>'original_bytes')::bigint
 OR job.file_hash IS DISTINCT FROM planned.expectation->>'original_sha256' OR job.original_bytes IS NULL
 OR encode(sha256(job.original_bytes),'hex') IS DISTINCT FROM planned.expectation->>'original_sha256'
 OR NEW.total_parts IS DISTINCT FROM (planned.expectation->>'volume')::integer
 OR (SELECT count(*) FROM public.production_pieces WHERE pcp_import_batch_id=NEW.id) IS DISTINCT FROM NEW.total_parts::bigint
 THEN RAISE EXCEPTION 'CAPACITY_REGISTERED_BATCH_PUBLISH_GUARD' USING errcode='42501';END IF;
 IF EXISTS(SELECT 1 FROM public.production_routes r JOIN public.production_lots l ON l.id=r.lot_id WHERE l.pcp_import_batch_id=NEW.id
 AND r.cell_name NOT IN(SELECT value->>'name' FROM jsonb_array_elements(sector->'cells')))
 THEN RAISE EXCEPTION 'CAPACITY_EXISTING_ROUTE_PRESERVED' USING errcode='40001';END IF;
 INSERT INTO public.production_routes(lot_id,step_order,step_name,cell_name,required,status)
 SELECT l.id,(c->>'step')::integer,c->>'stage',c->>'name',true,'pending' FROM public.production_lots l CROSS JOIN jsonb_array_elements(sector->'cells') c
 WHERE l.pcp_import_batch_id=NEW.id AND NOT EXISTS(SELECT 1 FROM public.production_routes r WHERE r.lot_id=l.id AND r.step_order=(c->>'step')::integer);
 UPDATE public.production_lots SET current_cell=sector->'cells'->0->>'name' WHERE pcp_import_batch_id=NEW.id AND current_cell IS NULL;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION private.leoflow_capacity_publish_registered_batch_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS leoflow_capacity_registered_batch_v1 ON public.promob_import_batches;
CREATE TRIGGER leoflow_capacity_registered_batch_v1 AFTER UPDATE OF status ON public.promob_import_batches
FOR EACH ROW WHEN(NEW.status IN('processed','completed','imported') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION private.leoflow_capacity_publish_registered_batch_v1();
UPDATE private.leoflow_capacity_instrumentation_journal_v1 SET
 after_function_md5=md5(pg_get_functiondef('private.leoflow_capacity_publish_registered_batch_v1()'::regprocedure)),
 after_trigger_md5=(SELECT md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE tgrelid='public.promob_import_batches'::regclass AND tgname='leoflow_capacity_registered_batch_v1')
WHERE source_sha=${q(sourceSha)};
`;
}

export function capacityPairingCleanupSql({sourceSha}){
  if(!/^[a-f0-9]{40}$/.test(sourceSha||''))throw new Error('Exact installed fixture source required.');
  return `BEGIN;
DO $guard$ DECLARE saved private.leoflow_capacity_instrumentation_journal_v1; BEGIN
 SELECT * INTO saved FROM private.leoflow_capacity_instrumentation_journal_v1 WHERE source_sha=${q(sourceSha)};
 IF NOT FOUND OR saved.after_function_md5 IS DISTINCT FROM md5(pg_get_functiondef('private.leoflow_capacity_publish_registered_batch_v1()'::regprocedure))
 OR saved.after_trigger_md5 IS DISTINCT FROM(SELECT md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE tgrelid='public.promob_import_batches'::regclass AND tgname='leoflow_capacity_registered_batch_v1')
 THEN RAISE EXCEPTION 'CAPACITY_INSTRUMENTATION_CLEANUP_DRIFT';END IF;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 j JOIN private.leoflow_capacity_file_expectations_v1 f ON f.batch_id=j.batch_id WHERE j.state NOT IN('completed','stopped','failed','conflict'))
 THEN RAISE EXCEPTION 'CAPACITY_ACTIVE_JOBS_PRESERVED';END IF;
 IF EXISTS(SELECT 1 FROM private.leoflow_capacity_instrumentation_journal_v1 ORDER BY installed_at LIMIT 1) AND
 (SELECT before_function IS NOT NULL OR before_trigger IS NOT NULL FROM private.leoflow_capacity_instrumentation_journal_v1 ORDER BY installed_at LIMIT 1)
 THEN RAISE EXCEPTION 'CAPACITY_PREEXISTING_INSTRUMENTATION_PRESERVED';END IF;
END $guard$;
DROP TRIGGER leoflow_capacity_registered_batch_v1 ON public.promob_import_batches;
DROP FUNCTION private.leoflow_capacity_publish_registered_batch_v1();
DROP FUNCTION public.register_leoflow_load_batch_v1(text,uuid,jsonb);
DROP FUNCTION public.register_leoflow_load_run_v1(text,text,text);
COMMIT;NOTIFY pgrst,'reload schema';
`;
}
