DO $restore$
DECLARE saved record;live text;
BEGIN
 FOR saved IN SELECT * FROM private.collection_latency_rollback_v3 LOOP
  live:=pg_get_functiondef(saved.signature::regprocedure);
  IF live=saved.original_definition THEN CONTINUE; END IF;
  IF live<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_LATENCY_ROLLBACK_DRIFT'; END IF;
  EXECUTE saved.original_definition;
 END LOOP;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure)) WHERE singleton;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_LATENCY_ROLLBACK_AUDIT_FAILED'; END IF;
END; $restore$;
