CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE anon;
CREATE SCHEMA auth; CREATE SCHEMA private;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,active boolean,role text);
CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
CREATE TABLE public.sector_profiles(profile_id uuid,sector_id uuid,PRIMARY KEY(profile_id,sector_id));
CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,PRIMARY KEY(relation_name,resource_id));
CREATE INDEX ws_ownership_sector_idx ON private.ws_ownership(sector_id,relation_name,resource_id);
ALTER TABLE private.ws_ownership ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION auth.uid()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.test_actor',true),'')::uuid$$;
CREATE FUNCTION auth.role()RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.test_role',true),'')$$;
CREATE FUNCTION private.sector_is_admin()RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT coalesce((SELECT active AND role='admin' FROM public.profiles WHERE id=auth.uid()),false)$$;
CREATE FUNCTION private.sector_can_read(p_sector_id uuid)RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active AND p.role='admin')
 OR EXISTS(SELECT 1 FROM public.sector_profiles sp JOIN public.profiles p ON p.id=sp.profile_id AND p.active
 JOIN public.sectors s ON s.id=sp.sector_id AND s.active WHERE p.id=auth.uid() AND s.id=p_sector_id)$$;
CREATE FUNCTION private.ws_requested_sector()RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result uuid:=nullif(current_setting('request.test_sector',true),'')::uuid;
BEGIN
 IF result IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=result AND active) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 IF auth.role()='service_role' THEN RETURN result; END IF;
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active)
  OR NOT private.sector_can_read(result) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 RETURN result;
END$$;
GRANT USAGE ON SCHEMA private,auth TO authenticated,service_role,anon;
