-- Keep the exact authorized set while separating mutually exclusive selected
-- and unselected workspace paths. The existing covering ownership index can
-- serve selected reads without fetching the ownership heap for every identity.
-- No policy, grant, actor cache, trigger or production row is changed.
DO $migration$
DECLARE definition text:=pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true);
BEGIN
 IF NOT coalesce((SELECT v.relkind='v' AND pg_get_userbyid(v.relowner)='postgres' AND v.relacl::text='{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}' AND v.reloptions=ARRAY['security_barrier=true','security_invoker=false']::text[] FROM pg_class v WHERE v.oid='private.ws_authorized_ownership_v2'::regclass),false) THEN
  RAISE EXCEPTION 'WORKSPACE_OWNED_READ_METADATA_DRIFT';
 END IF;
 IF md5(definition)='24afd3e8c462486e3238c284a36619f8' THEN RETURN; END IF;
 IF md5(definition)<>'23cdd7e8ac3e9c39ff938e3f2f63da5e' THEN RAISE EXCEPTION 'WORKSPACE_OWNED_READ_SOURCE_DRIFT'; END IF;
 EXECUTE $view$CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2
 WITH(security_barrier=true,security_invoker=false) AS
WITH context AS MATERIALIZED (
         SELECT private.ws_requested_sector() AS selected,
            auth.uid() AS actor,
            auth.role() AS request_role,
            (EXISTS ( SELECT 1
                   FROM profiles p
                  WHERE p.id = auth.uid() AND p.active IS TRUE)) AS actor_active,
            private.sector_is_admin() AS is_admin
        ), readable_sectors AS MATERIALIZED (
         SELECT s.id
           FROM sectors s
          WHERE private.sector_can_read(s.id)
        )
 SELECT w.relation_name,w.resource_id FROM context c JOIN private.ws_ownership w ON w.sector_id=c.selected
 WHERE c.selected IS NOT NULL AND w.relation_name = ANY (ARRAY['production_entries'::text,'production_pieces'::text,'production_stage_readings'::text,'production_collection_events'::text,'production_lots'::text,'alert_logs'::text]) AND (c.request_role='service_role'::text OR (c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL) OR (c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR w.sector_id IN (SELECT id FROM readable_sectors))))
 UNION ALL
 SELECT w.relation_name,w.resource_id FROM context c CROSS JOIN private.ws_ownership w
 WHERE c.selected IS NULL AND w.relation_name = ANY (ARRAY['production_entries'::text,'production_pieces'::text,'production_stage_readings'::text,'production_collection_events'::text,'production_lots'::text,'alert_logs'::text]) AND (c.request_role='service_role'::text OR (c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL) OR (c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR w.sector_id IN (SELECT id FROM readable_sectors))))$view$;
 IF md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true))<>'24afd3e8c462486e3238c284a36619f8' THEN
  RAISE EXCEPTION 'WORKSPACE_OWNED_READ_PATCH_INCOMPLETE';
 END IF;
END $migration$;

