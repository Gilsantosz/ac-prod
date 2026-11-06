-- Desfaz 20261106181000: volta ao filtro amplo e à leitura de pedidos por linha.
DO $rollback$
DECLARE
  fn regprocedure := 'public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure;
  d text := pg_get_functiondef(fn);
BEGIN
  d := replace(d, ' IF exact_ids IS NULL AND needle IS NOT NULL THEN exact_ids:=private.mobile_piece_search_candidates_v1(needle); END IF;' || chr(10), '');
  d := regexp_replace(d, ' context_order_ids AS MATERIALIZED \(.*?lot_id\),\n context_orders AS MATERIALIZED \(.*?::uuid\[\]\)\),\n', '', 's');
  d := replace(d, 'FROM context_orders o WHERE o.id=coalesce(', 'FROM public.production_orders o WHERE o.id=coalesce(');
  IF position('context_orders' in d) > 0 OR position('mobile_piece_search_candidates_v1' in d) > 0 THEN
    RAISE EXCEPTION 'MOBILE_SEARCH_ROLLBACK_INCOMPLETE';
  END IF;
  EXECUTE d;
END
$rollback$;
