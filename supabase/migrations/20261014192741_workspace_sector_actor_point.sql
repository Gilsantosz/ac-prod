-- Reuse one point read of the current profile inside sector_can_read.
-- Preserve active admin, granted active sector, NULL and caller identity semantics.
CREATE TABLE IF NOT EXISTS private.ws_sector_actor_point_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL,source_metadata jsonb NOT NULL
);
ALTER TABLE private.ws_sector_actor_point_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_sector_actor_point_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $patch$
DECLARE identity regprocedure:='private.sector_can_read(uuid)'::regprocedure;
 admin_identity regprocedure:='private.sector_is_admin()'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;admin_metadata jsonb;
BEGIN
 IF md5(pg_get_functiondef(admin_identity))<>'17ed9c5caee1bdc0ea8a19a82fba5a68'
 OR (SELECT proowner FROM pg_proc WHERE oid=admin_identity) IS DISTINCT FROM (SELECT proowner FROM pg_proc WHERE oid=identity)
 OR (SELECT rolname FROM pg_roles WHERE oid=(SELECT proowner FROM pg_proc WHERE oid=identity))<>'postgres'
 OR NOT has_function_privilege((SELECT proowner FROM pg_proc WHERE oid=identity),admin_identity,'EXECUTE')
 THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_ACTOR_POINT_ADMIN_SOURCE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO admin_metadata FROM pg_proc WHERE oid=admin_identity;
 SELECT * INTO saved FROM private.ws_sector_actor_point_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN
 IF metadata IS DISTINCT FROM saved.original_metadata OR admin_metadata IS DISTINCT FROM saved.source_metadata THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_ACTOR_POINT_METADATA_CHANGED';END IF;
 RETURN;END IF;
 IF FOUND OR md5(body)<>'a86d63e3f5f90bb62e3a9386b74aaa16' THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_ACTOR_POINT_BASELINE_CHANGED';END IF;
 INSERT INTO private.ws_sector_actor_point_rollback_v1 VALUES(identity::text,body,'',metadata,admin_metadata);
 EXECUTE $candidate$CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid)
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
$candidate$;
 UPDATE private.ws_sector_actor_point_rollback_v1 SET optimized_definition=pg_get_functiondef(identity) WHERE signature=identity::text;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_ACTOR_POINT_METADATA_CHANGED';END IF;
END;$patch$;
