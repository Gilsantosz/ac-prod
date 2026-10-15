CREATE OR REPLACE FUNCTION private.ws_requested_sector()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE headers jsonb; marker text; result uuid; actor uuid; actor_active boolean; actor_role text;
BEGIN
headers:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
marker:=coalesce(headers->>'x-client-info','');
IF marker NOT LIKE 'acprod-workspace/%' THEN RETURN NULL; END IF;
IF marker !~ '^acprod-workspace/1/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RAISE EXCEPTION 'WORKSPACE_INVALID_CONTEXT' USING errcode='42501'; END IF;
result:=substring(marker FROM 20)::uuid;
IF NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=result AND active IS TRUE) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
IF auth.role()='service_role' THEN RETURN result; END IF;
-- Keep the original dependency behavior when its source/metadata or owner
-- privileges change. This is a point metadata check, never an actor cache.
IF NOT coalesce((SELECT md5(pg_get_functiondef(p.oid))='baddc672517c00eacdc9c56a76ba7582'
 AND pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef AND p.provolatile='s'
 AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]
 AND p.proacl::text='{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
 FROM pg_proc p WHERE p.oid=to_regprocedure('private.sector_can_read(uuid)')),false)
 OR NOT coalesce(has_function_privilege(current_user,to_regprocedure('private.sector_can_read(uuid)'),'EXECUTE'),false)
 OR NOT coalesce(has_table_privilege(current_user,to_regclass('public.profiles'),'SELECT'),false)
 OR NOT coalesce(has_table_privilege(current_user,to_regclass('public.sectors'),'SELECT'),false)
 OR NOT coalesce(has_table_privilege(current_user,to_regclass('public.sector_profiles'),'SELECT'),false) THEN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) OR NOT private.sector_can_read(result) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 RETURN result;
END IF;
actor:=auth.uid();
IF actor IS NULL THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
SELECT p.active,p.role INTO actor_active,actor_role FROM public.profiles p WHERE p.id=actor;
IF actor_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
IF coalesce(actor_role='admin',false) THEN RETURN result; END IF;
IF NOT EXISTS(SELECT 1 FROM public.sector_profiles grant_row
 JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
 WHERE grant_row.profile_id=actor AND s.id=result) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
RETURN result; END; $function$
