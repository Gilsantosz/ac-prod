-- Reuse the catalog query's SPI plan, never its authorization result.
-- The six current owners, RLS flags, policies and three roles' ACLs are read
-- on every call. Actor, lease, token and profile checks remain unchanged.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $context_plan$
DECLARE original text; source text; metadata jsonb; after_metadata jsonb;
 saved jsonb; before_state jsonb; after_state jsonb; journal record; revised jsonb; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped'))
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'CONTEXT_PLAN_DRAIN_REQUIRED'; END IF;
 SELECT pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc'-'prolang' INTO STRICT original,source,metadata
 FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT saved FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 before_state:=jsonb_build_object('definition',original,'metadata',metadata,'status_contract',saved);
 SELECT * INTO journal FROM private.file_job_contract_journal_v1 WHERE name='context_plan_reuse_v1' FOR UPDATE;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_BASELINE_DRIFT'; END IF;
 IF FOUND THEN
  IF journal.before_snapshot IS NULL OR journal.after_snapshot IS NULL THEN RAISE EXCEPTION 'CONTEXT_PLAN_INCOMPLETE_JOURNAL'; END IF;
  IF before_state=journal.after_snapshot THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM journal.before_snapshot THEN RAISE EXCEPTION 'CONTEXT_PLAN_REAPPLY_DRIFT'; END IF;
 END IF;
 IF md5(original)<>'86a385e81e1ef764b24620f028c77b55' OR md5(source)<>'a4f1e5aadaf09d91747a46714f645266'
 OR metadata->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres')
 OR metadata->>'prosecdef'<>'true' OR metadata->>'provolatile'<>'s'
 OR metadata->'proconfig' IS DISTINCT FROM '["search_path=pg_catalog"]'::jsonb
 OR metadata->'proacl' IS DISTINCT FROM '["postgres=X/postgres"]'::jsonb
 OR NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_BASELINE_DRIFT'; END IF;
 IF journal.name IS NULL THEN INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot) VALUES('context_plan_reuse_v1',before_state); END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS %L',E'\nBEGIN\n RETURN ('||btrim(source)||E');\nEND\n');
 SELECT to_jsonb(p)-'prosrc'-'prolang' INTO STRICT after_metadata FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 IF after_metadata IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'CONTEXT_PLAN_METADATA_DRIFT'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(saved->'contract'->'functions') e WHERE e->>'signature'='private.file_job_context_trusted_v1()')<>1 THEN RAISE EXCEPTION 'CONTEXT_PLAN_SEAL_ENTRY_DRIFT'; END IF;
 SELECT jsonb_agg(CASE WHEN e->>'signature'='private.file_job_context_trusted_v1()' THEN jsonb_set(e,'{body_md5}',to_jsonb(md5(pg_get_functiondef('private.file_job_context_trusted_v1()'::regprocedure)))) ELSE e END ORDER BY ordinality)
 INTO revised FROM jsonb_array_elements(saved->'contract'->'functions') WITH ORDINALITY entries(e,ordinality);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised) WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_POSTFLIGHT_FAILED'; END IF;
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc'-'prolang',
 'status_contract',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton))
 INTO STRICT after_state FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 IF journal.after_snapshot IS NOT NULL AND after_state IS DISTINCT FROM journal.after_snapshot THEN RAISE EXCEPTION 'CONTEXT_PLAN_REAPPLY_POSTFLIGHT_DRIFT'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='context_plan_reuse_v1';
END $context_plan$;
COMMIT;
