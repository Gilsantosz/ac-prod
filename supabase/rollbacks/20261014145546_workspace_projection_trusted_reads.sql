DO $restore$
DECLARE
  saved record;
  live text;
  policies jsonb;
  guard text := md5(pg_get_functiondef('private.ws_matches_in_sector(uuid,text,jsonb)'::regprocedure));
BEGIN
  FOR saved IN SELECT * FROM private.ws_projection_read_rollback_v1 LOOP
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
      'roles', p.polroles, 'using', pg_get_expr(p.polqual, p.polrelid),
      'check', pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname), '[]'::jsonb)
    INTO policies FROM pg_policy p WHERE p.polrelid = to_regclass(format('public.%I', saved.relation_name));
    IF guard <> saved.guard_hash OR policies <> saved.original_policies THEN
      RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_ROLLBACK_POLICY_DRIFT';
    END IF;
    live := pg_get_viewdef(to_regclass(format('sector_workspace.%I', saved.relation_name)), true);
    IF live = saved.original_view THEN CONTINUE; END IF;
    IF live <> saved.optimized_view THEN
      RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_ROLLBACK_VIEW_DRIFT';
    END IF;
    EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH (security_barrier=true,security_invoker=true) AS %s', saved.relation_name, saved.original_view);
  END LOOP;
END;
$restore$;
