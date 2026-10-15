-- Prototype: keep the authorized ownership relation visible to the planner.
CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2
WITH (security_barrier=true,security_invoker=false) AS
WITH context AS MATERIALIZED (
 SELECT private.ws_requested_sector() AS selected,auth.uid() AS actor,auth.role() AS request_role,
   EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE) AS actor_active,
   private.sector_is_admin() AS is_admin
), readable_sectors AS MATERIALIZED (
 SELECT s.id FROM public.sectors s WHERE private.sector_can_read(s.id)
)
SELECT w.relation_name,w.resource_id
FROM private.ws_ownership w CROSS JOIN context c
WHERE w.relation_name=ANY(ARRAY['production_entries','production_pieces','production_stage_readings',
 'production_collection_events','production_lots','alert_logs'])
AND (c.selected IS NULL OR w.sector_id=c.selected)
AND (
 c.request_role='service_role'
 OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL
 OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR w.sector_id IN(SELECT id FROM readable_sectors))
);
REVOKE ALL ON private.ws_authorized_ownership_v2 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.ws_authorized_ownership_v2 TO authenticated,service_role;
-- Evaluate legacy inference only for rows without an ownership record.
CREATE OR REPLACE VIEW private.ws_authorized_unowned_v2
WITH(security_barrier=true,security_invoker=false) AS
SELECT 'production_entries'::text AS relation_name,r.id AS resource_id FROM public.production_entries r WHERE CASE WHEN EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_entries' AND w.resource_id=r.id::text) THEN false ELSE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_entries',to_jsonb(r)) END
UNION ALL
SELECT 'production_pieces'::text AS relation_name,r.id AS resource_id FROM public.production_pieces r WHERE CASE WHEN EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_pieces' AND w.resource_id=r.id::text) THEN false ELSE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(r)) END
UNION ALL
SELECT 'production_stage_readings'::text AS relation_name,r.id AS resource_id FROM public.production_stage_readings r WHERE CASE WHEN EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_stage_readings' AND w.resource_id=r.id::text) THEN false ELSE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_stage_readings',to_jsonb(r)) END
UNION ALL
SELECT 'production_collection_events'::text AS relation_name,r.id AS resource_id FROM public.production_collection_events r WHERE CASE WHEN EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_collection_events' AND w.resource_id=r.id::text) THEN false ELSE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_collection_events',to_jsonb(r)) END
UNION ALL
SELECT 'production_lots'::text AS relation_name,r.id AS resource_id FROM public.production_lots r WHERE CASE WHEN EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_lots' AND w.resource_id=r.id::text) THEN false ELSE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_lots',to_jsonb(r)) END
UNION ALL
SELECT 'alert_logs'::text AS relation_name,r.id AS resource_id FROM public.alert_logs r WHERE CASE WHEN EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='alert_logs' AND w.resource_id=r.id::text) THEN false ELSE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'alert_logs',to_jsonb(r)) END;
REVOKE ALL ON private.ws_authorized_unowned_v2 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.ws_authorized_unowned_v2 TO authenticated,service_role;
CREATE TABLE IF NOT EXISTS private.ws_relational_read_rollback_v2(
 relation_name text PRIMARY KEY,policy_qual text NOT NULL,view_definition text NOT NULL,
 optimized_policy text,optimized_view text
);
ALTER TABLE private.ws_relational_read_rollback_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_relational_read_rollback_v2 FROM PUBLIC,anon,authenticated,service_role;
DO $upgrade$
DECLARE relation text; old_policy text; old_view text; next_policy text; next_view text; saved record;
BEGIN
 FOREACH relation IN ARRAY ARRAY['production_entries','production_pieces','production_stage_readings',
 'production_collection_events','production_lots','alert_logs'] LOOP
  IF to_regclass(format('public.%I',relation)) IS NULL THEN CONTINUE; END IF;
  SELECT pg_get_expr(p.polqual,p.polrelid) INTO old_policy FROM pg_policy p
   WHERE p.polrelid=to_regclass(format('public.%I',relation)) AND p.polname='workspace_selected_read'
   AND p.polcmd='r' AND NOT p.polpermissive;
  SELECT pg_get_viewdef(to_regclass(format('sector_workspace.%I',relation)),true) INTO old_view;
  IF old_policy IS NULL OR old_view IS NULL THEN RAISE EXCEPTION 'RELATIONAL_WORKSPACE_BOUNDARY_MISSING: %',relation; END IF;
  SELECT * INTO saved FROM private.ws_relational_read_rollback_v2 r WHERE r.relation_name=relation;
  IF FOUND AND old_policy=saved.optimized_policy AND old_view=saved.optimized_view THEN CONTINUE; END IF;
  IF FOUND AND (old_policy<>saved.policy_qual OR old_view<>saved.view_definition) THEN RAISE EXCEPTION 'RELATIONAL_WORKSPACE_BOUNDARY_DRIFT: %',relation; END IF;
  IF strpos(old_policy,'ws_readable_owned_ids_v1')=0 OR strpos(old_view,'ws_readable_owned_ids_v1')=0
   THEN RAISE EXCEPTION 'RELATIONAL_WORKSPACE_BASELINE_CHANGED: %',relation; END IF;
  INSERT INTO private.ws_relational_read_rollback_v2(relation_name,policy_qual,view_definition)
   VALUES(relation,old_policy,old_view) ON CONFLICT DO NOTHING;
  next_policy:=format('EXISTS(SELECT 1 FROM private.ws_authorized_ownership_v2 a WHERE a.relation_name=%L AND a.resource_id=%I.id::text) OR EXISTS(SELECT 1 FROM private.ws_authorized_unowned_v2 u WHERE u.relation_name=%L AND u.resource_id=%I.id)',relation,relation,relation,relation);
  next_view:=format('SELECT r.* FROM public.%I r WHERE EXISTS(SELECT 1 FROM private.ws_authorized_ownership_v2 a WHERE a.relation_name=%L AND a.resource_id=r.id::text) OR EXISTS(SELECT 1 FROM private.ws_authorized_unowned_v2 u WHERE u.relation_name=%L AND u.resource_id=r.id)',relation,relation,relation);
  EXECUTE format('ALTER POLICY workspace_selected_read ON public.%I USING(%s)',relation,next_policy);
  EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS %s',relation,next_view);
  UPDATE private.ws_relational_read_rollback_v2 r SET
    optimized_policy=(SELECT pg_get_expr(p.polqual,p.polrelid) FROM pg_policy p WHERE p.polrelid=to_regclass(format('public.%I',relation)) AND p.polname='workspace_selected_read'),
    optimized_view=pg_get_viewdef(to_regclass(format('sector_workspace.%I',relation)),true)
  WHERE r.relation_name=relation;
 END LOOP;
END; $upgrade$;
