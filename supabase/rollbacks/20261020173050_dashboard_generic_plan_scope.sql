-- Restore only this private function setting; no role, session or global setting is changed.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)')
  AND md5(prosrc)='142b4f07c0b23767a31b42dd2cce853f' AND prosecdef AND provolatile='s'
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog','statement_timeout=20s','plan_cache_mode=force_generic_plan']::text[]
  AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_GENERIC_PLAN_ROLLBACK_SOURCE_CHANGED'; END IF;
END $guard$;
ALTER FUNCTION private.dashboard_external_completion_metrics_v1(date,date) RESET plan_cache_mode;
NOTIFY pgrst,'reload schema';
COMMIT;
