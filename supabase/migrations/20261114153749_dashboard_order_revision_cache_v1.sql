-- Include order-only and sibling-lot manual entries in dashboard invalidation.
-- No production rows, public RPCs or permissions are changed.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
INSERT INTO private.function_definition_backups_v1(name,migration,definition)
SELECT 'private.dashboard_external_completion_revision_v1(uuid[])','20261114153749',
 pg_get_functiondef('private.dashboard_external_completion_revision_v1(uuid[])'::regprocedure)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION private.dashboard_external_completion_revision_v1(p_batches uuid[])
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT md5(concat_ws('|',
   private.consultation_revision_value_v2('authority','00000000-0000-0000-0000-000000000000'),
   private.consultation_projection_generation_v2(),
   (SELECT string_agg(p.oid::text||':'||p.xmin::text,'/' ORDER BY p.oid) FROM pg_proc p WHERE p.oid IN (
     to_regprocedure('private.dashboard_external_completion_manifest_v2(date,date)'),
     to_regprocedure('private.dashboard_external_completion_batch_v2(date,date,uuid)'),
     to_regprocedure('private.dashboard_external_completion_cached_v1(text,date,date,uuid)'),
     to_regprocedure('public.normalize_route_step_code(text)'),
     to_regprocedure('public.current_profile_readable_lot_ids()'),
     to_regprocedure('public.current_profile_has_global_cell_access()'),
     to_regprocedure('public.profile_can_access_cell(text)'),
     to_regprocedure('public.has_permission(text)'),
     to_regprocedure('private.sector_can_read(uuid)'),
     to_regprocedure('private.ws_matches_in_sector(uuid,text,jsonb)'),
     to_regprocedure('private.external_completion_snapshot_projection_v1(jsonb,boolean)'),
     to_regprocedure('private.refresh_external_completion_decision_projection_v1()'))),
   (SELECT string_agg(b::text||':'||private.consultation_revision_value_v2('general_lot',b)::text,'/' ORDER BY b)
      FROM unnest(coalesce(p_batches,'{}'::uuid[])) b),
   -- manual_entries matches an order across sibling lots, including entries
   -- with both lot_id and production_order_id. Use the same COALESCE as the
   -- dashboard candidate, not only the lot where the entry was recorded.
   'order-revisions-v1',
   (SELECT string_agg(o.order_id::text||':'||private.consultation_revision_value_v2('order',o.order_id)::text,'/' ORDER BY o.order_id)
    FROM (
      SELECT DISTINCT coalesce(l.production_order_id,l.order_id) AS order_id
      FROM public.production_lots l
      WHERE l.pcp_import_batch_id=ANY(coalesce(p_batches,'{}'::uuid[]))
        AND coalesce(l.production_order_id,l.order_id) IS NOT NULL
    ) o)))
$function$;
REVOKE ALL ON FUNCTION private.dashboard_external_completion_revision_v1(uuid[]) FROM PUBLIC;


COMMIT;
