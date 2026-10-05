-- Read-only RPC optimization. No policies, grants, views, tables or collection writes change.
-- Source fingerprints prevent overwriting a concurrent sector/accounting release.
DO $migration$
DECLARE base_definition text; route_definition text; accounting_query text; revised text;
BEGIN
 base_definition := pg_get_functiondef('public.get_general_lot_tracking_base(uuid,integer)'::regprocedure);
 route_definition := pg_get_functiondef('public.get_lot_route_metrics_bundle_v1(uuid)'::regprocedure);
 IF md5(base_definition) <> 'f39a8459c8b4b3ba7b5c7962481c5cef'
    OR md5(route_definition) <> '33f511eaea4eb9039ac82329ad4c4f28'
    OR md5(pg_get_functiondef('public.production_piece_accounting_for_scope(uuid,uuid)'::regprocedure)) <> 'c2af084bad408244ccfdc2f9ab85a722' THEN
   RAISE EXCEPTION 'TRACKING_READ_SOURCE_CHANGED: rebase before applying';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN (
   'public.get_general_lot_tracking_base(uuid,integer)'::regprocedure,
   'public.get_lot_route_metrics_bundle_v1(uuid)'::regprocedure
 ) AND (prosecdef OR proconfig IS DISTINCT FROM ARRAY['search_path=""'])) THEN
   RAISE EXCEPTION 'TRACKING_READ_INVOKER_CONTRACT_CHANGED';
 END IF;

 -- Bind the batch directly at the indexed piece scan, before the CTE join.
 revised := replace(base_definition,
   $old$where lower(coalesce(p.status, '')) not in ('cancelled', 'canceled', 'replaced')$old$,
   $new$where ($1 is null or p.pcp_import_batch_id = $1)
    and lower(coalesce(p.status, '')) not in ('cancelled', 'canceled', 'replaced')$new$);
 IF revised=base_definition THEN RAISE EXCEPTION 'TRACKING_READ_BATCH_BINDING_MISSING'; END IF;
 EXECUTE revised;

 -- Reuse one authorized piece snapshot for roots and route fields. The exact
 -- existing replacement chain (including pending orders, latest ordering,
 -- cycles and depth limit) is retained; effective replacements still read
 -- through the original sector view, including replacements in another batch.
 accounting_query := split_part(pg_get_functiondef(
   'public.production_piece_accounting_for_scope(uuid,uuid)'::regprocedure), '$bound_scope$', 2);
 accounting_query := regexp_replace(accounting_query, ';[[:space:]]*$', '');
 accounting_query := replace(accounting_query, 'sector_workspace.production_pieces piece', 'authorized_piece_scope piece');
 accounting_query := replace(accounting_query, '$1', 'p_batch_id');
 accounting_query := replace(accounting_query, '$2', 'NULL::uuid');
 accounting_query := replace(accounting_query,
   $old$SELECT root.id FROM roots root WHERE EXISTS (
    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
  )$old$,
   $new$SELECT DISTINCT root.id
  FROM roots root
  JOIN authorized_replacement_scope replacement ON replacement.original_piece_id=root.id$new$);
 IF accounting_query NOT LIKE '%JOIN authorized_replacement_scope replacement%' THEN
   RAISE EXCEPTION 'TRACKING_READ_REPLACEMENT_SCOPE_MISSING';
 END IF;
 revised := replace(route_definition, 'WITH authorized_rows as materialized (',
   $prefix$WITH authorized_piece_scope as materialized (
  select piece.* from sector_workspace.production_pieces piece
  where piece.pcp_import_batch_id = p_batch_id
),
authorized_replacement_scope as materialized (
  SELECT replacement.* FROM sector_workspace.replacement_orders replacement
  WHERE replacement.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),
authorized_accounting as materialized (
$prefix$ || accounting_query || $suffix$
),
authorized_rows as materialized ($suffix$);
 revised := replace(revised,
   'public.production_piece_accounting_for_scope(p_batch_id, NULL::uuid) accounting',
   'authorized_accounting accounting');
 revised := replace(revised, 'join sector_workspace.production_pieces root',
   'join authorized_piece_scope root');
 IF revised=route_definition OR revised LIKE '%production_piece_accounting_for_scope(p_batch_id,%' THEN
   RAISE EXCEPTION 'TRACKING_READ_REUSE_MISSING';
 END IF;
 EXECUTE revised;
END;
$migration$;

