-- Bound legacy pieces by the actual parent lots and avoid normalizing canonical
-- route arrays for every piece in an open consultation.
CREATE OR REPLACE FUNCTION private.consultation_route_state_v1(
  p_route text[], p_completed text[], p_blocked boolean, p_mode text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE PARALLEL SAFE
SET search_path TO pg_catalog
AS $route$
DECLARE
  canonical constant text[] := ARRAY[
    'cut','edge','drill','cnc','canal','maranello','portajoias','sorrento',
    'usi_especial','rasgo_freggio','joinery','separation','packaging','shipping'
  ];
  productive text[];
BEGIN
  IF p_blocked THEN RETURN 'blocked'; END IF;
  p_route := coalesce(p_route, '{}'::text[]);
  p_completed := coalesce(p_completed, '{}'::text[]);
  IF NOT (p_route <@ canonical) THEN
    p_route := ARRAY(SELECT private.consultation_step_v2(step) FROM unnest(p_route) AS source(step));
  END IF;
  productive := array_remove(array_remove(array_remove(array_remove(array_remove(
    p_route, 'separation'), 'packaging'), 'shipping'), ''), NULL);
  IF cardinality(productive) = 0 THEN RETURN 'unknown'; END IF;
  IF p_mode = 'extended' THEN productive := productive || ARRAY['separation','packaging']; END IF;
  IF productive <@ p_completed THEN RETURN 'completed'; END IF;
  IF NOT (p_completed <@ canonical) THEN
    p_completed := ARRAY(SELECT private.consultation_step_v2(step) FROM unnest(p_completed) AS source(step));
  END IF;
  RETURN CASE WHEN productive <@ p_completed THEN 'completed' ELSE 'pending' END;
END;
$route$;

CREATE OR REPLACE FUNCTION private.consultation_feature_query_v2(p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE base text:=$query$
 SELECT p.id,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity,c.is_replacement
 FROM public.production_pieces p JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
 WHERE __SCOPE__ AND p.is_active IS TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND p.id>=coalesce($3,'00000000-0000-0000-0000-000000000000'::uuid) AND ($3 IS NULL OR p.id>$3)
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
 AND ($5 IS NULL OR private.consultation_matches_v2(c.filter_body,c.categories,
  CASE WHEN $5->>'routeMode' IN ('required','extended') AND $5->>'status' NOT IN ('all','review')
       THEN private.consultation_route_state_v1(p.route_steps,p.completed_steps,p.is_blocked,$5->>'routeMode')
       ELSE c.state END,c.needs_review,$5))
 ORDER BY p.id LIMIT $4
$query$; direct text; legacy text; parents text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND p.lot_id=parent.id';
  parents:='SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=$2';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND p.lot_id=parent.id';
  parents:='SELECT l.id FROM public.production_lots l WHERE l.production_order_id=$2 OR (l.production_order_id IS NULL AND l.order_id=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 -- Read the authorized parents first. A missing-only page can be empty;
 -- searching a global NULL-parent index for a match becomes unbounded.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 'SELECT candidate.* FROM ('||parents||') parent CROSS JOIN LATERAL ('||
 replace(base,'__SCOPE__',legacy)||') candidate ORDER BY candidate.id LIMIT $4) legacy_rows ORDER BY 1 LIMIT $4';
END $function$;
