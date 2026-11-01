BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $context_plan_rollback$
DECLARE current_state jsonb; j record; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped'))
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'CONTEXT_PLAN_DRAIN_REQUIRED'; END IF;
 SELECT * INTO STRICT j FROM private.file_job_contract_journal_v1 WHERE name='context_plan_reuse_v1' FOR UPDATE;
 IF j.before_snapshot IS NULL OR j.after_snapshot IS NULL THEN RAISE EXCEPTION 'CONTEXT_PLAN_INCOMPLETE_JOURNAL'; END IF;
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc'-'prolang',
 'status_contract',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton))
 INTO STRICT current_state FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 IF current_state=j.before_snapshot THEN RETURN; END IF;
 IF current_state IS DISTINCT FROM j.after_snapshot THEN RAISE EXCEPTION 'CONTEXT_PLAN_ROLLBACK_DRIFT'; END IF;
 EXECUTE j.before_snapshot->>'definition';
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=j.before_snapshot->'status_contract'->'contract',envelope=j.before_snapshot->'status_contract'->'envelope' WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_ROLLBACK_CONTRACT_DRIFT'; END IF;
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc'-'prolang',
 'status_contract',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton))
 INTO STRICT current_state FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 IF current_state IS DISTINCT FROM j.before_snapshot THEN RAISE EXCEPTION 'CONTEXT_PLAN_ROLLBACK_VERIFY_FAILED'; END IF;
END $context_plan_rollback$;
COMMIT;
