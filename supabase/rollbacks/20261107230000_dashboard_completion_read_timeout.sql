-- Desfaz 20261107230000_dashboard_completion_read_timeout.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
DO $marker$
DECLARE source text; target text;
BEGIN
 SELECT prosrc INTO source FROM pg_proc WHERE oid='public.get_dashboard_external_completion_release_v2()'::regprocedure;
 IF md5(source)='8c7acc9af88887f6201b5f0a760dfe82' THEN RETURN; END IF;
 IF md5(source) IS DISTINCT FROM 'f7556ad72b6c92234ce621e337c4787a' THEN RAISE EXCEPTION 'DASHBOARD_READ_TIMEOUT_ROLLBACK_DRIFT'; END IF;
 target:=replace(replace(replace(replace(source,
  '{"signature":"public.get_dashboard_external_completion_batch_v2(date,date,uuid)","schema":"public","name":"get_dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s"]',
  '{"signature":"public.get_dashboard_external_completion_batch_v2(date,date,uuid)","schema":"public","name":"get_dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"]'),
  '{"signature":"public.get_dashboard_external_completion_manifest_v2(date,date)","schema":"public","name":"get_dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s"]',
  '{"signature":"public.get_dashboard_external_completion_manifest_v2(date,date)","schema":"public","name":"get_dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"]'),
  '''release_version'',''20261107_dashboard_read_timeout_v1'',''migration_version'',''20261107230000''',
  '''release_version'',''20261103_dashboard_concurrent_import_reads_v1'',''migration_version'',''20261103150727'''),
  'AND md5(pg_get_indexdef(c.oid))=''bade5209fac784956d57178ec7947c76'')
 AND EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname=''private'' AND c.relname=''external_packaging_decision_times_v1'' AND i.indisvalid AND i.indisready) ready',
  'AND md5(pg_get_indexdef(c.oid))=''bade5209fac784956d57178ec7947c76'') ready');
 IF md5(target) IS DISTINCT FROM '8c7acc9af88887f6201b5f0a760dfe82' THEN RAISE EXCEPTION 'DASHBOARD_READ_TIMEOUT_ROLLBACK_DRIFT_REWRITE'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_release_v2() RETURNS jsonb LANGUAGE sql STABLE SET search_path TO %L AS %L','pg_catalog',target);
END $marker$;

ALTER FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) RESET statement_timeout;
ALTER FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) RESET statement_timeout;
DROP INDEX IF EXISTS private.external_packaging_decision_times_v1;
NOTIFY pgrst,'reload schema';
COMMIT;
