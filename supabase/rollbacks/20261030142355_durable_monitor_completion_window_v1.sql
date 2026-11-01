BEGIN;
-- Monitoring order only; jobs, receipt values, authorization and history stay.
DO $rollback_monitor$
DECLARE saved private.file_job_contract_journal_v1;catalog jsonb;
BEGIN
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='pcp_job_monitor_completion_window_v1';
 SELECT to_jsonb(p)-'prosrc' INTO catalog FROM pg_proc p WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF NOT private.file_job_context_trusted_v1() OR catalog IS DISTINCT FROM saved.after_snapshot->'catalog'
  OR md5(pg_get_functiondef('public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure)) IS DISTINCT FROM saved.after_snapshot->>'body_hash' THEN
  RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_ROLLBACK_DRIFT'; END IF;
 EXECUTE saved.before_snapshot->>'definition';
END $rollback_monitor$;
COMMIT;
