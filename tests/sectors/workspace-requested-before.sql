CREATE OR REPLACE FUNCTION private.ws_requested_sector()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE headers jsonb; marker text; result uuid;
BEGIN
headers:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
marker:=coalesce(headers->>'x-client-info','');
IF marker NOT LIKE 'acprod-workspace/%' THEN RETURN NULL; END IF;
IF marker !~ '^acprod-workspace/1/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RAISE EXCEPTION 'WORKSPACE_INVALID_CONTEXT' USING errcode='42501'; END IF;
result:=substring(marker FROM 20)::uuid;
IF NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=result AND active IS TRUE) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
IF auth.role()='service_role' THEN RETURN result; END IF;
IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) OR NOT private.sector_can_read(result) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
RETURN result; END; $function$
