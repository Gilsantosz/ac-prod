BEGIN;
-- This rollback closes admission and restores the audited principal bridge.
-- Files, parts, receipts, audit and confirmed industrial effects are retained.
DO $rollback$
DECLARE journal private.file_job_function_journal_v1; current_metadata jsonb; contract_snapshot jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','stopped')
  OR state='stopped' AND last_error_code IS DISTINCT FROM 'USER_STOPPED') THEN
  RAISE EXCEPTION 'FILE_JOBS_DRAIN_OR_EXPLICIT_STOP_REQUIRED'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1()
  OR (SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton)
   IS DISTINCT FROM (SELECT after_snapshot FROM private.file_job_contract_journal_v1 WHERE name='collection_piece_status_scope_contract_v1') THEN
  RAISE EXCEPTION 'FILE_JOB_ROLLBACK_COLLECTION_CONTRACT_DRIFT'; END IF;
 FOR journal IN SELECT * FROM private.file_job_function_journal_v1 ORDER BY identity LOOP
  SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO current_metadata FROM pg_proc p WHERE p.oid=to_regprocedure(journal.identity);
  IF current_metadata IS DISTINCT FROM journal.metadata OR
   md5(pg_get_functiondef(to_regprocedure(journal.identity))) IS DISTINCT FROM journal.after_hash THEN
   RAISE EXCEPTION 'FILE_JOB_ROLLBACK_FUNCTION_DRIFT: %',journal.identity; END IF;
 END LOOP;
 PERFORM private.configure_file_job_executor_v1(false,false,false,2,1);
 FOR journal IN SELECT * FROM private.file_job_function_journal_v1 ORDER BY identity LOOP
  EXECUTE journal.definition;
 END LOOP;
 SELECT before_snapshot INTO contract_snapshot FROM private.file_job_contract_journal_v1 WHERE name='collection_piece_status_scope_contract_v1';
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=contract_snapshot->'contract',envelope=contract_snapshot->'envelope' WHERE singleton;
END $rollback$;
COMMIT;
