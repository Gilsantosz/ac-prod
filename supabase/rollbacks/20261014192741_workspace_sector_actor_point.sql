-- Restore exact prior definition only when optimized body and metadata still match.
DO $restore$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.ws_sector_actor_point_rollback_v1 LOOP
 identity:=to_regprocedure(saved.signature);
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF pg_get_functiondef(identity) IS DISTINCT FROM saved.optimized_definition OR metadata IS DISTINCT FROM saved.original_metadata
 THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_ACTOR_POINT_ROLLBACK_DRIFT';END IF;
 EXECUTE saved.original_definition;
 IF pg_get_functiondef(identity) IS DISTINCT FROM saved.original_definition OR
 (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM saved.original_metadata THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_ACTOR_POINT_ROLLBACK_METADATA_CHANGED';END IF;
 END LOOP;
 DELETE FROM private.ws_sector_actor_point_rollback_v1;
END;$restore$;
