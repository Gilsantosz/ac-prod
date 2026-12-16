BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback_expired_lease$
DECLARE saved private.file_job_contract_journal_v1; slot integer;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'FILE_JOB_EXPIRED_LEASE_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='expired_lease_recoverable_v1' FOR UPDATE;
 IF md5(saved.before_snapshot->>'definition') IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c'
 OR md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)) IS DISTINCT FROM 'f158dd9d69f2851306762d530eaa727c' THEN
  RAISE EXCEPTION 'FILE_JOB_EXPIRED_LEASE_ROLLBACK_DRIFT'; END IF;
 EXECUTE saved.before_snapshot->>'definition';
 IF md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)) IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c'
 OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'FILE_JOB_EXPIRED_LEASE_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='expired_lease_recoverable_v1';
END $rollback_expired_lease$;
COMMIT;
