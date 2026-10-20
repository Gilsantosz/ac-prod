-- Memoize statement-constant alert authorization without changing workspace membership.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
CREATE TABLE IF NOT EXISTS private.mes_alert_read_scope_rollback_v1(
 identity text PRIMARY KEY, original_qual text NOT NULL, optimized_qual text NOT NULL,
 policy_metadata jsonb NOT NULL, helper_guards jsonb NOT NULL
);
ALTER TABLE private.mes_alert_read_scope_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.mes_alert_read_scope_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
 old_qual text;
 old_metadata jsonb;
 saved record;
 dependency record;
 guards jsonb := '{"public.profile_can_access_cell(text)":"f7e1e107a40fad798ff3e3146f362c93","private.sector_can_read_cell(text)":"8d8a9f67c2ddafbc1f3e8b808fee4a79","private.sector_readable_cell_keys()":"e98dda5503530b4ea809d17d86933f73","private.current_profile_authorized_cells()":"6a79840a966c5cd53b8610f9bc740f54"}'::jsonb;
 next_qual text := $predicate$
 ((SELECT public.has_permission('view_mes_alerts')) OR (SELECT public.has_permission('resolve_mes_alerts')))
 AND (
   (SELECT public.current_profile_has_global_cell_access())
   OR CASE WHEN NOT (SELECT private.sector_access_is_enforced())
     THEN public.profile_can_access_cell(cell)
     ELSE nullif(btrim(cell),'') IS NOT NULL
       AND lower(regexp_replace(btrim(cell),'\s+',' ','g')) IN (SELECT private.sector_readable_cell_keys())
   END
 )
 $predicate$;
BEGIN
 FOR dependency IN SELECT key,value FROM jsonb_each_text(guards) LOOP
  IF to_regprocedure(dependency.key) IS NULL OR
    md5(pg_get_functiondef(to_regprocedure(dependency.key))) IS DISTINCT FROM dependency.value
  THEN RAISE EXCEPTION 'MES_ALERT_READ_HELPER_CHANGED: %',dependency.key; END IF;
 END LOOP;
 SELECT pg_get_expr(p.polqual,p.polrelid),
   jsonb_build_object('command',p.polcmd,'permissive',p.polpermissive,'roles',p.polroles)
 INTO old_qual,old_metadata FROM pg_policy p
 WHERE p.polrelid='public.alert_logs'::regclass AND p.polname='alert_logs_scoped_read';
 IF old_qual IS NULL OR old_metadata->>'command'<>'r'
   OR old_metadata->>'permissive'<>'true'
   OR old_metadata->'roles'<>to_jsonb(ARRAY['authenticated'::regrole::oid])
 THEN RAISE EXCEPTION 'MES_ALERT_READ_POLICY_METADATA_CHANGED';END IF;
 SELECT * INTO saved FROM private.mes_alert_read_scope_rollback_v1 WHERE identity='alert_logs_scoped_read';
 IF FOUND AND old_qual=saved.optimized_qual AND old_metadata=saved.policy_metadata THEN RETURN;END IF;
 IF FOUND OR md5(old_qual)<>'3d15f2e4c1b71d364446b368384db297'
 THEN RAISE EXCEPTION 'MES_ALERT_READ_POLICY_CHANGED';END IF;
 EXECUTE format('ALTER POLICY alert_logs_scoped_read ON public.alert_logs USING (%s)',next_qual);
 INSERT INTO private.mes_alert_read_scope_rollback_v1
 SELECT 'alert_logs_scoped_read',old_qual,pg_get_expr(p.polqual,p.polrelid),old_metadata,guards
 FROM pg_policy p WHERE p.polrelid='public.alert_logs'::regclass AND p.polname='alert_logs_scoped_read';
END;$patch$;
COMMIT;
