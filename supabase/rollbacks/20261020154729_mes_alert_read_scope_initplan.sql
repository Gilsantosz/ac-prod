-- Restore only the captured alert policy; no business rows, ownership or other RLS is touched.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback$
DECLARE saved record; current_qual text; current_metadata jsonb;
BEGIN
 SELECT * INTO saved FROM private.mes_alert_read_scope_rollback_v1 WHERE identity='alert_logs_scoped_read';
 IF NOT FOUND THEN RAISE EXCEPTION 'MES_ALERT_READ_ROLLBACK_MISSING';END IF;
 SELECT pg_get_expr(p.polqual,p.polrelid),
   jsonb_build_object('command',p.polcmd,'permissive',p.polpermissive,'roles',p.polroles)
 INTO current_qual,current_metadata FROM pg_policy p
 WHERE p.polrelid='public.alert_logs'::regclass AND p.polname='alert_logs_scoped_read';
 IF current_qual=saved.original_qual AND current_metadata=saved.policy_metadata THEN RETURN;END IF;
 IF current_qual IS DISTINCT FROM saved.optimized_qual OR current_metadata IS DISTINCT FROM saved.policy_metadata
 THEN RAISE EXCEPTION 'MES_ALERT_READ_ROLLBACK_DRIFT';END IF;
 EXECUTE format('ALTER POLICY alert_logs_scoped_read ON public.alert_logs USING (%s)',saved.original_qual);
END;$rollback$;
COMMIT;
