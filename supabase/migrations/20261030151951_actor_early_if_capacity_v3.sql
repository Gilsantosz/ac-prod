-- Return a real Auth UID before planning the protected headless job lookup.
-- No authority cache, claims, grants, RLS policy, resource data or generation changes.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $actor_pre$
DECLARE b jsonb;a jsonb;f jsonb;j jsonb;s jsonb;snap jsonb;e record;entries jsonb;
BEGIN
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ACTOR_BRANCH_CONTRACT_DRIFT'; END IF;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 SELECT before_snapshot,after_snapshot INTO b,a FROM private.file_job_contract_journal_v1 WHERE name='actor_early_if_capacity_v3' FOR UPDATE;
 IF FOUND THEN
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF b->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.before_md5
 OR b->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(b->'functions'->e.identity->>'definition')
 OR b->'functions'->e.identity->>'language' IS DISTINCT FROM e.language
 OR (a IS NOT NULL AND (a->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.after_md5
 OR a->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(a->'functions'->e.identity->>'definition')
 OR a->'functions'->e.identity->>'language' IS DISTINCT FROM 'plpgsql'
 OR a->'functions'->e.identity->'catalog' IS DISTINCT FROM b->'functions'->e.identity->'catalog'))
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_SNAPSHOT_DRIFT: %',e.identity; END IF;
 END LOOP;
 IF snap IS NOT DISTINCT FROM b OR snap IS NOT DISTINCT FROM a THEN RETURN;END IF;
 RAISE EXCEPTION 'ACTOR_BRANCH_REAPPLY_DRIFT';END IF;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF f->e.identity->>'source_md5' IS DISTINCT FROM e.before_md5 OR f->e.identity->>'language' IS DISTINCT FROM e.language
 OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(e.identity)
 AND pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef=e.definer AND p.provolatile='s'
 AND p.proacl::text IS NOT DISTINCT FROM e.acl AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 AND NOT p.proisstrict AND NOT p.proretset AND NOT p.proleakproof AND p.proparallel='u' AND p.prosupport=0)
 OR EXISTS(SELECT 1 FROM private.file_job_function_journal_v1 WHERE identity=e.identity)
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_BASELINE_DRIFT: %',e.identity;END IF;
 END LOOP;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot) VALUES('actor_early_if_capacity_v3',snap);
END $actor_pre$;
CREATE OR REPLACE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NOT NULL THEN RETURN actor;END IF;
 RETURN (SELECT j.created_by FROM private.file_job_context_v1 c
 JOIN private.file_jobs_v1 j ON j.id=c.job_id AND j.execution_token=c.execution_token
 WHERE c.txid=txid_current() AND j.lease_until>clock_timestamp()
 AND j.state IN('validating','processing') AND private.file_job_context_trusted_v1());
END
$function$;
CREATE OR REPLACE FUNCTION private.file_job_sector_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE result uuid;
BEGIN
 IF auth.uid() IS NOT NULL THEN RETURN NULL;END IF;
 SELECT j.sector_id INTO result FROM private.file_job_context_v1 c
 JOIN private.file_jobs_v1 j ON j.id=c.job_id AND j.execution_token=c.execution_token
 WHERE c.txid=txid_current() AND j.lease_until>clock_timestamp()
 AND j.state IN('validating','processing') AND private.file_job_context_trusted_v1();
 RETURN result;
END
$function$;
CREATE OR REPLACE FUNCTION private.consultation_piece_workspace_proven_v2() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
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
('private.sector_can_read(uuid)','c7d62a202e7d73cb408fe3380ceb2699','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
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
END $proof$;

DO $actor_post$
DECLARE b jsonb;a jsonb;f jsonb;j jsonb;s jsonb;snap jsonb;e record;entries jsonb;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='actor_early_if_capacity_v3' FOR UPDATE;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF b->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.before_md5
 OR b->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(b->'functions'->e.identity->>'definition')
 OR b->'functions'->e.identity->>'language' IS DISTINCT FROM e.language
 OR (a IS NOT NULL AND (a->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.after_md5
 OR a->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(a->'functions'->e.identity->>'definition')
 OR a->'functions'->e.identity->>'language' IS DISTINCT FROM 'plpgsql'
 OR a->'functions'->e.identity->'catalog' IS DISTINCT FROM b->'functions'->e.identity->'catalog'))
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_SNAPSHOT_DRIFT: %',e.identity; END IF;
 END LOOP;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 IF a IS NOT NULL AND snap IS NOT DISTINCT FROM a THEN RETURN;END IF;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF f->e.identity->>'source_md5' IS DISTINCT FROM e.after_md5 OR f->e.identity->>'language' IS DISTINCT FROM 'plpgsql'
 OR f->e.identity->'catalog' IS DISTINCT FROM b->'functions'->e.identity->'catalog'
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_AFTER_DRIFT: %',e.identity;END IF;
 IF e.definer AND ((SELECT count(*) FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') x
 WHERE x->>'signature'=e.identity AND x->>'body_md5'=b->'functions'->e.identity->>'definition_md5') IS DISTINCT FROM 1::bigint)
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_SEAL_REQUIRED: %',e.identity;END IF;
 END LOOP;
 IF j IS DISTINCT FROM b->'function_journal' OR s IS DISTINCT FROM b->'status_contract' THEN RAISE EXCEPTION 'ACTOR_BRANCH_ENVELOPE_DRIFT';END IF;
 SELECT jsonb_agg(CASE WHEN x->>'signature' IN('private.file_job_actor_v1()','private.file_job_sector_v1()')
 THEN jsonb_set(x,'{body_md5}',f->(x->>'signature')->'definition_md5') ELSE x END ORDER BY n)
 INTO entries FROM jsonb_array_elements(s->'contract'->'functions') WITH ORDINALITY v(x,n);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ACTOR_BRANCH_CONTRACT_DRIFT'; END IF;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=snap WHERE name='actor_early_if_capacity_v3';
END $actor_post$;
COMMIT;
