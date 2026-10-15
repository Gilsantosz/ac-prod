BEGIN;
DO $guard$ BEGIN IF md5(pg_get_functiondef('public.can_manage_operators()'::regprocedure)) NOT IN('4696158ae8d0e4c0b9443cc6e561d4ac','03b30c2174bf9a74d737a80deb1c9e2e') THEN RAISE EXCEPTION 'PAGE_ACTION_ROLLBACK_SOURCE_CHANGED: can_manage_operators'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.can_manage_operators()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select exists (
    select 1
    from sector_workspace.profiles profile
    where profile.id = auth.uid()
      and profile.active is true
      and (
        profile.role in ('admin', 'manager')
        or coalesce((profile.permissions ->> 'manage_operators')::boolean, false)
        or coalesce((profile.permissions ->> 'manage_users')::boolean, false)
      )
  );
$function$;


DO $guard$ BEGIN IF md5(pg_get_functiondef('public.can_manage_quality()'::regprocedure)) NOT IN('2ad40b573469cf8dffe5850df943d1f7','f0126d8dd29ba619669cf041b7152421') THEN RAISE EXCEPTION 'PAGE_ACTION_ROLLBACK_SOURCE_CHANGED: can_manage_quality'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.can_manage_quality()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT
    auth.role() = 'service_role'
    OR public.get_my_role() IN ('admin','manager','supervisor','quality','quality_manager')
    OR public.has_permission('manage_quality')
    OR public.has_permission('approve_replacements')
    OR public.has_permission('manage_replacements');
$function$;


DO $guard$ BEGIN IF md5(pg_get_functiondef('public.current_profile_can_decide_replacement()'::regprocedure)) NOT IN('fa1b7daeed7e6add36104e74006bb0e2','13fd3014aa4c2c5c117b081daf744c81') THEN RAISE EXCEPTION 'PAGE_ACTION_ROLLBACK_SOURCE_CHANGED: current_profile_can_decide_replacement'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.current_profile_can_decide_replacement()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT auth.role() = 'service_role'
    OR EXISTS (
      SELECT 1
      FROM sector_workspace.profiles profile
      WHERE profile.id = auth.uid()
        AND profile.active IS TRUE
        AND lower(coalesce(profile.role, '')) IN (
          'quality', 'quality_manager', 'leader', 'supervisor', 'manager', 'admin'
        )
    );
$function$;


DO $policies$ DECLARE relation text; BEGIN FOREACH relation IN ARRAY ARRAY['cells','production_machines','production_daily_goals','daily_goals','monthly_goals','workday_calendar','route_templates','route_template_steps'] LOOP EXECUTE format('DROP POLICY IF EXISTS page_action_insert_guard ON public.%I',relation); EXECUTE format('DROP POLICY IF EXISTS page_action_update_guard ON public.%I',relation); EXECUTE format('DROP POLICY IF EXISTS page_action_delete_guard ON public.%I',relation); END LOOP; END $policies$;
DROP FUNCTION IF EXISTS public.current_profile_page_action_not_denied(text,text);
COMMIT;
