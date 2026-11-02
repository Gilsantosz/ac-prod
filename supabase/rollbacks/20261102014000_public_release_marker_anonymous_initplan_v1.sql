BEGIN;
SET LOCAL search_path=pg_catalog,public,pg_temp;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $marker_rollback$
DECLARE saved record;actual jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'PUBLIC_MARKER_OWNER_REQUIRED';END IF;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='public_release_anonymous_initplan_v1' FOR UPDATE;
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') INTO STRICT actual
 FROM pg_proc p WHERE p.oid='public.get_public_collection_release()'::regprocedure;
 IF actual=saved.before_snapshot THEN RETURN;END IF;
 IF actual IS DISTINCT FROM saved.after_snapshot THEN RAISE EXCEPTION 'PUBLIC_MARKER_ROLLBACK_DRIFT';END IF;
 EXECUTE saved.before_snapshot->>'definition';
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') INTO STRICT actual
 FROM pg_proc p WHERE p.oid='public.get_public_collection_release()'::regprocedure;
 IF actual IS DISTINCT FROM saved.before_snapshot THEN RAISE EXCEPTION 'PUBLIC_MARKER_ROLLBACK_POSTFLIGHT';END IF;
END $marker_rollback$;
NOTIFY pgrst,'reload schema';
COMMIT;
