-- Cargas fechadas por lote na Consulta (cards de "Lotes em andamento").
--
-- Uma carga (planilha opcional de cargas do PCP: pcp_order_load_assignments)
-- fecha quando TODOS os pedidos dela estão concluídos. O pedido conclui quando
-- todas as suas peças ativas concluíram o roteiro de produção do CSV do plano
-- de corte — o mesmo critério do modo "Obrigatório · roteiro do CSV" da Consulta
-- (private.consultation_route_state_v1 com 'required'): Separação, Embalagem e
-- Expedição ficam fora.
--
-- Por segurança, uma peça segura a carga também quando está bloqueada, quando
-- não tem nenhuma etapa produtiva no roteiro ('unknown') ou quando tem
-- reposição em aberto. Itens fora da rastreabilidade (sem peça física) não
-- entram. Um pedido sem peças visíveis nunca fecha a carga.
--
-- Somente leitura, SECURITY INVOKER: todas as tabelas continuam aplicando RLS
-- e o escopo do setor, como as demais leituras da Consulta.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.get_consultation_lot_loads_v1(p_batch_ids uuid[])
RETURNS TABLE (
  batch_id uuid,
  load_code text,
  order_count integer,
  completed_orders integer,
  piece_count integer,
  pending_pieces integer,
  closed boolean
)
LANGUAGE plpgsql
STABLE
SET search_path TO 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT public.can_view_order_consultation() OR private.ws_requested_sector() IS NULL THEN
    RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_batch_ids IS NULL OR cardinality(p_batch_ids) NOT BETWEEN 1 AND 31
     OR array_position(p_batch_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'ORDER_CONSULTATION_INVALID_LOTS' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH batches AS MATERIALIZED (
    SELECT b.id FROM public.promob_import_batches b WHERE b.id = ANY (p_batch_ids)
  ), members AS MATERIALIZED (
    SELECT a.batch_id AS member_batch, a.order_number AS member_order, a.load_code::text AS member_load
    FROM public.pcp_order_load_assignments a
    WHERE a.batch_id IN (SELECT batches.id FROM batches)
  ), member_lots AS MATERIALIZED (
    SELECT l.id AS lot_id, m.member_batch, m.member_order
    FROM members m
    JOIN public.production_lots l
      ON l.pcp_import_batch_id = m.member_batch AND l.order_number = m.member_order
  ), pieces AS MATERIALIZED (
    -- Peças ativas dos pedidos das cargas, agrupadas por combinação de roteiro e
    -- leituras: o estado do roteiro é avaliado por grupo, não por peça.
    SELECT p.lot_id AS piece_lot, p.route_steps, p.completed_steps, coalesce(p.is_blocked, false) AS blocked,
      (st.folded IN ('replacement_requested', 'replacement_in_production')
        OR p.replacement_status = 'in_production') AS open_replacement,
      count(*)::integer AS quantity
    FROM public.production_pieces p
    CROSS JOIN LATERAL (SELECT private.consultation_fold_v2(btrim(p.status)) AS folded) st
    WHERE p.lot_id IN (SELECT member_lots.lot_id FROM member_lots)
      AND p.is_active IS TRUE
      AND st.folded NOT IN ('cancelled', 'canceled', 'cancelado', 'cancelada', 'replaced', 'substituido', 'substituida')
    GROUP BY 1, 2, 3, 4, 5
  ), lot_totals AS (
    SELECT pc.piece_lot,
      sum(pc.quantity)::integer AS lot_pieces,
      coalesce(sum(pc.quantity) FILTER (WHERE pc.open_replacement
        OR private.consultation_route_state_v1(pc.route_steps, pc.completed_steps, pc.blocked, 'required') <> 'completed'), 0)::integer AS lot_pending
    FROM pieces pc
    GROUP BY pc.piece_lot
  ), orders AS (
    SELECT m.member_batch, m.member_load, m.member_order,
      coalesce(sum(lt.lot_pieces), 0)::integer AS order_pieces,
      coalesce(sum(lt.lot_pending), 0)::integer AS order_pending
    FROM members m
    LEFT JOIN member_lots ml ON ml.member_batch = m.member_batch AND ml.member_order = m.member_order
    LEFT JOIN lot_totals lt ON lt.piece_lot = ml.lot_id
    GROUP BY m.member_batch, m.member_load, m.member_order
  )
  SELECT o.member_batch, o.member_load,
    count(*)::integer,
    count(*) FILTER (WHERE o.order_pieces > 0 AND o.order_pending = 0)::integer,
    sum(o.order_pieces)::integer,
    sum(o.order_pending)::integer,
    bool_and(o.order_pieces > 0 AND o.order_pending = 0)
  FROM orders o
  GROUP BY o.member_batch, o.member_load
  ORDER BY o.member_batch, o.member_load;
END
$function$;

REVOKE ALL ON FUNCTION public.get_consultation_lot_loads_v1(uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_consultation_lot_loads_v1(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
