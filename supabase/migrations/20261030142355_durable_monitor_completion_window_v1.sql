BEGIN;
-- A just-published completion must remain visible through the monitor polling
-- window even when many future uploads are still only receiving metadata.
DO $recent_completion$
DECLARE definition text;catalog jsonb;rewritten text;after_catalog jsonb;
BEGIN
 IF NOT private.file_job_context_trusted_v1() THEN RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_BASELINE_DRIFT'; END IF;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO definition,catalog FROM pg_proc p
 WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF md5(definition) IS DISTINCT FROM 'e8fecc5b74caf7e8ede1851759fbffdb'
  OR catalog->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres') THEN
  RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_FUNCTION_DRIFT'; END IF;
 rewritten:=replace(definition,
 $old_order$ORDER BY CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN 0
   WHEN state='receiving' THEN 1 ELSE 2 END,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN accepted_at
   WHEN state='receiving' THEN created_at END ASC NULLS LAST,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') OR state='receiving' THEN accepted_sequence END ASC NULLS LAST,
  updated_at DESC,accepted_sequence DESC LIMIT p_limit LOOP$old_order$,
 $new_order$ORDER BY CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN 0
   WHEN state IN('completed','stopped','failed','conflict') AND greatest(updated_at,completed_at)>=statement_timestamp()-interval '5 minutes' THEN 1
   WHEN state='receiving' THEN 2 ELSE 3 END,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN accepted_at
   WHEN state='receiving' THEN created_at END ASC NULLS LAST,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') OR state='receiving' THEN accepted_sequence END ASC NULLS LAST,
  greatest(updated_at,completed_at) DESC,accepted_sequence DESC LIMIT p_limit LOOP$new_order$);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_ANCHOR_MISSING'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('pcp_job_monitor_completion_window_v1',jsonb_build_object('definition',definition,'body_hash',md5(definition),'catalog',catalog));
 EXECUTE rewritten;
 SELECT to_jsonb(p)-'prosrc' INTO after_catalog FROM pg_proc p WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF after_catalog IS DISTINCT FROM catalog THEN RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_METADATA_CHANGED'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object(
  'body_hash',md5(pg_get_functiondef('public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure)),'catalog',after_catalog)
 WHERE name='pcp_job_monitor_completion_window_v1';
END $recent_completion$;
COMMIT;
