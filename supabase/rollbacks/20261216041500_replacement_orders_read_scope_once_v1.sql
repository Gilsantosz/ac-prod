BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback_replacement_scope$
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 IF (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='sector_read_boundary') IS DISTINCT FROM 'bd65d0a031b6ceb71c7ff64af9634ff9'
 OR (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='replacement_orders_scoped_select') IS DISTINCT FROM '5c45643ae5a9787793344ff2be2aa1ab'
 THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_ROLLBACK_DRIFT'; END IF;
 ALTER POLICY sector_read_boundary ON public.replacement_orders USING (
  (NOT (SELECT private.sector_access_is_enforced())) OR (SELECT private.sector_is_admin())
  OR lower(regexp_replace(btrim(origin_cell_name),'\s+',' ','g')) IN (SELECT private.sector_readable_cell_keys())
  OR (nullif(btrim(origin_cell_name),'') IS NULL
   AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'replacement_orders',to_jsonb(replacement_orders.*))));
 ALTER POLICY replacement_orders_scoped_select ON public.replacement_orders USING (
  (public.has_permission('view_replacements') OR public.has_permission('manage_replacements') OR public.has_permission('approve_replacements')
   OR public.has_permission('view_quality') OR public.has_permission('manage_quality'))
  AND (origin_cell_name IS NULL OR public.profile_can_access_cell(origin_cell_name)));
 IF (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='sector_read_boundary') IS DISTINCT FROM 'd74701ae63c475982d84f2661b6a4f4a'
 OR (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='replacement_orders_scoped_select') IS DISTINCT FROM 'db58d2151b996129d055afd26e5965ad'
 THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
END $rollback_replacement_scope$;
COMMIT;
