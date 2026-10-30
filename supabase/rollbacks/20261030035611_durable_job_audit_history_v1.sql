BEGIN;
-- First rollback in the durable chain: audit-history -> principal-dependencies
-- -> original durable queue. Event history and audit projections are retained.
DO $rollback_audit$
DECLARE journal private.file_job_contract_journal_v1; item jsonb; metadata jsonb; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','stopped') OR state='stopped' AND last_error_code IS DISTINCT FROM 'USER_STOPPED') THEN
  RAISE EXCEPTION 'FILE_JOBS_DRAIN_OR_EXPLICIT_STOP_REQUIRED'; END IF;
 SELECT * INTO journal FROM private.file_job_contract_journal_v1 WHERE name='worker_job_audit_history_v1';
 IF NOT FOUND OR NOT private.file_job_context_trusted_v1() THEN RAISE EXCEPTION 'FILE_JOB_AUDIT_ROLLBACK_CONTRACT_DRIFT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(journal.after_snapshot->'functions') LOOP
  SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO metadata FROM pg_proc p WHERE p.oid=to_regprocedure(item->>'identity');
  IF item->'metadata' IS DISTINCT FROM metadata OR item->>'body_hash' IS DISTINCT FROM md5(pg_get_functiondef(to_regprocedure(item->>'identity'))) THEN
   RAISE EXCEPTION 'FILE_JOB_AUDIT_ROLLBACK_FUNCTION_DRIFT: %',item->>'identity'; END IF;
 END LOOP;
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,
  'policies',(SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid)) INTO metadata FROM pg_class c WHERE c.oid='private.file_job_events_v1'::regclass;
 IF metadata IS DISTINCT FROM journal.after_snapshot->'event_table' THEN RAISE EXCEPTION 'FILE_JOB_AUDIT_ROLLBACK_EVENT_TABLE_DRIFT'; END IF;
 PERFORM private.configure_file_job_executor_v1(false,false,false,2,1);
 FOR item IN SELECT value FROM jsonb_array_elements(journal.before_snapshot->'functions') LOOP EXECUTE item->>'definition'; END LOOP;
END $rollback_audit$;
COMMIT;
