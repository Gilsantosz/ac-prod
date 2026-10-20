CREATE VIEW private.ws_authorized_unowned_v2 WITH(security_barrier=true,security_invoker=false) AS SELECT 'alert_logs'::text relation_name,t.id resource_id FROM private.test_unowned_alerts t WHERE private.sector_can_read(t.sector_id) AND(private.ws_requested_sector() IS NULL OR t.sector_id=private.ws_requested_sector());

create or replace view private.ws_authorized_ownership_v2 with(security_barrier=true,security_invoker=false) as  WITH context AS MATERIALIZED (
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
 SELECT w.relation_name,
    w.resource_id
   FROM private.ws_ownership w
     CROSS JOIN context c
  WHERE (w.relation_name = ANY (ARRAY['production_entries'::text, 'production_pieces'::text, 'production_stage_readings'::text, 'production_collection_events'::text, 'production_lots'::text, 'alert_logs'::text])) AND (c.selected IS NULL OR w.sector_id = c.selected) AND (c.request_role = 'service_role'::text OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR (w.sector_id IN ( SELECT readable_sectors.id
           FROM readable_sectors))));

create or replace view sector_workspace.alert_logs with(security_barrier=true,security_invoker=true) as  SELECT id,
    rule_id,
    message,
    triggered_at,
    resolved,
    resolved_by,
    cell,
    severity,
    resolved_at,
    metadata,
    date,
    signature,
    source,
    condition_active,
    first_triggered_at,
    last_detected_at,
    occurrence_count,
    resolution_source,
    resolution_note,
    created_at,
    updated_at,
    created_by
   FROM alert_logs r
  WHERE
        CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'alert_logs'::text AND a.resource_id = r.id::text)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'alert_logs'::text AND u.resource_id = r.id))
        END;
