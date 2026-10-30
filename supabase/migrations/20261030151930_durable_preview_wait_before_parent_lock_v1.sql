-- A preview waiting for PCP must not contend with that PCP's parent row lock.
-- Keep current authorization and revalidate eligibility again under the lock.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $preview_wait_before_lock$
DECLARE definition text; rewritten text; metadata jsonb; current_metadata jsonb;
 saved_before jsonb; saved_after jsonb; before_state jsonb; after_state jsonb; slot integer;
 old_fragment text; new_fragment text;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_AUTHORITY_DRIFT'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT definition,metadata
 FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure;
 before_state:=jsonb_build_object('definition',definition,'definition_md5',md5(definition),'metadata',metadata);
 SELECT before_snapshot,after_snapshot INTO saved_before,saved_after
 FROM private.file_job_contract_journal_v1 WHERE name='preview_wait_before_parent_lock_v1' FOR UPDATE;
 IF FOUND THEN
  IF saved_before->>'definition_md5' IS DISTINCT FROM '6ed7a23d71777bcc80947f8c097982f6'
  OR saved_after->>'definition_md5' IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c' THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_JOURNAL_DRIFT'; END IF;
  IF before_state=saved_after THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved_before THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_REAPPLY_DRIFT'; END IF;
 ELSE
  IF md5(definition) IS DISTINCT FROM '6ed7a23d71777bcc80947f8c097982f6'
  OR (SELECT pg_get_userbyid(proowner)<>'postgres' OR NOT prosecdef OR provolatile<>'v'
   OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog','lock_timeout=500ms','statement_timeout=25s']::text[]
   OR proacl::text IS DISTINCT FROM '{postgres=X/postgres}' FROM pg_proc WHERE oid='private.process_file_job_v1()'::regprocedure)
  THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_WORKER_DRIFT'; END IF;
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
  VALUES('preview_wait_before_parent_lock_v1',before_state);
 END IF;
 old_fragment:=E'  PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);\n  PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR SHARE;';
 new_fragment:=$replacement$  PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);
  -- A committed MVCC status is sufficient to defer work. Do not ask for a
  -- conflicting parent SHARE lock while PCP is still constructing that lot.
  IF job.kind='external_preview' AND (
   NOT EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND lower(btrim(status)) IN('completed','processed','imported'))
   OR EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=job.batch_id AND state='applying')) THEN
   DELETE FROM private.file_job_context_v1 WHERE txid=txid_current();
   UPDATE private.file_jobs_v1 SET
    state=CASE WHEN EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND lower(btrim(status)) IN('completed','processed','imported')) THEN 'queued' ELSE 'waiting_pcp' END,
    consecutive_failures=0,last_error_code=NULL,last_error=NULL,
    lease_until=NULL,next_attempt_at=clock_timestamp()+interval '3 seconds',updated_at=clock_timestamp()
    WHERE id=job.id AND execution_token=job.execution_token;
   RETURN private.file_job_receipt_v1(job.id);
  END IF;
  PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR SHARE;$replacement$;
 rewritten:=replace(definition,old_fragment,new_fragment);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_LOCK_ANCHOR_MISSING'; END IF;
 -- The original eligibility check remains after the parent lock, covering
 -- lifecycle/apply changes racing with the optimistic deferral above.
 old_fragment:=E'     lease_until=NULL,next_attempt_at=clock_timestamp()+interval ''3 seconds'',updated_at=clock_timestamp() WHERE id=job.id;';
 new_fragment:=E'     consecutive_failures=0,last_error_code=NULL,last_error=NULL,\n     lease_until=NULL,next_attempt_at=clock_timestamp()+interval ''3 seconds'',updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;';
 definition:=rewritten;rewritten:=replace(definition,old_fragment,new_fragment);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_RESET_ANCHOR_MISSING'; END IF;
 EXECUTE rewritten;
 SELECT to_jsonb(p)-'prosrc' INTO current_metadata FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure;
 IF md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)) IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c'
 OR current_metadata IS DISTINCT FROM metadata OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_POSTFLIGHT_DRIFT'; END IF;
 after_state:=jsonb_build_object('definition',pg_get_functiondef('private.process_file_job_v1()'::regprocedure),
  'definition_md5',md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)),'metadata',current_metadata);
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='preview_wait_before_parent_lock_v1';
END $preview_wait_before_lock$;
COMMIT;
