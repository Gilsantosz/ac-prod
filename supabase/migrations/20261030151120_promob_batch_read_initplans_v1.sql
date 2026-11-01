-- Evaluate the existing row-independent header grants once per statement.
-- The formula, restrictive workspace boundary, roles and write policies stay.
BEGIN;
SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $batch_read_initplans$
DECLARE p pg_policy; before_state jsonb; after_state jsonb; saved_before jsonb; saved_after jsonb;
 table_state jsonb; other_policies jsonb; helper_state jsonb; before_qual text; have_journal boolean;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_AUTHORITY_DRIFT'; END IF;
 LOCK TABLE public.promob_import_batches IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO STRICT p FROM pg_policy WHERE polrelid='public.promob_import_batches'::regclass AND polname='promob_batches_select';
 IF p.polcmd<>'r' OR NOT p.polpermissive OR p.polwithcheck IS NOT NULL
 OR p.polroles IS DISTINCT FROM ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[] THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_POLICY_METADATA_DRIFT'; END IF;
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,
  'forced',c.relforcerowsecurity,'options',c.reloptions,'kind',c.relkind)
 INTO STRICT table_state FROM pg_class c WHERE c.oid=p.polrelid;
 IF table_state->>'owner'<>'postgres' OR table_state->>'kind'<>'r'
 OR table_state->'rls'<>'true'::jsonb OR table_state->'forced'<>'false'::jsonb THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_TABLE_METADATA_DRIFT'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') INTO other_policies
 FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname;
 SELECT jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(f.oid),
  'catalog',to_jsonb(f)) ORDER BY v.identity) INTO helper_state
 FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity)
 LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity);
 IF EXISTS(SELECT 1 FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity)
  LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity)
  WHERE f.oid IS NULL OR pg_get_userbyid(f.proowner)<>'postgres' OR f.provolatile<>'s' OR NOT f.prosecdef) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_HELPER_METADATA_DRIFT'; END IF;
 before_qual:=pg_get_expr(p.polqual,p.polrelid);
 before_state:=jsonb_build_object('qual',before_qual,'qual_md5',md5(before_qual),'policy_metadata',to_jsonb(p)-'polqual',
  'table',table_state,'other_policies',other_policies,'helpers',helper_state);
 SELECT before_snapshot,after_snapshot INTO saved_before,saved_after
 FROM private.file_job_contract_journal_v1 WHERE name='promob_batch_read_initplans_v1' FOR UPDATE;
 have_journal:=FOUND;
 IF have_journal THEN
  IF saved_before->>'qual_md5' IS DISTINCT FROM '88325deb16bc7841136b2e5c98b704e4'
  OR saved_after->>'qual_md5' IS DISTINCT FROM 'ce8997ab91af82d6b68459b75676b928' THEN
   RAISE EXCEPTION 'PROMOB_READ_INITPLAN_JOURNAL_DRIFT'; END IF;
  IF before_state=saved_after THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved_before THEN RAISE EXCEPTION 'PROMOB_READ_INITPLAN_REAPPLY_DRIFT'; END IF;
 END IF;
 IF md5(before_qual) IS DISTINCT FROM '88325deb16bc7841136b2e5c98b704e4' THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_QUAL_DRIFT'; END IF;
 IF NOT have_journal THEN
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
  VALUES('promob_batch_read_initplans_v1',before_state);
 END IF;
 ALTER POLICY promob_batches_select ON public.promob_import_batches USING (
  (SELECT public.has_permission('view_traceability')) OR (SELECT public.has_permission('view_pcp'))
  OR (SELECT public.get_my_role()) IN ('admin','manager')
 );
 SELECT * INTO STRICT p FROM pg_policy WHERE polrelid='public.promob_import_batches'::regclass AND polname='promob_batches_select';
 after_state:=jsonb_build_object('qual',pg_get_expr(p.polqual,p.polrelid),'qual_md5',md5(pg_get_expr(p.polqual,p.polrelid)),
  'policy_metadata',to_jsonb(p)-'polqual',
  'table',(SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,
   'forced',c.relforcerowsecurity,'options',c.reloptions,'kind',c.relkind) FROM pg_class c WHERE c.oid=p.polrelid),
  'other_policies',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname),
  'helpers',(SELECT jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(f.oid),'catalog',to_jsonb(f)) ORDER BY v.identity)
    FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity) LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity)));
 IF after_state->>'qual_md5' IS DISTINCT FROM 'ce8997ab91af82d6b68459b75676b928'
 OR after_state->'policy_metadata' IS DISTINCT FROM before_state->'policy_metadata'
 OR after_state->'table' IS DISTINCT FROM before_state->'table'
 OR after_state->'helpers' IS DISTINCT FROM before_state->'helpers'
 OR (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname) IS DISTINCT FROM other_policies
 OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_POSTFLIGHT_DRIFT'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='promob_batch_read_initplans_v1';
END $batch_read_initplans$;
COMMIT;
