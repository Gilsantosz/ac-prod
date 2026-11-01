-- Atomic upgrade of only the two approved cache eviction functions.
-- No protection, authorization, business table, grant or runtime limit changes.
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $safeupdate_upgrade$
DECLARE before_catalog jsonb; expected_catalog jsonb; actual_catalog jsonb; changed jsonb; row record; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped'))
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_DRAIN_REQUIRED'; END IF;
 IF NOT private.consultation_cache_proven_v3() THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_BASELINE_DRIFT'; END IF;
 before_catalog:=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3());
 changed:='[{"name":"private.consultation_cache_invalidate_v3()","before":"ec86e2f430c5e83611b80ae121fea43a","after":"cc0686652727345481e25f2f28e0c3c7"},{"name":"private.consultation_cache_activate_v3()","before":"ba3f47c4e56dc024a6a7482594d5d8c8","after":"d57878f836cd70940f9b61ef615e81ae"}]'::jsonb;
 FOR row IN SELECT * FROM jsonb_to_recordset(changed) x(name text,before text,after text) LOOP
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure(row.name)) IS DISTINCT FROM row.before THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_SOURCE_DRIFT: %',row.name; END IF;
 END LOOP;
 EXECUTE $new_function$CREATE OR REPLACE FUNCTION private.consultation_cache_invalidate_v3() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_settings_v3 WHERE singleton AND capture_enabled) THEN RETURN NULL;END IF;
 IF TG_OP='TRUNCATE' THEN PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM private.consultation_resource_revisions_v2 r WHERE r.transaction_id=txid_current() AND r.kind='authority') THEN DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');
 ELSE DELETE FROM private.consultation_cache_entries_v3 c USING private.consultation_resource_revisions_v2 r WHERE r.transaction_id=txid_current() AND r.kind=c.kind AND r.target_id=c.target_id;END IF;
 RETURN NULL;
END $f$;$new_function$;
 EXECUTE $new_function$CREATE OR REPLACE FUNCTION private.consultation_cache_activate_v3() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_cache_semantic_v3(jsonb)'::regprocedure) IS DISTINCT FROM '336f42a4cb9cf123a37a54fa26afb89b' THEN RAISE EXCEPTION 'CONSULTATION_CACHE_DEPLOYMENT_DRIFT';END IF;
 IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_contract_v3 WHERE singleton AND expected IS NOT NULL AND private.consultation_cache_semantic_v3(expected)=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3())) THEN RAISE EXCEPTION 'CONSULTATION_CACHE_DEPLOYMENT_DRIFT';END IF;
 IF (SELECT array_agg(tgname ORDER BY tgname) FROM pg_trigger WHERE tgrelid='private.consultation_cache_entries_v3'::regclass AND NOT tgisinternal)
 IS DISTINCT FROM ARRAY['consultation_cache_fill_v3','consultation_cache_no_client_update_v3']::name[] THEN RAISE EXCEPTION 'CONSULTATION_CACHE_TRIGGER_DRIFT';END IF;
 PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
 DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');
 UPDATE private.consultation_cache_settings_v3 SET enabled=true,capture_enabled=true WHERE singleton;
 UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;
END $f$;$new_function$;
 SELECT jsonb_set(before_catalog,'{functions}',jsonb_agg(CASE WHEN c.value IS NOT NULL THEN jsonb_set(f.value,'{source}',c.value->'after') ELSE f.value END ORDER BY f.ordinality))
 INTO expected_catalog FROM jsonb_array_elements(before_catalog->'functions') WITH ORDINALITY f(value,ordinality)
 LEFT JOIN LATERAL(SELECT value FROM jsonb_array_elements(changed) WHERE value->>'name'=f.value->>'signature') c ON true;
 actual_catalog:=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3());
 IF actual_catalog IS DISTINCT FROM expected_catalog THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_UNEXPECTED_CATALOG_CHANGE'; END IF;
 UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;
 IF NOT private.consultation_cache_proven_v3() THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_POSTFLIGHT_FAILED'; END IF;
 -- Make previously cached authority data inaccessible in this transaction.
 PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
 DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');
END $safeupdate_upgrade$;
NOTIFY pgrst,'reload schema';
