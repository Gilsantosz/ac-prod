BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $release_guard$
DECLARE marker jsonb;
BEGIN
 marker:=public.get_dashboard_external_completion_release_v2();
 IF marker->'ready' IS DISTINCT FROM 'true'::jsonb OR marker->>'marker_body_md5'<>'dad937f53e80b5aa50c7e12c2e73534f'
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_RELEASE_CONTRACT_CHANGED';END IF;
END $release_guard$;
DROP FUNCTION public.get_dashboard_external_completion_release_v2();
DROP FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid);
DROP FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date);
DROP FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid);
DROP FUNCTION private.dashboard_external_completion_manifest_v2(date,date);
NOTIFY pgrst,'reload schema';
COMMIT;
