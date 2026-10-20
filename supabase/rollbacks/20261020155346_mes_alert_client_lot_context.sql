BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback$
DECLARE saved record; current_definition text; current_metadata jsonb;
BEGIN
 IF to_regclass('private.mes_alert_context_rollback_v1') IS NULL THEN RETURN;END IF;
 SELECT * INTO saved FROM private.mes_alert_context_rollback_v1 WHERE identity='public.get_mes_dashboard_alerts_v1(jsonb)';
 IF NOT FOUND THEN RETURN;END IF;
 SELECT pg_get_functiondef(p.oid),jsonb_build_object('security_definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig,'acl',p.proacl::text)
 INTO current_definition,current_metadata FROM pg_proc p WHERE p.oid=to_regprocedure('public.get_mes_dashboard_alerts_v1(jsonb)');
 IF current_definition=saved.original_definition AND current_metadata=saved.original_metadata THEN RETURN;END IF;
 IF md5(current_definition) IS DISTINCT FROM saved.optimized_md5 OR current_metadata IS DISTINCT FROM saved.original_metadata
 THEN RAISE EXCEPTION 'MES_ALERT_CONTEXT_ROLLBACK_SOURCE_CHANGED';END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.get_mes_dashboard_summary_v1(jsonb)'))) IS DISTINCT FROM saved.summary_md5
 THEN RAISE EXCEPTION 'MES_ALERT_CONTEXT_ROLLBACK_SUMMARY_CHANGED';END IF;
 EXECUTE saved.original_definition;
END;$rollback$;
COMMIT;
