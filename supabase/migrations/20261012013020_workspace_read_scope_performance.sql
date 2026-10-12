-- Precompute authorized ownership once per statement. Existing cell policies,
-- write guards and the legacy inference path remain authoritative.
CREATE OR REPLACE FUNCTION private.ws_readable_owned_ids_v1(selected uuid, p_relation text)
RETURNS SETOF text LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $fn$
DECLARE actor uuid := auth.uid(); request_role text := auth.role(); unrestricted boolean;
BEGIN
  IF p_relation <> ALL(ARRAY['production_entries','production_pieces','production_stage_readings',
    'production_collection_events','production_lots','alert_logs']) THEN RETURN; END IF;
  unrestricted := request_role = 'service_role'
    OR (request_role IS NULL AND actor IS NULL AND selected IS NULL);
  IF NOT coalesce(unrestricted, false) THEN
    IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND active IS TRUE) THEN RETURN; END IF;
    unrestricted := private.sector_is_admin();
  END IF;
  IF unrestricted THEN
    RETURN QUERY SELECT w.resource_id FROM private.ws_ownership w
      WHERE w.relation_name=p_relation AND (selected IS NULL OR w.sector_id=selected);
  ELSE
    RETURN QUERY SELECT w.resource_id FROM private.ws_ownership w
      WHERE w.relation_name=p_relation AND (selected IS NULL OR w.sector_id=selected)
      AND w.sector_id IN (SELECT s.id FROM public.sectors s WHERE private.sector_can_read(s.id));
  END IF;
END; $fn$;

CREATE OR REPLACE FUNCTION private.ws_unowned_matches_in_sector_v1(selected uuid, p_relation text, p_row jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $fn$
BEGIN
  -- Owned but unauthorized rows must not fall through to cell/parent inference.
  IF EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name=p_relation AND w.resource_id=p_row->>'id') THEN RETURN false; END IF;
  RETURN private.ws_matches_in_sector(selected,p_relation,p_row);
END; $fn$;
REVOKE ALL ON FUNCTION private.ws_readable_owned_ids_v1(uuid,text),
  private.ws_unowned_matches_in_sector_v1(uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.ws_readable_owned_ids_v1(uuid,text),
  private.ws_unowned_matches_in_sector_v1(uuid,text,jsonb) TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS private.ws_read_performance_rollback_v1(
  relation_name text PRIMARY KEY, policy_qual text NOT NULL, view_definition text NOT NULL,
  optimized_policy text, optimized_view text
);
ALTER TABLE private.ws_read_performance_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_read_performance_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;

DO $upgrade$
<<read_upgrade>>
DECLARE v_relation text; old_policy text; old_view text; next_policy text; next_view text; snapshot record;
BEGIN
  FOREACH v_relation IN ARRAY ARRAY['production_entries','production_pieces','production_stage_readings',
    'production_collection_events','production_lots','alert_logs'] LOOP
    -- Small isolated fixtures may omit a relation; an installed relation must
    -- have both boundaries, rather than silently publishing a partial upgrade.
    IF to_regclass(format('public.%I',v_relation)) IS NULL THEN CONTINUE; END IF;
    SELECT pg_get_expr(p.polqual,p.polrelid) INTO old_policy FROM pg_policy p
      WHERE p.polrelid=to_regclass(format('public.%I',v_relation)) AND p.polname='workspace_selected_read'
      AND p.polcmd='r' AND NOT p.polpermissive;
    SELECT pg_get_viewdef(to_regclass(format('sector_workspace.%I',v_relation)),true) INTO old_view;
    IF old_policy IS NULL OR old_view IS NULL THEN RAISE EXCEPTION 'WORKSPACE_READ_BOUNDARY_MISSING: %',v_relation; END IF;
    SELECT * INTO snapshot FROM private.ws_read_performance_rollback_v1 r WHERE r.relation_name=v_relation;
    IF FOUND AND old_policy=snapshot.optimized_policy AND old_view=snapshot.optimized_view THEN CONTINUE; END IF;
    IF FOUND AND (old_policy<>snapshot.policy_qual OR old_view<>snapshot.view_definition) THEN
      RAISE EXCEPTION 'WORKSPACE_READ_BOUNDARY_DRIFT: %',v_relation;
    END IF;
    IF strpos(old_policy,'private.ws_matches_in_sector(')<>1
      OR strpos(old_view,'private.ws_matches_in_sector(')=0 THEN
      RAISE EXCEPTION 'WORKSPACE_READ_BOUNDARY_UNEXPECTED: %',v_relation;
    END IF;
    INSERT INTO private.ws_read_performance_rollback_v1(relation_name,policy_qual,view_definition)
      VALUES(v_relation,old_policy,old_view) ON CONFLICT DO NOTHING;
    next_policy:=format('(id::text IN (SELECT private.ws_readable_owned_ids_v1((SELECT private.ws_requested_sector()),%L))) OR private.ws_unowned_matches_in_sector_v1((SELECT private.ws_requested_sector()),%L,to_jsonb(%I))',v_relation,v_relation,v_relation);
    next_view:=format('SELECT r.* FROM public.%I r WHERE (r.id::text IN (SELECT private.ws_readable_owned_ids_v1((SELECT private.ws_requested_sector()),%L))) OR private.ws_unowned_matches_in_sector_v1((SELECT private.ws_requested_sector()),%L,to_jsonb(r))',v_relation,v_relation,v_relation);
    EXECUTE format('ALTER POLICY workspace_selected_read ON public.%I USING (%s)',v_relation,next_policy);
    EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH (security_barrier=true,security_invoker=true) AS %s',v_relation,next_view);
    UPDATE private.ws_read_performance_rollback_v1 r SET
      optimized_policy=(SELECT pg_get_expr(p.polqual,p.polrelid) FROM pg_policy p WHERE p.polrelid=to_regclass(format('public.%I',v_relation)) AND p.polname='workspace_selected_read'),
      optimized_view=pg_get_viewdef(to_regclass(format('sector_workspace.%I',v_relation)),true)
      WHERE r.relation_name=v_relation;
  END LOOP;
END; $upgrade$;
