DO $rollback$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.collection_history_point_rollback_v1 ORDER BY signature LOOP
 identity:=saved.signature::regprocedure;
 IF pg_get_functiondef(identity)<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_ROLLBACK_DRIFT';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF metadata<>saved.original_metadata THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_ROLLBACK_METADATA_DRIFT';END IF;
 EXECUTE saved.original_definition;
 END LOOP;
END;$rollback$;
