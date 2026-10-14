DO $rollback$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.collection_response_point_rollback_v1 LOOP
 identity:=saved.signature::regprocedure;
 IF pg_get_functiondef(identity)<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_ROLLBACK_DRIFT';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 IF metadata<>saved.original_metadata THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_ROLLBACK_METADATA_DRIFT';END IF;
 EXECUTE saved.original_definition;
 IF saved.signature='private.audit_collection_immediate_release_v1()' THEN
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=md5(pg_get_functiondef(identity)) WHERE singleton;
 END IF;
 END LOOP;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_ROLLBACK_AUDIT_FAILED';END IF;
END;$rollback$;
