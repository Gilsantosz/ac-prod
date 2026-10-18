-- Removes only the audited read-only projection. Business records, ledger and
-- the additive completed-import index are intentionally retained.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard$
BEGIN
 IF to_regprocedure('public.get_dashboard_external_completion_metrics_v1(date,date)') IS NULL THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.get_dashboard_external_completion_metrics_v1(date,date)'::regprocedure
  AND md5(prosrc)='3120cbcdd9f6b80fdc6869b258b6a95b' AND prosecdef IS false AND provolatile IN('s','i')
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[])
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_SOURCE_CHANGED'; END IF;
 IF has_function_privilege('anon','public.get_dashboard_external_completion_metrics_v1(date,date)','EXECUTE') OR has_function_privilege('service_role','public.get_dashboard_external_completion_metrics_v1(date,date)','EXECUTE')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_GRANTS_CHANGED'; END IF;
 IF to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)') IS NULL THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure
  AND md5(prosrc)='14a07217406bd5091e2cfd8766835814' AND prosecdef IS true AND provolatile IN('s','i')
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog','statement_timeout=20s']::text[])
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_SOURCE_CHANGED'; END IF;
 IF has_function_privilege('anon','private.dashboard_external_completion_metrics_v1(date,date)','EXECUTE') OR has_function_privilege('service_role','private.dashboard_external_completion_metrics_v1(date,date)','EXECUTE')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_GRANTS_CHANGED'; END IF;
 IF to_regprocedure('private.external_completion_metric_number_v1(text)') IS NULL THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='private.external_completion_metric_number_v1(text)'::regprocedure
  AND md5(prosrc)='b03a1f02093245febcdfc3a237ef648f' AND prosecdef IS false AND provolatile IN('s','i')
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[])
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_SOURCE_CHANGED'; END IF;
 IF has_function_privilege('anon','private.external_completion_metric_number_v1(text)','EXECUTE') OR has_function_privilege('service_role','private.external_completion_metric_number_v1(text)','EXECUTE')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_GRANTS_CHANGED'; END IF;
 IF has_function_privilege('authenticated','private.external_completion_metric_number_v1(text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.get_dashboard_external_completion_metrics_v1(date,date)','EXECUTE')
 OR NOT has_function_privilege('authenticated','private.dashboard_external_completion_metrics_v1(date,date)','EXECUTE')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_ROLLBACK_GRANTS_CHANGED'; END IF;
END $guard$;
DROP FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date);
DROP FUNCTION private.dashboard_external_completion_metrics_v1(date,date);
DROP FUNCTION private.external_completion_metric_number_v1(text);
COMMIT;
