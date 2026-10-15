BEGIN;
DO $rollback$
DECLARE source text;
BEGIN
 SELECT pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure) INTO source;
 source:=replace(source,'public.can_view_gamification()','public.has_permission(''view_dashboards'')');
 IF md5(source)<>'f9a074a772b9b75b4a7ab49a5de7c4e1' THEN RAISE EXCEPTION 'GAMIFICATION_ROLLBACK_SOURCE_CHANGED'; END IF;
 EXECUTE source;
END;
$rollback$;
DROP FUNCTION public.can_view_gamification();
COMMIT;
