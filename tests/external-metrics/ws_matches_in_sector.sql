CREATE OR REPLACE FUNCTION private.ws_matches_in_sector(selected uuid, p_relation text, p_row jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE assigned uuid;
BEGIN
 -- Selection is an additional restriction, never the authorization boundary.
 -- Headerless trusted maintenance retains its established service contract.
 IF selected IS NULL AND (auth.role()='service_role' OR auth.role() IS NULL AND auth.uid() IS NULL) THEN RETURN true; END IF;
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN RETURN false; END IF;
   IF selected IS NULL AND private.sector_is_admin() THEN RETURN true; END IF;
 END IF;
 IF p_relation='profiles' THEN
   RETURN p_row->>'id'=auth.uid()::text OR p_row->>'role'='admin' OR EXISTS(
     SELECT 1 FROM public.sector_profiles WHERE profile_id::text=p_row->>'id'
       AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='cells' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_cells WHERE cell_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='operators' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_operators WHERE operator_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 END IF;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=p_relation AND resource_id=p_row->>'id';
 -- Scan enrollment assigns only complete, nonconflicting parent lineage.
 -- Never infer a partially assigned scan into an authorized sector.
 IF p_relation='shipment_scans' AND assigned IS NULL THEN RETURN false; END IF;
 -- Company-wide holidays have an explicit shared-calendar contract in the
 -- existing RLS boundary; they must remain available to OEE in each sector.
 IF p_relation='workday_calendar' AND assigned IS NULL AND nullif(btrim(p_row->>'cell'),'') IS NULL
    AND nullif(p_row->>'sector_id','') IS NULL THEN
   RETURN auth.role()='service_role' OR EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id));
 END IF;
 assigned:=coalesce(assigned,private.ws_infer_sector(p_relation,p_row));
 RETURN assigned IS NOT NULL AND (selected IS NULL OR assigned=selected)
   AND (auth.role()='service_role' OR private.sector_can_read(assigned));
END; $function$;
