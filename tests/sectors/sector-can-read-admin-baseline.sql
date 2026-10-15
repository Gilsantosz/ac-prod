CREATE OR REPLACE FUNCTION private.sector_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT coalesce((SELECT p.active IS TRUE AND p.role='admin'
    FROM public.profiles p WHERE p.id=(SELECT auth.uid())),false);
$function$
