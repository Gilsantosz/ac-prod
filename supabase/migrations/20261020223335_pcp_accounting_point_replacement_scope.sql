-- Bound replacement-order existence checks only for a selected batch or lot.
-- Both NULL arguments retain the original SQL and its global planning options.
-- No data, ownership, RLS, view, grant or replacement-chain rule is changed.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $accounting_point$
DECLARE
  identity regprocedure := to_regprocedure('public.production_piece_accounting_for_scope(uuid,uuid)');
  proc pg_catalog.pg_proc%ROWTYPE;
  source text;
  before_metadata jsonb;
  target_body text := $target_body$DECLARE
  v_scope_sql text := $bound_scope$ WITH RECURSIVE roots AS MATERIALIZED (
  SELECT piece.id FROM sector_workspace.production_pieces piece
  WHERE COALESCE(piece.is_replacement,false) IS FALSE
    AND ($1 IS NULL OR piece.pcp_import_batch_id=$1)
    AND ($2 IS NULL OR piece.lot_id=$2)
), roots_with_orders AS MATERIALIZED (
  -- Only exceptional roots need chain traversal. The EXISTS observes the
  -- same invoker/RLS snapshot as every subsequent replacement lookup.
  SELECT root.id FROM roots root WHERE EXISTS (
    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
  )
), replacement_chain AS (
         SELECT piece.id AS root_piece_id,
            piece.id AS leaf_piece_id,
            NULL::text AS incoming_order_status,
            ARRAY[piece.id] AS visited_piece_ids,
            0 AS replacement_depth
           FROM roots_with_orders piece
        UNION ALL
         SELECT chain.root_piece_id,
            next_order.replacement_piece_id,
            next_order.status,
            chain.visited_piece_ids || next_order.replacement_piece_id,
            chain.replacement_depth + 1
           FROM replacement_chain chain
             JOIN LATERAL ( SELECT replacement.replacement_piece_id,
                    replacement.status
                   FROM sector_workspace.replacement_orders replacement
                  WHERE replacement.original_piece_id = chain.leaf_piece_id AND replacement.status <> 'cancelled'::text AND replacement.replacement_piece_id IS NOT NULL
                  ORDER BY (COALESCE(replacement.updated_at, replacement.created_at)) DESC, replacement.id DESC
                 LIMIT 1) next_order ON true
          WHERE chain.replacement_depth < 16 AND NOT (next_order.replacement_piece_id = ANY (chain.visited_piece_ids))
        ), latest_leaf AS (
         SELECT DISTINCT ON (chain.root_piece_id) chain.root_piece_id,
            chain.leaf_piece_id,
            chain.incoming_order_status,
            chain.replacement_depth
           FROM replacement_chain chain
          ORDER BY chain.root_piece_id, chain.replacement_depth DESC
        ), resolved AS (
         SELECT leaf.root_piece_id,
            leaf.leaf_piece_id,
            leaf.incoming_order_status,
            leaf.replacement_depth,
            pending_order.id AS pending_order_id,
            pending_order.status AS pending_order_status
           FROM latest_leaf leaf
             LEFT JOIN LATERAL ( SELECT replacement.id,
                    replacement.status
                   FROM sector_workspace.replacement_orders replacement
                  WHERE replacement.original_piece_id = leaf.leaf_piece_id AND (replacement.status = ANY (ARRAY['requested'::text, 'under_review'::text, 'approved'::text, 'released'::text, 'in_production'::text])) AND replacement.replacement_piece_id IS NULL
                  ORDER BY replacement.created_at DESC, replacement.id DESC
                 LIMIT 1) pending_order ON true
        )
 SELECT root_piece_id,
    leaf_piece_id,
        CASE
            WHEN pending_order_id IS NULL THEN leaf_piece_id
            ELSE NULL::uuid
        END AS effective_piece_id,
    pending_order_id AS open_replacement_id,
    COALESCE(pending_order_status, incoming_order_status) AS open_replacement_status,
    pending_order_id IS NOT NULL OR COALESCE(incoming_order_status, 'completed'::text) <> 'completed'::text AS replacement_pending,
    replacement_depth
   FROM resolved
UNION ALL
SELECT root.id,root.id,root.id,NULL::uuid,NULL::text,false,0
FROM roots root WHERE NOT EXISTS (
  SELECT 1 FROM roots_with_orders exceptional WHERE exceptional.id=root.id
);$bound_scope$;
BEGIN
  -- Preserve the original global plan. Scoped imports/lots require a bounded
  -- EXISTS so unrelated replacement orders do not repeat workspace checks.
  -- The same invoker views, predicates and bound parameters remain in use.
  IF p_batch_id IS NOT NULL OR p_lot_id IS NOT NULL THEN
    v_scope_sql := pg_catalog.replace(v_scope_sql,
      $point_before$    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
$point_before$,
      $point_after$    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
    OFFSET 0
$point_after$);
  END IF;
  RETURN QUERY EXECUTE v_scope_sql USING p_batch_id, p_lot_id;
END;
$target_body$;
BEGIN
  IF identity IS NULL THEN RAISE EXCEPTION 'PCP_ACCOUNTING_POINT_FUNCTION_MISSING'; END IF;
  SELECT * INTO STRICT proc FROM pg_catalog.pg_proc WHERE oid=identity;
  IF proc.proowner <> 'postgres'::regrole
     OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'
     OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']::text[]
     OR proc.provolatile <> 's' OR proc.prosecdef OR proc.proisstrict
     OR proc.proparallel <> 'u' OR NOT proc.proretset OR proc.prokind <> 'f'
     OR proc.prolang <> (SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql') THEN
    RAISE EXCEPTION 'PCP_ACCOUNTING_POINT_METADATA_DRIFT';
  END IF;
  IF md5(proc.prosrc)='121f2a7a61c61132af22dd880a825ae2' THEN RETURN; END IF;
  IF md5(proc.prosrc)<>'8b21ea0517019f9df56ae02ea75bb3cf' THEN
    RAISE EXCEPTION 'PCP_ACCOUNTING_POINT_SOURCE_DRIFT';
  END IF;
  IF md5(target_body)<>'121f2a7a61c61132af22dd880a825ae2' THEN
    RAISE EXCEPTION 'PCP_ACCOUNTING_POINT_TARGET_DRIFT';
  END IF;
  SELECT to_jsonb(p)-'prosrc' INTO before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=identity;
  source := pg_get_functiondef(identity);
  IF strpos(source,'$function$'||proc.prosrc||'$function$')=0 THEN
    RAISE EXCEPTION 'PCP_ACCOUNTING_POINT_DEFINITION_DRIFT';
  END IF;
  source := pg_catalog.replace(source,'$function$'||proc.prosrc||'$function$',
    '$function$'||target_body||'$function$');
  EXECUTE source;
  IF (SELECT md5(p.prosrc) IS DISTINCT FROM '121f2a7a61c61132af22dd880a825ae2' OR
      (to_jsonb(p)-'prosrc') IS DISTINCT FROM before_metadata
      FROM pg_catalog.pg_proc p WHERE p.oid=identity) THEN
    RAISE EXCEPTION 'PCP_ACCOUNTING_POINT_MIGRATION_VERIFICATION_FAILED';
  END IF;
END;
$accounting_point$;
COMMIT;
