-- Busca de peças no celular: usa o índice trigram (20261106180000) para pré-selecionar
-- candidatos e lê os pedidos de contexto uma única vez.
-- Equivalência conferida em produção (transação revertida, admin, setor ativo):
-- 'gaveteiro', 'trav gaveteiro off white', '147119', 'freijo', '10144138', 'lateral' e
-- três buscas com filtros, páginas 1 e 2: resultados idênticos.
-- Tempo (2 páginas): gaveteiro 16,3 s -> 0,8 s; lateral 62,7 s -> 2,7 s; filtros 40,9 s -> 4,7 s.
-- A RLS do usuário continua decidindo tudo: o índice só devolve ids candidatos e
-- todos os termos continuam conferidos no CTE matched.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  fn regprocedure := 'public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure;
  d text := pg_get_functiondef(fn);
  before_meta jsonb;
  after_meta jsonb;
  scope_marker constant text := ' query_sql:=replace(query_sql,''/*MOBILE_SOURCE_SCOPE*/''';
  ctx_marker constant text := ' contextual AS MATERIALIZED (';
  order_marker constant text := 'FROM public.production_orders o WHERE o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id) OFFSET 0';
BEGIN
  SELECT jsonb_build_object('acl', p.proacl::text, 'secdef', p.prosecdef, 'vol', p.provolatile, 'cfg', p.proconfig, 'owner', p.proowner)
    INTO before_meta FROM pg_proc p WHERE p.oid = fn;
  IF (length(d) - length(replace(d, scope_marker, ''))) / length(scope_marker) <> 1
     OR (length(d) - length(replace(d, ctx_marker, ''))) / length(ctx_marker) <> 1
     OR (length(d) - length(replace(d, order_marker, ''))) / length(order_marker) <> 1
     OR position('mobile_piece_search_candidates_v1' in d) > 0 THEN
    RAISE EXCEPTION 'MOBILE_SEARCH_SOURCE_CHANGED';
  END IF;
  d := replace(d, scope_marker,
    ' IF exact_ids IS NULL AND needle IS NOT NULL THEN exact_ids:=private.mobile_piece_search_candidates_v1(needle); END IF;'
    || chr(10) || scope_marker);
  d := replace(d, ctx_marker,
    ' context_order_ids AS MATERIALIZED (SELECT array_agg(DISTINCT coalesce(p.production_order_id,l.production_order_id,l.order_id)) AS ids' || chr(10) ||
    '  FROM base p LEFT JOIN public.production_lots l ON l.id=p.lot_id),' || chr(10) ||
    ' context_orders AS MATERIALIZED (SELECT o.id,o.order_number,o.order_code,o.customer_order_number,o.system_order_number,o.customer_name,o.customer_trade_name,o.customer_legal_name' || chr(10) ||
    '  FROM public.production_orders o WHERE o.id=ANY(((SELECT ids FROM context_order_ids))::uuid[])),' || chr(10) ||
    ctx_marker);
  d := replace(d, order_marker,
    'FROM context_orders o WHERE o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id) OFFSET 0');
  EXECUTE d;
  SELECT jsonb_build_object('acl', p.proacl::text, 'secdef', p.prosecdef, 'vol', p.provolatile, 'cfg', p.proconfig, 'owner', p.proowner)
    INTO after_meta FROM pg_proc p WHERE p.oid = fn;
  IF after_meta IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'MOBILE_SEARCH_METADATA_CHANGED';
  END IF;
END
$migration$;
