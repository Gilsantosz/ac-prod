BEGIN;
SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback_batch_read_initplans$
DECLARE p pg_policy; saved private.file_job_contract_journal_v1; actual jsonb;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 LOCK TABLE public.promob_import_batches IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='promob_batch_read_initplans_v1' FOR UPDATE;
 SELECT * INTO STRICT p FROM pg_policy WHERE polrelid='public.promob_import_batches'::regclass AND polname='promob_batches_select';
 SELECT jsonb_build_object('qual',pg_get_expr(p.polqual,p.polrelid),'qual_md5',md5(pg_get_expr(p.polqual,p.polrelid)),
  'policy_metadata',to_jsonb(p)-'polqual',
  'table',(SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,
   'forced',c.relforcerowsecurity,'options',c.reloptions,'kind',c.relkind) FROM pg_class c WHERE c.oid=p.polrelid),
  'other_policies',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname),
  'helpers',(SELECT jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(f.oid),'catalog',to_jsonb(f)) ORDER BY v.identity)
    FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity) LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity))) INTO actual;
 IF saved.before_snapshot->>'qual_md5' IS DISTINCT FROM '88325deb16bc7841136b2e5c98b704e4'
 OR saved.after_snapshot->>'qual_md5' IS DISTINCT FROM 'ce8997ab91af82d6b68459b75676b928' THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_ROLLBACK_JOURNAL_DRIFT'; END IF;
 IF actual=saved.before_snapshot THEN RETURN; END IF;
 IF actual IS DISTINCT FROM saved.after_snapshot THEN RAISE EXCEPTION 'PROMOB_READ_INITPLAN_ROLLBACK_DRIFT'; END IF;
 EXECUTE 'ALTER POLICY promob_batches_select ON public.promob_import_batches USING ('||(saved.before_snapshot->>'qual')||')';
 IF (SELECT md5(pg_get_expr(x.polqual,x.polrelid)) FROM pg_policy x WHERE x.oid=p.oid)
  IS DISTINCT FROM saved.before_snapshot->>'qual_md5'
 OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
END $rollback_batch_read_initplans$;
COMMIT;
