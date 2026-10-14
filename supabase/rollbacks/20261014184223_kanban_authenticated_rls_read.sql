-- Restore the exact saved body only while optimized body and metadata match.
DO $restore$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.kanban_authenticated_rls_rollback_v1 LOOP
  identity:=to_regprocedure(saved.signature);
  IF identity IS NULL THEN RAISE EXCEPTION 'KANBAN_AUTH_RLS_ROLLBACK_IDENTITY_MISSING'; END IF;
  SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
  IF pg_get_functiondef(identity) IS DISTINCT FROM saved.optimized_definition OR metadata IS DISTINCT FROM saved.original_metadata
  THEN RAISE EXCEPTION 'KANBAN_AUTH_RLS_ROLLBACK_DRIFT'; END IF;
  EXECUTE saved.original_definition;
  IF pg_get_functiondef(identity) IS DISTINCT FROM saved.original_definition OR
     (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM saved.original_metadata
  THEN RAISE EXCEPTION 'KANBAN_AUTH_RLS_ROLLBACK_METADATA_CHANGED'; END IF;
 END LOOP;
 DELETE FROM private.kanban_authenticated_rls_rollback_v1;
END;$restore$;
