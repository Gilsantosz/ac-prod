-- Avoid per-row JSON serialization for the existing headerless maintenance
-- contract. Selected service requests and all human requests keep the exact
-- original predicate. Public RLS policies, ownership and view ACLs are retained.
CREATE TABLE IF NOT EXISTS private.ws_projection_read_rollback_v1 (
  relation_name text PRIMARY KEY,
  original_view text NOT NULL,
  optimized_view text NOT NULL,
  original_policies jsonb NOT NULL,
  guard_hash text NOT NULL
);
ALTER TABLE private.ws_projection_read_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_projection_read_rollback_v1 FROM PUBLIC, anon, authenticated, service_role;

DO $upgrade$
DECLARE
  relation text;
  body text;
  revised text;
  predicate text;
  policies jsonb;
  saved record;
  guard text := md5(pg_get_functiondef('private.ws_matches_in_sector(uuid,text,jsonb)'::regprocedure));
  trusted text := $trusted$(SELECT private.ws_requested_sector()) IS NULL AND
    ((SELECT auth.role()) = 'service_role' OR
      (SELECT auth.role()) IS NULL AND (SELECT auth.uid()) IS NULL)$trusted$;
BEGIN
  -- This optimization depends on this precise, already-authorized contract.
  IF guard <> '4fb2b9d34beab8ef8debd73e879a36fe' THEN
    RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_GUARD_DRIFT';
  END IF;
  FOREACH relation IN ARRAY ARRAY['production_cell_active_contexts', 'production_cell_lot_states'] LOOP
    IF to_regclass(format('sector_workspace.%I', relation)) IS NULL THEN
      RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_VIEW_MISSING: %', relation;
    END IF;
    IF NOT (SELECT c.reloptions @> ARRAY['security_invoker=true', 'security_barrier=true']
            FROM pg_class c WHERE c.oid = to_regclass(format('sector_workspace.%I', relation))) THEN
      RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_OPTIONS_DRIFT';
    END IF;
    body := pg_get_viewdef(to_regclass(format('sector_workspace.%I', relation)), true);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
      'roles', p.polroles, 'using', pg_get_expr(p.polqual, p.polrelid),
      'check', pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname), '[]'::jsonb)
    INTO policies FROM pg_policy p WHERE p.polrelid = to_regclass(format('public.%I', relation));
    SELECT * INTO saved FROM private.ws_projection_read_rollback_v1 r WHERE r.relation_name = relation;
    IF FOUND THEN
      IF policies <> saved.original_policies OR guard <> saved.guard_hash THEN
        RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_POLICY_DRIFT';
      END IF;
      IF body = saved.optimized_view THEN CONTINUE; END IF;
      IF body <> saved.original_view THEN
        RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_VIEW_DRIFT';
      END IF;
    END IF;
    predicate := format('private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), %L::text, to_jsonb(r.*))', relation);
    IF strpos(body, predicate) = 0 THEN
      RAISE EXCEPTION 'WORKSPACE_PROJECTION_READ_BASELINE_CHANGED: %', relation;
    END IF;
    revised := replace(body, predicate, format('CASE WHEN %s THEN true ELSE %s END', trusted, predicate));
    INSERT INTO private.ws_projection_read_rollback_v1
      VALUES (relation, body, '', policies, guard) ON CONFLICT DO NOTHING;
    EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH (security_barrier=true,security_invoker=true) AS %s', relation, revised);
    UPDATE private.ws_projection_read_rollback_v1 r
      SET optimized_view = pg_get_viewdef(to_regclass(format('sector_workspace.%I', relation)), true)
      WHERE r.relation_name = relation;
  END LOOP;
END;
$upgrade$;
