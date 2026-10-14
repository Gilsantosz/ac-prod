CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT private.sector_is_admin() OR EXISTS (
    SELECT 1 FROM public.sector_profiles grant_row
    JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
    JOIN public.profiles p ON p.id=grant_row.profile_id AND p.active IS TRUE
    WHERE grant_row.profile_id=(SELECT auth.uid()) AND s.id=p_sector_id
  );
$function$
