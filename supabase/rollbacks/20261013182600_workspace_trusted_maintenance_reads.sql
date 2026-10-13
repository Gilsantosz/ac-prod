DO $restore$ DECLARE saved record;live text;policy_body text;BEGIN
 FOR saved IN SELECT * FROM private.ws_trusted_read_rollback_v1 LOOP
 SELECT pg_get_expr(p.polqual,p.polrelid) INTO policy_body FROM pg_policy p WHERE p.polrelid=to_regclass(format('public.%I',saved.relation_name)) AND p.polname='workspace_selected_read';
 IF policy_body IS DISTINCT FROM saved.original_policy THEN RAISE EXCEPTION 'WORKSPACE_TRUSTED_READ_POLICY_DRIFT';END IF;
 live:=pg_get_viewdef(to_regclass(format('sector_workspace.%I',saved.relation_name)),true);
 IF live=saved.original_view THEN CONTINUE;END IF;
 IF live<>saved.optimized_view THEN RAISE EXCEPTION 'WORKSPACE_TRUSTED_READ_ROLLBACK_DRIFT';END IF;
 EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS %s',saved.relation_name,saved.original_view);
 END LOOP;
END;$restore$;
