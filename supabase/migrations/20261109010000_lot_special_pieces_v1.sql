-- Peças especiais por pedido na Integridade do Lote.
-- Usa a mesma classificação da Consulta (cache private.consultation_piece_features_v2)
-- e o mesmo recorte de setor do acompanhamento (sector_workspace.production_pieces).
CREATE OR REPLACE FUNCTION public.get_lot_special_pieces_v1(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
BEGIN
 PERFORM private.assert_sector_global_read();
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'LOT_SPECIAL_PIECES_INVALID_BATCH' USING ERRCODE = '22023'; END IF;
 RETURN (
  WITH pieces AS MATERIALIZED (
   SELECT piece.lot_id, feature.is_replacement AS replacement, feature.quantity, feature.state,
    ARRAY(SELECT DISTINCT CASE WHEN code IN ('painel_grande', 'dimensao_especial') THEN 'large' ELSE code END
          FROM unnest(feature.categories) code) AS categories
   FROM sector_workspace.production_pieces piece
   JOIN private.consultation_piece_features_v2 feature ON feature.piece_id = piece.id
   WHERE piece.pcp_import_batch_id = p_batch_id AND piece.lot_id IS NOT NULL AND piece.is_active IS TRUE
     AND private.consultation_fold_v2(btrim(piece.status)) NOT IN
      ('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
  ), per_lot AS (
   SELECT lot_id,
    coalesce(sum(quantity) FILTER (WHERE NOT replacement AND cardinality(categories) > 0), 0) AS special_quantity,
    coalesce(sum(quantity) FILTER (WHERE NOT replacement AND cardinality(categories) > 0 AND state <> 'completed'), 0) AS special_pending_quantity,
    coalesce(sum(quantity) FILTER (WHERE replacement AND cardinality(categories) > 0 AND state <> 'completed'), 0) AS replacement_special_pending_quantity,
    coalesce(sum(quantity) FILTER (WHERE NOT replacement AND cardinality(categories) = 0 AND state <> 'completed'), 0) AS normal_pending_quantity
   FROM pieces GROUP BY lot_id
  ), per_category AS (
   SELECT p.lot_id, code, sum(p.quantity) AS quantity, coalesce(sum(p.quantity) FILTER (WHERE p.state <> 'completed'), 0) AS pending
   FROM pieces p CROSS JOIN LATERAL unnest(p.categories) code
   WHERE NOT p.replacement
   GROUP BY p.lot_id, code
  )
  SELECT jsonb_build_object('version', 1, 'batch_id', p_batch_id, 'as_of', statement_timestamp(),
   'lots', coalesce(jsonb_object_agg(l.lot_id, jsonb_build_object(
     'special_quantity', l.special_quantity, 'special_pending_quantity', l.special_pending_quantity,
     'replacement_special_pending_quantity', l.replacement_special_pending_quantity,
     'normal_pending_quantity', l.normal_pending_quantity,
     'categories', coalesce((SELECT jsonb_object_agg(c.code, jsonb_build_object('quantity', c.quantity, 'pending', c.pending))
                             FROM per_category c WHERE c.lot_id = l.lot_id), '{}'::jsonb))), '{}'::jsonb))
  FROM per_lot l
 );
END
$function$;

REVOKE ALL ON FUNCTION public.get_lot_special_pieces_v1(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_lot_special_pieces_v1(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_lot_special_pieces_v1(uuid) IS
 'Peças especiais (classificação da Consulta) por pedido do lote geral, no setor selecionado. Leitura; invoker.';
