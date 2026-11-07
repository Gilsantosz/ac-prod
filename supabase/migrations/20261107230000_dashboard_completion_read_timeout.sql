-- O painel lê as baixas confirmadas em partes (manifesto + lotes). Com o
-- volume atual, cada leitura leva de 4 a 15 s (cache frio) e o PostgREST
-- corta em 8 s (limite do papel authenticated), gerando erro 500.
--
-- 1. Índice de cobertura para o hash "decision_times": evita buscar no heap de
--    external_packaging_decisions (568 MB) uma linha por decisão elegível.
-- 2. Tempo limite de 20 s nos dois RPCs públicos do painel. O PostgREST aplica
--    o statement_timeout declarado na própria função à transação da chamada.
-- 3. O selo do release passa a exigir essa configuração e o novo índice.
-- Nenhum cálculo, autorização ou campo do manifesto muda.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
CREATE INDEX IF NOT EXISTS external_packaging_decision_times_v1
 ON private.external_packaging_decisions(id) INCLUDE (processed_at)
 WHERE processed AND action IN('complete','missing');
ALTER FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) SET statement_timeout='20s';
ALTER FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) SET statement_timeout='20s';
DO $marker$
DECLARE source text; target text;
BEGIN
 SELECT prosrc INTO source FROM pg_proc WHERE oid='public.get_dashboard_external_completion_release_v2()'::regprocedure;
 IF md5(source)='f7556ad72b6c92234ce621e337c4787a' THEN RETURN; END IF;
 IF md5(source) IS DISTINCT FROM '8c7acc9af88887f6201b5f0a760dfe82' THEN RAISE EXCEPTION 'DASHBOARD_READ_TIMEOUT_MARKER_DRIFT'; END IF;
 target:=replace(replace(replace(replace(source,
  '{"signature":"public.get_dashboard_external_completion_batch_v2(date,date,uuid)","schema":"public","name":"get_dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"]',
  '{"signature":"public.get_dashboard_external_completion_batch_v2(date,date,uuid)","schema":"public","name":"get_dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s"]'),
  '{"signature":"public.get_dashboard_external_completion_manifest_v2(date,date)","schema":"public","name":"get_dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"]',
  '{"signature":"public.get_dashboard_external_completion_manifest_v2(date,date)","schema":"public","name":"get_dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s"]'),
  '''release_version'',''20261103_dashboard_concurrent_import_reads_v1'',''migration_version'',''20261103150727''',
  '''release_version'',''20261107_dashboard_read_timeout_v1'',''migration_version'',''20261107230000'''),
  'AND md5(pg_get_indexdef(c.oid))=''bade5209fac784956d57178ec7947c76'') ready',
  'AND md5(pg_get_indexdef(c.oid))=''bade5209fac784956d57178ec7947c76'')
 AND EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname=''private'' AND c.relname=''external_packaging_decision_times_v1'' AND i.indisvalid AND i.indisready) ready');
 IF md5(target) IS DISTINCT FROM 'f7556ad72b6c92234ce621e337c4787a' THEN RAISE EXCEPTION 'DASHBOARD_READ_TIMEOUT_MARKER_DRIFT_REWRITE'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_release_v2() RETURNS jsonb LANGUAGE sql STABLE SET search_path TO %L AS %L','pg_catalog',target);
END $marker$;

DO $proof$
DECLARE marker jsonb;
BEGIN
 marker:=public.get_dashboard_external_completion_release_v2();
 IF marker->>'ready' IS DISTINCT FROM 'true' OR marker->>'marker_body_md5' IS DISTINCT FROM 'f7556ad72b6c92234ce621e337c4787a'
 OR marker->>'migration_version' IS DISTINCT FROM '20261107230000' THEN
  RAISE EXCEPTION 'DASHBOARD_READ_TIMEOUT_RELEASE_NOT_PROVEN: %', marker;
 END IF;
END $proof$;
NOTIFY pgrst,'reload schema';
COMMIT;
