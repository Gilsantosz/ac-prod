SET LOCAL lock_timeout='1s';
DO $rollback$
DECLARE b jsonb; a jsonb; d text;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='admin_completion_skip_settled_writes_v1';
 SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE oid='private.admin_batch_completion_apply(uuid)'::regprocedure;
 IF md5(d) IS DISTINCT FROM a->>'definition_md5' THEN RAISE EXCEPTION 'ADMIN_SETTLED_WRITE_ROLLBACK_DRIFT'; END IF;
 EXECUTE b->>'definition';
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='admin_completion_skip_settled_writes_v1';
END $rollback$;
