BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback_preview_wait_before_lock$
DECLARE saved private.file_job_contract_journal_v1; actual jsonb; slot integer;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='preview_wait_before_parent_lock_v1' FOR UPDATE;
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),
  'metadata',to_jsonb(p)-'prosrc') INTO actual FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure;
 IF saved.before_snapshot->>'definition_md5' IS DISTINCT FROM '6ed7a23d71777bcc80947f8c097982f6'
 OR saved.after_snapshot->>'definition_md5' IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c' THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_ROLLBACK_JOURNAL_DRIFT'; END IF;
 IF actual=saved.before_snapshot THEN RETURN; END IF;
 IF actual IS DISTINCT FROM saved.after_snapshot THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_ROLLBACK_DRIFT'; END IF;
 EXECUTE saved.before_snapshot->>'definition';
 IF md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)) IS DISTINCT FROM saved.before_snapshot->>'definition_md5'
 OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
END $rollback_preview_wait_before_lock$;
COMMIT;
