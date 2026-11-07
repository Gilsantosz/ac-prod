-- Leitura de um lote das baixas confirmadas: o planejador estima 1 linha para
-- as CTEs materializadas e escolhe laço aninhado em decision_bindings, gerando
-- ~18 milhões de comparações (até 12 s por lote). Com enable_nestloop=off só
-- nesta função, as junções viram hash: o maior lote cai de ~12 s para ~3,4 s e
-- o ano inteiro de ~95 s para ~33 s. Os joins LATERAL continuam em laço (são
-- obrigatórios). Resultado conferido byte a byte nos 17 lotes de 2026.
-- O corpo da função não muda; o selo passa a exigir a nova configuração.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) SET enable_nestloop=off;
DO $marker$
DECLARE source text; target text;
BEGIN
 SELECT prosrc INTO source FROM pg_proc WHERE oid='public.get_dashboard_external_completion_release_v2()'::regprocedure;
 IF md5(source)='b4c36e49d0f965f44ce28608055e8078' THEN RETURN; END IF;
 IF md5(source) IS DISTINCT FROM 'f7556ad72b6c92234ce621e337c4787a' THEN RAISE EXCEPTION 'DASHBOARD_BATCH_HASH_JOINS_MARKER_DRIFT'; END IF;
 target:=replace(replace(source,
  '"signature":"private.dashboard_external_completion_batch_v2(date,date,uuid)","schema":"private","name":"dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"73a99e862fe0209c43d51a2604fa944a","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"]',
  '"signature":"private.dashboard_external_completion_batch_v2(date,date,uuid)","schema":"private","name":"dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"73a99e862fe0209c43d51a2604fa944a","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan","enable_nestloop=off"]'),
  '''release_version'',''20261107_dashboard_read_timeout_v1'',''migration_version'',''20261107230000''',
  '''release_version'',''20261107_dashboard_batch_hash_joins_v1'',''migration_version'',''20261107233000''');
 IF md5(target) IS DISTINCT FROM 'b4c36e49d0f965f44ce28608055e8078' THEN RAISE EXCEPTION 'DASHBOARD_BATCH_HASH_JOINS_MARKER_DRIFT_REWRITE'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_release_v2() RETURNS jsonb LANGUAGE sql STABLE SET search_path TO %L AS %L','pg_catalog',target);
END $marker$;

DO $proof$
DECLARE marker jsonb;
BEGIN
 marker:=public.get_dashboard_external_completion_release_v2();
 IF marker->>'ready' IS DISTINCT FROM 'true' OR marker->>'marker_body_md5' IS DISTINCT FROM 'b4c36e49d0f965f44ce28608055e8078'
 OR marker->>'migration_version' IS DISTINCT FROM '20261107233000' THEN
  RAISE EXCEPTION 'DASHBOARD_BATCH_HASH_JOINS_RELEASE_NOT_PROVEN: %', marker;
 END IF;
END $proof$;
NOTIFY pgrst,'reload schema';
COMMIT;
