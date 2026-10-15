-- Deploy callers compatible with v1 before this rollback. Existing runs,
-- receipts, snapshots and deliveries are preserved. No CASCADE is permitted.
DO $rollback$
DECLARE identity regprocedure:=pg_catalog.to_regprocedure('public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)'); f pg_catalog.pg_proc;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)',0));
 IF identity IS NULL THEN RETURN; END IF;
  SELECT * INTO f FROM pg_catalog.pg_proc WHERE oid=identity;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(identity)) IS DISTINCT FROM '8ac95f6303cc97212925bb563fd8a432'
     OR pg_catalog.pg_get_userbyid(f.proowner) IS DISTINCT FROM 'postgres'
     OR f.prosecdef IS DISTINCT FROM true OR f.provolatile IS DISTINCT FROM 'v'::"char"
     OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
     OR f.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
  THEN RAISE EXCEPTION 'REPORT_PERIOD_V2_FUNCTION_DRIFT'; END IF;
 EXECUTE 'DROP FUNCTION public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)';
END;$rollback$;
