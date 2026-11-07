-- Desfaz 20261107233000_dashboard_batch_hash_joins.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
DO $marker$
DECLARE source text; target text;
BEGIN
 SELECT prosrc INTO source FROM pg_proc WHERE oid='public.get_dashboard_external_completion_release_v2()'::regprocedure;
 IF md5(source)='f7556ad72b6c92234ce621e337c4787a' THEN RETURN; END IF;
 IF md5(source) IS DISTINCT FROM 'b4c36e49d0f965f44ce28608055e8078' THEN RAISE EXCEPTION 'DASHBOARD_BATCH_HASH_JOINS_ROLLBACK_DRIFT'; END IF;
 target:=replace(replace(source,
  '"signature":"private.dashboard_external_completion_batch_v2(date,date,uuid)","schema":"private","name":"dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"73a99e862fe0209c43d51a2604fa944a","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan","enable_nestloop=off"]',
  '"signature":"private.dashboard_external_completion_batch_v2(date,date,uuid)","schema":"private","name":"dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"73a99e862fe0209c43d51a2604fa944a","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"]'),
  '''release_version'',''20261107_dashboard_batch_hash_joins_v1'',''migration_version'',''20261107233000''',
  '''release_version'',''20261107_dashboard_read_timeout_v1'',''migration_version'',''20261107230000''');
 IF md5(target) IS DISTINCT FROM 'f7556ad72b6c92234ce621e337c4787a' THEN RAISE EXCEPTION 'DASHBOARD_BATCH_HASH_JOINS_ROLLBACK_DRIFT_REWRITE'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_release_v2() RETURNS jsonb LANGUAGE sql STABLE SET search_path TO %L AS %L','pg_catalog',target);
END $marker$;

ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) RESET enable_nestloop;
NOTIFY pgrst,'reload schema';
COMMIT;
