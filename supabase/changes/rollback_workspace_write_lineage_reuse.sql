DO $rollback$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.ws_write_lineage_rollback_v1 LOOP
 identity:=saved.signature::regprocedure;
 IF pg_get_functiondef(identity)<>saved.optimized_definition THEN RAISE EXCEPTION 'WORKSPACE_WRITE_LINEAGE_ROLLBACK_DRIFT';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 IF metadata<>saved.original_metadata THEN RAISE EXCEPTION 'WORKSPACE_WRITE_LINEAGE_ROLLBACK_METADATA_DRIFT';END IF;
 EXECUTE saved.original_definition;
 END LOOP;
END;$rollback$;
