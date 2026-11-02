BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $admission_rollback$
DECLARE saved record; actual jsonb; item jsonb; slot integer; cache_ok boolean;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'ADMISSION_LOCK_OWNER_REQUIRED'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped') OR lease_until IS NOT NULL)
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'ADMISSION_LOCK_DRAIN_REQUIRED'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'ADMISSION_LOCK_BASELINE_DRIFT'; END IF;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='pcp_csv_admission_parent_locks_v1' FOR UPDATE;
 SELECT jsonb_build_object('functions',jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') ORDER BY v.identity),
  'function_journal',(SELECT to_jsonb(j) FROM private.file_job_function_journal_v1 j WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'))
 INTO actual FROM(VALUES('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'),('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'))v(identity)
 JOIN pg_proc p ON p.oid=to_regprocedure(v.identity);
 IF actual=saved.before_snapshot THEN RETURN; END IF;
 IF actual IS DISTINCT FROM saved.after_snapshot OR saved.before_snapshot->'function_journal'->>'after_hash'<>'fd9ba08dd9fc377eec98e432f672ec95'
 THEN RAISE EXCEPTION 'ADMISSION_LOCK_ROLLBACK_DRIFT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(saved.before_snapshot->'functions') LOOP EXECUTE item->>'definition'; END LOOP;
 UPDATE private.file_job_function_journal_v1 SET after_hash=saved.before_snapshot->'function_journal'->>'after_hash'
 WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)';
 SELECT jsonb_build_object('functions',jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') ORDER BY v.identity),
  'function_journal',(SELECT to_jsonb(j) FROM private.file_job_function_journal_v1 j WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'))
 INTO actual FROM(VALUES('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'),('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'))v(identity)
 JOIN pg_proc p ON p.oid=to_regprocedure(v.identity);
 IF actual IS DISTINCT FROM saved.before_snapshot THEN RAISE EXCEPTION 'ADMISSION_LOCK_ROLLBACK_SNAPSHOT_DRIFT'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'ADMISSION_LOCK_ROLLBACK_POSTFLIGHT'; END IF;
 IF to_regprocedure('private.consultation_cache_proven_v3()') IS NOT NULL THEN
  EXECUTE 'SELECT private.consultation_cache_proven_v3()' INTO cache_ok;
  IF cache_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ADMISSION_LOCK_CACHE_POSTFLIGHT_DRIFT'; END IF;
 END IF;
END $admission_rollback$;
NOTIFY pgrst,'reload schema';
COMMIT;
