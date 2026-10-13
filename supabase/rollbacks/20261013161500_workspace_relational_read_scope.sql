DO $restore$
DECLARE saved record; live_policy text;live_view text;
BEGIN
 FOR saved IN SELECT * FROM private.ws_relational_read_rollback_v2 LOOP
  SELECT pg_get_expr(p.polqual,p.polrelid) INTO live_policy FROM pg_policy p WHERE p.polrelid=to_regclass(format('public.%I',saved.relation_name)) AND p.polname='workspace_selected_read';
  SELECT pg_get_viewdef(to_regclass(format('sector_workspace.%I',saved.relation_name)),true) INTO live_view;
  IF live_policy=saved.policy_qual AND live_view=saved.view_definition THEN CONTINUE; END IF;
  IF live_policy<>saved.optimized_policy OR live_view<>saved.optimized_view THEN RAISE EXCEPTION 'RELATIONAL_WORKSPACE_ROLLBACK_DRIFT'; END IF;
  EXECUTE format('ALTER POLICY workspace_selected_read ON public.%I USING(%s)',saved.relation_name,saved.policy_qual);
  EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS %s',saved.relation_name,saved.view_definition);
 END LOOP;
END; $restore$;
REVOKE ALL ON private.ws_authorized_ownership_v2 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON private.ws_authorized_unowned_v2 FROM PUBLIC,anon,authenticated,service_role;
