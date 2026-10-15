BEGIN;

CREATE OR REPLACE FUNCTION public.can_view_gamification()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
AS $fn$
 SELECT EXISTS (
   SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE
   AND (p.role='admin' OR CASE WHEN p.permissions ? 'view_gamification'
     THEN p.permissions->'view_gamification'='true'::jsonb
     ELSE coalesce(p.permissions->'view_dashboards'='true'::jsonb,false) END)
 );
$fn$;
REVOKE ALL ON FUNCTION public.can_view_gamification() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_view_gamification() TO authenticated,service_role;

DO $guard$
DECLARE source text;
BEGIN
 SELECT pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure) INTO source;
 IF strpos(source,'public.can_view_gamification()')>0 THEN RETURN; END IF;
 IF md5(source)<>'f9a074a772b9b75b4a7ab49a5de7c4e1' THEN
   RAISE EXCEPTION 'GAMIFICATION_FUNCTION_CHANGED: review the live function before patching';
 END IF;
 IF strpos(source,'public.has_permission(''view_dashboards'')')=0 THEN RAISE EXCEPTION 'GAMIFICATION_GUARD_NOT_FOUND'; END IF;
 EXECUTE replace(source,'public.has_permission(''view_dashboards'')','public.can_view_gamification()');
END;
$guard$;

COMMENT ON FUNCTION public.can_view_gamification() IS 'Explicit view_gamification overrides legacy dashboard grants; preserves active profile, invoker RLS and administrator semantics.';
COMMIT;
