CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  WITH actor AS MATERIALIZED (
    SELECT p.id,p.active,p.role FROM public.profiles p
    WHERE p.id=(SELECT auth.uid())
  )
  SELECT coalesce((SELECT a.active IS TRUE AND a.role='admin' FROM actor a),false)
    OR EXISTS (
      SELECT 1 FROM public.sector_profiles grant_row
      JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
      JOIN actor a ON a.id=grant_row.profile_id AND a.active IS TRUE
      WHERE s.id=p_sector_id
    );
$function$
