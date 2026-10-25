CREATE OR REPLACE FUNCTION private.report_recipient_cells(p_profile uuid, p_sector uuid, p_cells text[] DEFAULT '{}'::text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
 JOIN public.profiles p ON p.id=p_profile AND p.active
 WHERE sc.sector_id=p_sector AND c.active AND
 (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector))
 AND (p.role IN('admin','manager','supervisor') OR p.report_delivery_enabled)
 AND (coalesce(cardinality(p_cells),0)=0 OR c.name=ANY(p_cells))
 AND (p.role='admin' OR c.name=ANY(coalesce(nullif(p.managed_cells,'{}'),CASE WHEN nullif(btrim(p.cell),'') IS NOT NULL THEN ARRAY[p.cell] END))
 OR coalesce(cardinality(p.managed_cells),0)=0 AND nullif(btrim(p.cell),'') IS NULL AND p.role<>'operator') ORDER BY c.name)
$function$;
