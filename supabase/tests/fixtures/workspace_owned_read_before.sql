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
 SELECT w.relation_name,
    w.resource_id
   FROM private.ws_ownership w
     CROSS JOIN context c
  WHERE (w.relation_name = ANY (ARRAY['production_entries'::text, 'production_pieces'::text, 'production_stage_readings'::text, 'production_collection_events'::text, 'production_lots'::text, 'alert_logs'::text])) AND (c.selected IS NULL OR w.sector_id = c.selected) AND (c.request_role = 'service_role'::text OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR (w.sector_id IN ( SELECT readable_sectors.id
           FROM readable_sectors))));

