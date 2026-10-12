-- Restore the exact saved policy/view definitions; production rows and
-- ownership classifications are never changed by upgrade or rollback.
DO $rollback$
DECLARE r record; actual_policy text; actual_view text;
BEGIN
  FOR r IN SELECT * FROM private.ws_read_performance_rollback_v1 LOOP
    SELECT pg_get_expr(p.polqual,p.polrelid) INTO actual_policy FROM pg_policy p
      WHERE p.polrelid=to_regclass(format('public.%I',r.relation_name)) AND p.polname='workspace_selected_read';
    actual_view:=pg_get_viewdef(to_regclass(format('sector_workspace.%I',r.relation_name)),true);
    IF actual_policy=r.policy_qual AND actual_view=r.view_definition THEN CONTINUE; END IF;
    IF actual_policy<>r.optimized_policy OR actual_view<>r.optimized_view THEN RAISE EXCEPTION 'WORKSPACE_READ_ROLLBACK_DRIFT: %',r.relation_name; END IF;
    EXECUTE format('ALTER POLICY workspace_selected_read ON public.%I USING (%s)',r.relation_name,r.policy_qual);
    EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH (security_barrier=true,security_invoker=true) AS %s',r.relation_name,r.view_definition);
  END LOOP;
END; $rollback$;
