-- Exact helper definitions observed read-only on ac-prod, 2026-10-20. No production rows.
CREATE OR REPLACE FUNCTION private.sector_access_is_enforced()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce((SELECT enforced FROM private.sector_access_control WHERE singleton),false);
$function$;

CREATE OR REPLACE FUNCTION private.sector_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT coalesce((SELECT p.active IS TRUE AND p.role='admin'
    FROM public.profiles p WHERE p.id=(SELECT auth.uid())),false);
$function$;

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
$function$;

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
RETURN result; END; $function$;

CREATE OR REPLACE FUNCTION private.sector_can_read_cell(p_cell text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
SELECT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id JOIN public.sectors s ON s.id=sc.sector_id AND s.active WHERE lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(btrim(p_cell),'\s+',' ','g')) AND private.sector_can_read(sc.sector_id) AND (private.ws_requested_sector() IS NULL OR sc.sector_id=private.ws_requested_sector())); $function$;

CREATE OR REPLACE FUNCTION private.current_profile_authorized_cells()
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
SELECT DISTINCT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id JOIN public.sectors s ON s.id=sc.sector_id AND s.active WHERE private.sector_can_read(s.id) AND (private.ws_requested_sector() IS NULL OR s.id=private.ws_requested_sector()); $function$;

CREATE OR REPLACE FUNCTION private.sector_readable_cell_keys()
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT lower(regexp_replace(btrim(name),'\s+',' ','g'))
 FROM private.current_profile_authorized_cells() AS allowed(name);
$function$;

CREATE OR REPLACE FUNCTION public.profile_can_access_cell(p_cell text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE WHEN NOT private.sector_access_is_enforced() THEN private.sector_legacy_profile_can_access_cell(p_cell)
    ELSE nullif(btrim(p_cell),'') IS NOT NULL AND private.sector_can_read_cell(p_cell) END;
$function$;

CREATE OR REPLACE FUNCTION public.current_profile_has_global_cell_access()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE WHEN NOT private.sector_access_is_enforced() THEN private.sector_legacy_current_profile_has_global_cell_access() ELSE private.sector_is_admin() END;
$function$;

CREATE OR REPLACE FUNCTION public.has_permission(p_permission_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_role text;
  v_permissions jsonb;
  v_active boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT role, permissions, active INTO v_role, v_permissions, v_active
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_active = false THEN
    RETURN false;
  END IF;

  IF v_role = 'admin' THEN
    RETURN true;
  END IF;

  RETURN COALESCE((v_permissions ->> p_permission_key)::boolean, false);
END;
$function$;
