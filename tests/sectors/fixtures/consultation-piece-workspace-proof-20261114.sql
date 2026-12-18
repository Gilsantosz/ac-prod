-- Definição vigente em produção (uozuzdfvnufsjsonswag) em 14/11/2026, lida com
-- pg_get_functiondef. md5(prosrc) = 9834e57a4042c8b2b21f9da882cc4389.
CREATE OR REPLACE FUNCTION private.consultation_piece_workspace_proven_v2()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 -- A caller input or cached actor never establishes this proof. Keep the real
 -- public-table RLS in force; this only avoids repeating an equivalent check.
 IF current_user<>'authenticated'
 OR NOT row_security_active('public.production_pieces'::regclass)
 OR NOT has_table_privilege(current_user,'public.production_pieces','SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_ownership_v2'),'SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_unowned_v2'),'SELECT')
 THEN RETURN false; END IF;
 IF NOT coalesce((SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner)='postgres'
 FROM pg_class c WHERE c.oid='public.production_pieces'::regclass),false)
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='public.production_pieces'::regclass
 AND p.polname='workspace_selected_read' AND NOT p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[]
 AND p.polwithcheck IS NULL AND md5(pg_get_expr(p.polqual,p.polrelid))='f5b4b1199e7325c018d93965a87f993b')
 OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('private.ws_ownership')
 AND c.contype='p' AND NOT c.condeferrable AND c.convalidated
 AND pg_get_constraintdef(c.oid)='PRIMARY KEY (relation_name, resource_id)')
 OR EXISTS(SELECT 1 FROM (VALUES
('private.ws_authorized_ownership_v2','8efa08ac8e8859a4cfe16c69e08c3bd7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}'),
('private.ws_authorized_unowned_v2','6f3e3c496d3cd6bf1d89d2953c283bf7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}')
 ) expected(identity,source_md5,acl) LEFT JOIN pg_class c ON c.oid=to_regclass(expected.identity)
 WHERE c.oid IS NULL OR c.relkind<>'v' OR pg_get_userbyid(c.relowner)<>'postgres'
 OR c.reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=false']::text[]
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(c.relacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR md5(pg_get_viewdef(c.oid))<>expected.source_md5)
 OR EXISTS(SELECT 1 FROM (VALUES
('private.sector_is_admin()','0ac32eb1efc30d0b4f6cac4714b6d011','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.sector_can_read(uuid)','8d8bf6ceea2c176163f05e977c3cd766','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.ws_requested_sector()','3cc1b6b86cdf27afea9b6b537fcaa0a9','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.ws_matches_in_sector(uuid,text,jsonb)','37db56c663b5bbb8fc68a82b34de25db','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.file_job_actor_v1()','bb4248067dcbb8b214271be717658214','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres}','plpgsql'),
('private.file_job_sector_v1()','f978308e2acc96da9f1f206f2ab620ae','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres}','plpgsql'),
('auth.uid()','cdef18c69c4f4cbbced2eaf81e628b49','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql'),
('auth.role()','f31486fed08a7402e89d4aa71b0ad273','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql')
 ) expected(identity,source_md5,owner,definer,volatility,config,acl,language)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.identity)
 LEFT JOIN pg_language l ON l.oid=p.prolang
 WHERE p.oid IS NULL OR md5(p.prosrc)<>expected.source_md5
 OR pg_get_userbyid(p.proowner)<>expected.owner OR p.prosecdef<>expected.definer
 OR p.provolatile::text<>expected.volatility OR p.proconfig IS DISTINCT FROM expected.config
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(p.proacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR l.lanname<>expected.language OR p.proisstrict OR p.proretset OR p.proleakproof
 OR p.proparallel<>'u' OR p.prosupport<>0)
 THEN RETURN false; END IF;
 BEGIN
  RETURN auth.uid() IS NOT NULL AND auth.role()='authenticated' AND private.ws_requested_sector() IS NOT NULL;
 EXCEPTION WHEN data_exception OR insufficient_privilege THEN RETURN false;
 END;
END $function$;
