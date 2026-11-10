SET LOCAL lock_timeout='1s';
DO $rollback$
DECLARE before_json jsonb; after_json jsonb; d text; entries jsonb;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT before_json,after_json
 FROM private.file_job_contract_journal_v1 WHERE name='consultation_shared_scope_read_v3';
 SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure;
 IF md5(d) IS DISTINCT FROM after_json->>'definition_md5' THEN RAISE EXCEPTION 'CONSULTATION_SCOPE_ROLLBACK_DRIFT'; END IF;
 EXECUTE before_json->>'definition';
 UPDATE private.file_job_function_journal_v1 SET after_hash=before_json->>'definition_md5' WHERE identity='public.current_profile_readable_lot_ids()';
 SELECT jsonb_agg(CASE WHEN e->>'signature'='public.current_profile_readable_lot_ids()' THEN before_json->'status_entry' ELSE e END ORDER BY ordinal) INTO entries
 FROM private.collection_piece_status_scope_contract_v1 s CROSS JOIN LATERAL jsonb_array_elements(s.contract->'functions') WITH ORDINALITY item(e,ordinal) WHERE s.singleton;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='consultation_shared_scope_read_v3';
 IF NOT private.file_job_context_trusted_v1() THEN RAISE EXCEPTION 'CONSULTATION_SCOPE_ROLLBACK_CONTEXT_DRIFT'; END IF;
END $rollback$;
