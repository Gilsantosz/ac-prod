-- Consulta de lote: não recontar o lote quando os filtros são os padrões (14/11/2026).
--
-- get_order_consultation_view_v2 monta o resumo (get_order_consultation_summary_v2)
-- e a primeira página (list_order_consultation_pieces_v2). A página sempre era
-- pedida com p_include_totals=true, o que percorre de novo todas as peças do lote
-- para contar registros e quantidade. Com os filtros padrões (categoria e situação
-- "all", sem busca, sem medida), esses totais são exatamente os do resumo por
-- população, que já foi calculado na mesma chamada — é o que o próprio app usa
-- nas páginas seguintes (usePagedConsultation: canonicalTotals).
--
-- Medido em produção (sessão do administrador, transação desfeita): a contagem
-- extra de um lote geral de 3.033 peças custa ~275 ms. Comparando a função atual
-- com a nova composição em 56 casos reais (6 lotes gerais, 4 lotes, 4 pedidos;
-- filtros {}, população reposição, routeMode required e filtros "all" explícitos),
-- o JSON devolvido foi idêntico em todos; lote geral 977 → 604 ms em média.
--
-- Com qualquer filtro que restrinja o conjunto, a consulta de faltantes, ou um
-- filtro que a validação recusaria, o caminho é o anterior, sem mudança.
-- Reversão: supabase/rollbacks/20261114240000_consultation_view_canonical_totals_v1.sql
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE src text := (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer)'));
BEGIN
 IF src IS NULL THEN RAISE EXCEPTION 'CONSULTATION_VIEW_CANONICAL_MISSING'; END IF;
 IF strpos(src, 'canonical_totals') > 0 THEN RETURN; END IF;
 IF md5(src) <> '18b41fa935710af556506538cfae24a5' THEN
  RAISE EXCEPTION 'CONSULTATION_VIEW_CANONICAL_SOURCE_DRIFT: %', md5(src);
 END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.get_order_consultation_view_v2(p_kind text, p_target_id uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_missing boolean DEFAULT false, p_after text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE snapshot jsonb; page jsonb; population text; canonical_totals boolean;
BEGIN
 IF p_missing IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR p_filters IS NULL OR jsonb_typeof(p_filters)<>'object'
  OR (p_missing AND p_kind<>'general_lot')
 THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 snapshot:=public.get_order_consultation_summary_v2(p_kind,p_target_id);
 IF (snapshot->>'found')::boolean IS DISTINCT FROM true THEN
  RETURN snapshot||jsonb_build_object('initial_missing',false,'initial_page',NULL);
 END IF;
 IF p_missing AND (snapshot->'official_import' IS NULL OR snapshot->'official_import'='null'::jsonb
   OR coalesce((snapshot->>'missing_access_denied')::boolean,false)) THEN
  RETURN snapshot||jsonb_build_object('initial_missing',false,'initial_page',NULL);
 END IF;
 IF p_missing THEN
  page:=public.list_order_consultation_missing_v2(p_target_id,snapshot->>'revision',p_after,p_limit,p_filters,true);
 ELSE
  -- Filtros padrões: os totais da página são os do resumo por população, já
  -- calculados acima na mesma revisão (consultation_matches_v2 aceita toda peça
  -- da população nesse caso). Qualquer outro filtro conta pelo caminho anterior.
  population:=coalesce(p_filters->>'population','original');
  canonical_totals:=population IN ('original','replacement')
   AND coalesce(p_filters->>'category','all')='all' AND coalesce(p_filters->>'status','all')='all'
   AND btrim(coalesce(p_filters->>'search',''))='' AND btrim(coalesce(p_filters->>'descriptionSearch',''))=''
   AND (NOT p_filters ? 'measure' OR p_filters->'measure'='null'::jsonb)
   AND jsonb_typeof(snapshot->'summary_by_population'->population->'records')='number'
   AND jsonb_typeof(snapshot->'summary_by_population'->population->'quantity')='number';
  IF canonical_totals THEN
   page:=public.list_order_consultation_pieces_v2(p_kind,p_target_id,snapshot->>'revision',p_after::uuid,p_limit,p_filters,false)
    ||jsonb_build_object('filtered_records',snapshot->'summary_by_population'->population->'records',
     'filtered_quantity',snapshot->'summary_by_population'->population->'quantity');
  ELSE
   page:=public.list_order_consultation_pieces_v2(p_kind,p_target_id,snapshot->>'revision',p_after::uuid,p_limit,p_filters,true);
  END IF;
 END IF;
 RETURN snapshot||jsonb_build_object('initial_missing',p_missing,'initial_page',page);
END $function$;

DO $after$
BEGIN
 IF strpos((SELECT prosrc FROM pg_proc WHERE oid = 'public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer)'::regprocedure), 'canonical_totals') = 0 THEN
  RAISE EXCEPTION 'CONSULTATION_VIEW_CANONICAL_PATCH_INCOMPLETE';
 END IF;
END $after$;
NOTIFY pgrst, 'reload schema';
COMMIT;
