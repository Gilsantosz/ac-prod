-- The audited image-key migration requires the existing backend RPC grant.
-- Restore only that grant after confirming its exact function and authorization.
DO $image_acl_lineage$
DECLARE target regprocedure:='public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure;
BEGIN
 IF md5(pg_get_functiondef(target)) NOT IN('d86339b2f54d61c909112d3aa7d50387','fd35deea9e9b9ff6b74fed0dd20ae59a')
 OR NOT coalesce((SELECT prosecdef AND pg_get_userbyid(proowner)='postgres'
   AND NOT EXISTS(SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0) FROM pg_proc WHERE oid=target),false)
 OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR has_function_privilege('anon',target,'EXECUTE')
 THEN RAISE EXCEPTION 'CAPACITY_IMAGE_RPC_AUTHORIZATION_DRIFT'; END IF;
 GRANT EXECUTE ON FUNCTION public.set_pcp_image_edges(uuid,text[],integer,text) TO service_role;
END $image_acl_lineage$;
