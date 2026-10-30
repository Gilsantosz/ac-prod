-- Return a real Auth UID before planning the protected headless job lookup.
-- No authority cache, claims, grants, RLS policy, resource data or generation changes.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $actor_rollback$
DECLARE b jsonb;a jsonb;f jsonb;j jsonb;s jsonb;snap jsonb;e record;entries jsonb;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='actor_early_if_capacity_v3' FOR UPDATE;
 IF a IS NULL THEN RAISE EXCEPTION 'ACTOR_BRANCH_AFTER_SNAPSHOT_REQUIRED';END IF;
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
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ACTOR_BRANCH_CONTRACT_DRIFT'; END IF;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 IF snap IS NOT DISTINCT FROM b THEN RETURN;END IF;
 IF snap IS DISTINCT FROM a THEN RAISE EXCEPTION 'ACTOR_BRANCH_ROLLBACK_DRIFT';END IF;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP EXECUTE b->'functions'->e.identity->>'definition';END LOOP;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=b->'status_contract'->'contract',envelope=b->'status_contract'->'envelope' WHERE singleton;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ACTOR_BRANCH_CONTRACT_DRIFT'; END IF;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 IF snap IS DISTINCT FROM b THEN RAISE EXCEPTION 'ACTOR_BRANCH_ROLLBACK_VERIFY_FAILED';END IF;
END $actor_rollback$;
-- Keep supplemental and all twenty parent snapshots for reconciliation.
COMMIT;
