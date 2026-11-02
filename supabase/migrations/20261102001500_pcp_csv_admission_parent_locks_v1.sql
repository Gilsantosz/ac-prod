-- Preserve the PCP writer mutex while allowing the CSV receipt's stable-key
-- reference. Processing/lifecycle authorization and the 500ms budget remain.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $admission_locks$
DECLARE item record; definition text; source text; metadata jsonb; before_state jsonb; after_state jsonb;
 saved record; old_fragment text; new_fragment text; rewritten text; changed integer; slot integer; cache_ok boolean;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'ADMISSION_LOCK_OWNER_REQUIRED'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped') OR lease_until IS NOT NULL)
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'ADMISSION_LOCK_DRAIN_REQUIRED'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'ADMISSION_LOCK_BASELINE_DRIFT'; END IF;
 IF to_regprocedure('private.consultation_cache_proven_v3()') IS NOT NULL THEN
  EXECUTE 'SELECT private.consultation_cache_proven_v3()' INTO cache_ok;
  IF cache_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ADMISSION_LOCK_CACHE_DRIFT'; END IF;
 END IF;
 SELECT jsonb_build_object('functions',jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') ORDER BY v.identity),
  'function_journal',(SELECT to_jsonb(j) FROM private.file_job_function_journal_v1 j WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'))
 INTO before_state FROM(VALUES('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'),('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'))v(identity)
 JOIN pg_proc p ON p.oid=to_regprocedure(v.identity);
 SELECT * INTO saved FROM private.file_job_contract_journal_v1 WHERE name='pcp_csv_admission_parent_locks_v1' FOR UPDATE;
 IF FOUND THEN
  IF saved.before_snapshot IS NULL OR saved.after_snapshot IS NULL THEN RAISE EXCEPTION 'ADMISSION_LOCK_INCOMPLETE_JOURNAL'; END IF;
  IF before_state=saved.after_snapshot THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved.before_snapshot THEN RAISE EXCEPTION 'ADMISSION_LOCK_REAPPLY_DRIFT'; END IF;
 END IF;
 IF (before_state->'function_journal'->>'after_hash') IS DISTINCT FROM 'fd9ba08dd9fc377eec98e432f672ec95'
 THEN RAISE EXCEPTION 'ADMISSION_LOCK_PCP_JOURNAL_DRIFT'; END IF;
 FOR item IN SELECT * FROM(VALUES
  ('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)','27be9fae96048e96c84230ec64cd6e0d','fd9ba08dd9fc377eec98e432f672ec95',
   '["postgres=X/postgres","service_role=X/postgres","authenticated=X/postgres"]'::jsonb,
   E'  FROM sector_workspace.promob_import_batches\n  WHERE id = p_batch_id\n  FOR UPDATE;',
   E'  FROM sector_workspace.promob_import_batches\n  WHERE id = p_batch_id\n  FOR NO KEY UPDATE;'),
  ('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)','c4389e7d631d52f2a54f87c03b876037','7f432190d9e3768e66796830fce6a302',
   '["postgres=X/postgres","authenticated=X/postgres"]'::jsonb,
   E' PERFORM 1 FROM public.promob_import_batches WHERE id=p_batch_id FOR SHARE;',
   E' PERFORM 1 FROM public.promob_import_batches WHERE id=p_batch_id FOR KEY SHARE;\n -- Recheck live authority after acquiring the stable parent reference.\n selected:=private.file_job_authorize_v1(p_batch_id,''external_preview'');')
 )v(identity,source_md5,definition_md5,acl,before_fragment,after_fragment) LOOP
  SELECT pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT definition,source,metadata
  FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity);
  IF md5(source) IS DISTINCT FROM item.source_md5 OR md5(definition) IS DISTINCT FROM item.definition_md5
  OR metadata->'proacl' IS DISTINCT FROM item.acl OR metadata->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres')
  OR metadata->>'prosecdef'<>'true' OR metadata->>'provolatile'<>'v'
  OR cardinality(string_to_array(source,item.before_fragment))<>2 THEN
   RAISE EXCEPTION 'ADMISSION_LOCK_SOURCE_DRIFT: %',item.identity USING DETAIL=jsonb_build_object(
    'source_md5',md5(source),'definition_md5',md5(definition),'acl',metadata->'proacl',
    'owner_oid',metadata->>'proowner','owner',pg_get_userbyid((metadata->>'proowner')::oid),
    'definer',metadata->>'prosecdef','volatility',metadata->>'provolatile',
    'fragment_parts',cardinality(string_to_array(source,item.before_fragment)))::text;
  END IF;
  rewritten:=replace(definition,item.before_fragment,item.after_fragment);EXECUTE rewritten;
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity)) IS DISTINCT FROM metadata
  OR (SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure(item.identity)) IS DISTINCT FROM replace(source,item.before_fragment,item.after_fragment)
  THEN RAISE EXCEPTION 'ADMISSION_LOCK_UNEXPECTED_FUNCTION_CHANGE'; END IF;
 END LOOP;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))
 WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)' AND after_hash='fd9ba08dd9fc377eec98e432f672ec95';
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RAISE EXCEPTION 'ADMISSION_LOCK_FUNCTION_JOURNAL_COUNT'; END IF;
 SELECT jsonb_build_object('functions',jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') ORDER BY v.identity),
  'function_journal',(SELECT to_jsonb(j) FROM private.file_job_function_journal_v1 j WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'))
 INTO after_state FROM(VALUES('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'),('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'))v(identity)
 JOIN pg_proc p ON p.oid=to_regprocedure(v.identity);
 IF saved.after_snapshot IS NOT NULL AND after_state IS DISTINCT FROM saved.after_snapshot THEN RAISE EXCEPTION 'ADMISSION_LOCK_REAPPLY_POSTFLIGHT_DRIFT'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'ADMISSION_LOCK_POSTFLIGHT_DRIFT'; END IF;
 IF to_regprocedure('private.consultation_cache_proven_v3()') IS NOT NULL THEN
  EXECUTE 'SELECT private.consultation_cache_proven_v3()' INTO cache_ok;
  IF cache_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ADMISSION_LOCK_CACHE_POSTFLIGHT_DRIFT'; END IF;
 END IF;
 IF saved.name IS NULL THEN INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('pcp_csv_admission_parent_locks_v1',before_state,after_state); ELSE UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='pcp_csv_admission_parent_locks_v1'; END IF;
END $admission_locks$;
NOTIFY pgrst,'reload schema';
COMMIT;
