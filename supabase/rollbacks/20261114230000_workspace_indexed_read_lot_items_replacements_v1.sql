-- Restaura as views de posse (seis tabelas), as políticas de production_lot_items
-- e replacement_orders com ws_matches_in_sector, e as constantes da prova.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
DO $current$
BEGIN
 PERFORM set_config('migration.old_owned_md5', md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass)), true);
 PERFORM set_config('migration.old_unowned_md5', md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass)), true);
END $current$;
ALTER POLICY workspace_selected_read ON public.production_lot_items USING (
private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_lot_items'::text, to_jsonb(production_lot_items.*)));
ALTER POLICY workspace_selected_read ON public.replacement_orders USING (
private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'replacement_orders'::text, to_jsonb(replacement_orders.*)));
CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2
 WITH (security_barrier=true, security_invoker=false) AS
 WITH context AS MATERIALIZED (
         SELECT private.ws_requested_sector() AS selected,
            private.file_job_actor_v1() AS actor,
            auth.role() AS request_role,
            (EXISTS ( SELECT 1
                   FROM public.profiles p
                  WHERE p.id = private.file_job_actor_v1() AND p.active IS TRUE)) AS actor_active,
            private.sector_is_admin() AS is_admin
        ), readable_sectors AS MATERIALIZED (
         SELECT s.id
           FROM public.sectors s
          WHERE private.sector_can_read(s.id)
        )
 SELECT w.relation_name,
    w.resource_id
   FROM context c
     JOIN private.ws_ownership w ON w.sector_id = c.selected
  WHERE c.selected IS NOT NULL AND (w.relation_name = ANY (ARRAY['production_entries'::text, 'production_pieces'::text, 'production_stage_readings'::text, 'production_collection_events'::text, 'production_lots'::text, 'alert_logs'::text])) AND (c.request_role = 'service_role'::text OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR (w.sector_id IN ( SELECT readable_sectors.id
           FROM readable_sectors))))
UNION ALL
 SELECT w.relation_name,
    w.resource_id
   FROM context c
     CROSS JOIN private.ws_ownership w
  WHERE c.selected IS NULL AND (w.relation_name = ANY (ARRAY['production_entries'::text, 'production_pieces'::text, 'production_stage_readings'::text, 'production_collection_events'::text, 'production_lots'::text, 'alert_logs'::text])) AND (c.request_role = 'service_role'::text OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR (w.sector_id IN ( SELECT readable_sectors.id
           FROM readable_sectors))));

CREATE OR REPLACE VIEW private.ws_authorized_unowned_v2
 WITH (security_barrier=true, security_invoker=false) AS
 SELECT 'production_entries'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_entries r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_entries'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_entries'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_pieces'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_pieces r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_pieces'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_pieces'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_stage_readings'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_stage_readings r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_stage_readings'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_stage_readings'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_collection_events'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_collection_events r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_collection_events'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_collection_events'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_lots'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_lots r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_lots'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_lots'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'alert_logs'::text AS relation_name,
    r.id AS resource_id
   FROM public.alert_logs r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'alert_logs'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'alert_logs'::text, to_jsonb(r.*))
        END;

DO $proof$
DECLARE pairs text[] := ARRAY[
  'private.ws_authorized_ownership_v2', current_setting('migration.old_owned_md5'),
  'private.ws_authorized_unowned_v2', current_setting('migration.old_unowned_md5')];
 proof text; definition text; old_md5 text; new_md5 text; i integer;
BEGIN
 SELECT prosrc INTO proof FROM pg_proc WHERE oid = to_regprocedure('private.consultation_piece_workspace_proven_v2()');
 IF proof IS NULL THEN RETURN; END IF;
 definition := pg_get_functiondef('private.consultation_piece_workspace_proven_v2()'::regprocedure);
 FOR i IN 1..2 LOOP
  old_md5 := pairs[i*2];
  new_md5 := md5(pg_get_viewdef(pairs[i*2-1]::regclass));
  CONTINUE WHEN old_md5 = new_md5 OR strpos(proof, new_md5) > 0;
  IF (length(proof) - length(replace(proof, old_md5, ''))) / 32 <> 1 THEN
   RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_PROOF_DRIFT: %', pairs[i*2-1];
  END IF;
  definition := replace(definition, old_md5, new_md5);
  proof := replace(proof, old_md5, new_md5);
 END LOOP;
 IF definition <> pg_get_functiondef('private.consultation_piece_workspace_proven_v2()'::regprocedure) THEN
  EXECUTE definition;
 END IF;
END $proof$;

DO $state$
DECLARE owned text := md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass));
 unowned text := md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass));
 li text := (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy WHERE polname = 'workspace_selected_read' AND polrelid = 'public.production_lot_items'::regclass);
 ro text := (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy WHERE polname = 'workspace_selected_read' AND polrelid = 'public.replacement_orders'::regclass);
BEGIN
 IF owned <> '8efa08ac8e8859a4cfe16c69e08c3bd7' OR unowned <> '6f3e3c496d3cd6bf1d89d2953c283bf7' OR li <> '1baad9fd81516864766210fc727e849f' OR ro <> '6b3fe6267dfef082db8a16734c88bf6e' THEN
  RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_SOURCE_DRIFT: owned=% unowned=% lot_items=% replacements=%', owned, unowned, li, ro;
 END IF;
END $state$;
COMMIT;
