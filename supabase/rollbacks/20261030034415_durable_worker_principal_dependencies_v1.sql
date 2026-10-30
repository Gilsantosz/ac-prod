BEGIN;
-- Run before the original durable-file-jobs rollback. Receipts and both
-- journals are retained; this rollback cannot overwrite a later dependency.
DO $rollback_dependencies$
DECLARE journal private.file_job_contract_journal_v1; item jsonb; metadata jsonb; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','stopped') OR state='stopped' AND last_error_code IS DISTINCT FROM 'USER_STOPPED') THEN
  RAISE EXCEPTION 'FILE_JOBS_DRAIN_OR_EXPLICIT_STOP_REQUIRED'; END IF;
 SELECT * INTO journal FROM private.file_job_contract_journal_v1 WHERE name='worker_principal_dependencies_v1';
 IF NOT FOUND OR NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1()
  OR journal.after_snapshot->'status_contract' IS DISTINCT FROM (SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton) THEN
  RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_ROLLBACK_CONTRACT_DRIFT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(journal.after_snapshot->'functions') LOOP
  SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO metadata FROM pg_proc p WHERE p.oid=to_regprocedure(item->>'identity');
  IF item->'metadata' IS DISTINCT FROM metadata OR item->>'body_hash' IS DISTINCT FROM md5(pg_get_functiondef(to_regprocedure(item->>'identity'))) THEN
   RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_ROLLBACK_FUNCTION_DRIFT: %',item->>'identity'; END IF;
 END LOOP;
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions) INTO metadata FROM pg_class c WHERE c.oid='private.ws_authorized_ownership_v2'::regclass;
 IF journal.after_snapshot->'view'->'metadata' IS DISTINCT FROM metadata OR journal.after_snapshot->'view'->>'body_hash' IS DISTINCT FROM md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true)) THEN
  RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_ROLLBACK_VIEW_DRIFT'; END IF;
 PERFORM private.configure_file_job_executor_v1(false,false,false,2,1);
 FOR item IN SELECT value FROM jsonb_array_elements(journal.before_snapshot->'functions') LOOP EXECUTE item->>'definition'; END LOOP;
 EXECUTE 'CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2 WITH(security_barrier=true,security_invoker=false) AS '||(journal.before_snapshot->'view'->>'definition');
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=journal.before_snapshot->'status_contract'->'contract',envelope=journal.before_snapshot->'status_contract'->'envelope' WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_ROLLBACK_POSTFLIGHT_FAILED'; END IF;
END $rollback_dependencies$;
COMMIT;
