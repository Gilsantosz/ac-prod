-- Consulta de Peças. O roteiro importado tem etapas operacionais acrescentadas
-- no PCP. A projeção de leitura distingue a produção das etapas complementares.
-- Os filtros anteriores conservam o estado que já recebiam.
CREATE OR REPLACE FUNCTION private.consultation_route_state_v1(
  p_route text[], p_completed text[], p_blocked boolean, p_mode text
)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path TO pg_catalog
AS $route$
  WITH productive AS (
    SELECT ARRAY(
      SELECT DISTINCT normalized.step
      FROM unnest(p_route) AS raw(step)
      CROSS JOIN LATERAL (SELECT private.consultation_step_v2(raw.step)) AS normalized(step)
      WHERE normalized.step NOT IN ('', 'separation', 'packaging', 'shipping')
    ) AS steps
  ), recorded AS (
    SELECT ARRAY(SELECT private.consultation_step_v2(step) FROM unnest(p_completed) AS source(step)) AS steps
  )
  SELECT CASE
    WHEN p_blocked THEN 'blocked'
    WHEN cardinality(productive.steps) = 0 THEN 'unknown'
    WHEN NOT productive.steps <@ recorded.steps THEN 'pending'
    WHEN p_mode = 'extended' AND NOT ARRAY['separation', 'packaging'] <@ recorded.steps THEN 'pending'
    ELSE 'completed'
  END
  FROM productive CROSS JOIN recorded;
$route$;

REVOKE ALL ON FUNCTION private.consultation_route_state_v1(text[],text[],boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.consultation_route_state_v1(text[],text[],boolean,text) TO authenticated, service_role;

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
$query$; direct text; legacy text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=$2)';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND coalesce(l.production_order_id,l.order_id)=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 replace(base,'__SCOPE__',legacy)||') legacy_rows ORDER BY 1 LIMIT $4';
END $function$;
