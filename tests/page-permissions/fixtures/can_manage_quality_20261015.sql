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
$function$
