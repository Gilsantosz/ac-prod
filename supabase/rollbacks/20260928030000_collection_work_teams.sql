-- Coordinate frontend rollback first. Preserve immutable rosters and production.
-- Legacy login/context/scan functions were never replaced by this release.
BEGIN;
SET LOCAL lock_timeout='2s';
REVOKE EXECUTE ON FUNCTION public.operator_team_login_v1(text,text,text,jsonb),public.set_collection_team_context_v1(text,uuid,uuid,text),public.heartbeat_collection_team_v1(text) FROM authenticated;
DROP TRIGGER IF EXISTS guard_collection_team_session_insert ON public.operator_sessions;
DROP TRIGGER IF EXISTS guard_collection_team_session_context ON public.operator_sessions;
DROP TRIGGER IF EXISTS sync_collection_team_session ON public.operator_sessions;
DROP TRIGGER IF EXISTS guard_collection_team_lifetime ON public.operator_sessions;
DROP TRIGGER IF EXISTS close_deactivated_operator_teams ON public.operators;
CREATE OR REPLACE FUNCTION public.get_collection_teams_release_v1() RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('ready',false,'release_version','20260928_collection_teams_v1');
$fn$;
NOTIFY pgrst,'reload schema';
COMMIT;
