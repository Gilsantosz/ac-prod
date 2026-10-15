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
$function$
