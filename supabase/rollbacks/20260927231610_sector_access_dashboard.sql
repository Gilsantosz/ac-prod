-- Apply only after reverting the frontend and stopping the sector rollout.
-- This restores pre-release authorization, including its former broad access.
-- All sectors, memberships, production data, and audit backups are preserved.
BEGIN;
DO $restore$
DECLARE item record;
BEGIN
 IF to_regclass('private.sector_access_rollback_functions') IS NULL THEN
   RAISE EXCEPTION 'SECTOR_ROLLBACK_BACKUP_REQUIRED';
 END IF;
 FOR item IN SELECT definition FROM private.sector_access_rollback_functions ORDER BY signature LOOP
   EXECUTE item.definition;
 END LOOP;
 FOR item IN SELECT * FROM private.sector_access_rollback_policies LOOP
   EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s)',item.policyname,item.schemaname,item.tablename,item.qual);
 END LOOP;
 FOR item IN SELECT schemaname,tablename,policyname FROM pg_policies
  WHERE schemaname='public' AND policyname IN ('sector_read_boundary','sector_operator_boundary','sector_shared_cache_boundary')
 LOOP
   EXECUTE format('DROP POLICY %I ON %I.%I',item.policyname,item.schemaname,item.tablename);
 END LOOP;
END;
$restore$;
-- Keep the additive sector registry for a later corrected rollout, but disable
-- writes through the released endpoint while its boundaries are rolled back.
REVOKE EXECUTE ON FUNCTION public.save_sector_v1(jsonb),private.save_sector_v1(jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.activate_sector_access_v1(),private.activate_sector_access_v1() FROM authenticated;
UPDATE private.sector_access_control SET enforced=false WHERE singleton;
DROP INDEX IF EXISTS public.cells_sector_canonical_name_key;
CREATE OR REPLACE FUNCTION public.get_dashboard_sector_release_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('release_version','20260927_dashboard_sectors_v1','ready',false);
$fn$;
REVOKE ALL ON FUNCTION public.get_dashboard_sector_release_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_sector_release_v1() TO anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
