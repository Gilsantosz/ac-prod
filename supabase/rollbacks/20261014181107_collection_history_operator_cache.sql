-- Restore exact previous function only when the optimized body and metadata still match.
DO $restore$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.collection_history_operator_cache_rollback_v1 LOOP
 identity:=to_regprocedure(saved.signature);
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF pg_get_functiondef(identity) IS DISTINCT FROM saved.optimized_definition OR metadata IS DISTINCT FROM saved.original_metadata
 THEN RAISE EXCEPTION 'COLLECTION_HISTORY_OPERATOR_CACHE_ROLLBACK_DRIFT';END IF;
 EXECUTE saved.original_definition;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM saved.original_metadata
 THEN RAISE EXCEPTION 'COLLECTION_HISTORY_OPERATOR_CACHE_ROLLBACK_METADATA_CHANGED';END IF;
 END LOOP;
 DELETE FROM private.collection_history_operator_cache_rollback_v1;
END;$restore$;
