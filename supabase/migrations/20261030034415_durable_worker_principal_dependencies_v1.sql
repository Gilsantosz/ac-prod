BEGIN;
-- Additive repair for real headless consumers. Browser Auth retains precedence;
-- no JWT setting, request role or user-supplied principal is manufactured.
DO $principal_dependencies$
DECLARE saved jsonb; functions jsonb:='[]'; after_functions jsonb:='[]'; item record; before_def text;
 before_metadata jsonb; current_metadata jsonb; replacement text; before_view text; after_view text;
 view_metadata jsonb; revised jsonb; entry jsonb; actual_hash text; slot integer;
BEGIN
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_BASELINE_DRIFT'; END IF;
 -- Block new canonical checkpoints while this atomic dependency graph changes.
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 saved:=(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE);
 FOR item IN SELECT * FROM (VALUES
  ('private.ws_matches_in_sector(uuid,text,jsonb)','4fb2b9d34beab8ef8debd73e879a36fe'),
  ('private.sector_is_admin()','17ed9c5caee1bdc0ea8a19a82fba5a68'),
  ('private.sector_legacy_current_profile_has_global_cell_access()','6814d91f0bd38fa500c573d0dce737e7'),
  ('private.file_job_actor_v1()','e244278271863ece47c0c1f9784ea367'),
  ('private.file_job_sector_v1()','e6792e1b6484d94e9460ee2b7a8c485c')) targets(identity,expected_hash) LOOP
  SELECT pg_get_functiondef(p.oid),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO before_def,before_metadata FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity);
  IF md5(before_def) IS DISTINCT FROM item.expected_hash OR before_metadata->>'owner'<>'postgres' THEN
   RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_FUNCTION_DRIFT: %',item.identity; END IF;
  functions:=functions||jsonb_build_array(jsonb_build_object('identity',item.identity,'definition',before_def,'body_hash',md5(before_def),'metadata',before_metadata));
 END LOOP;
 SELECT pg_get_viewdef(c.oid,true),jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions)
 INTO before_view,view_metadata FROM pg_class c WHERE c.oid='private.ws_authorized_ownership_v2'::regclass;
 IF md5(before_view) IS DISTINCT FROM '24afd3e8c462486e3238c284a36619f8' OR view_metadata->>'owner'<>'postgres' THEN
  RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_VIEW_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('worker_principal_dependencies_v1',jsonb_build_object('status_contract',saved,'functions',functions,
  'view',jsonb_build_object('identity','private.ws_authorized_ownership_v2','definition',before_view,'body_hash',md5(before_view),'metadata',view_metadata)));
 FOR entry IN SELECT value FROM jsonb_array_elements(functions) LOOP
  replacement:=entry->>'definition';
  IF entry->>'identity'='private.file_job_actor_v1()' THEN
   replacement:=replace(replacement,'SELECT coalesce((SELECT j.created_by','SELECT CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE (SELECT j.created_by');
   replacement:=replace(replacement,'private.file_job_context_trusted_v1()),auth.uid())','private.file_job_context_trusted_v1()) END');
  ELSIF entry->>'identity'='private.file_job_sector_v1()' THEN
   replacement:=replace(replacement,'WHERE c.txid=txid_current()','WHERE auth.uid() IS NULL AND c.txid=txid_current()');
  ELSE replacement:=replace(replacement,'auth.uid()','private.file_job_actor_v1()'); END IF;
  IF replacement=entry->>'definition' THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_REWRITE_MISSING: %',entry->>'identity'; END IF;
  EXECUTE replacement;
  SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO current_metadata FROM pg_proc p WHERE p.oid=to_regprocedure(entry->>'identity');
  IF current_metadata IS DISTINCT FROM entry->'metadata' THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_METADATA_CHANGED'; END IF;
  after_functions:=after_functions||jsonb_build_array(jsonb_build_object('identity',entry->>'identity','body_hash',md5(pg_get_functiondef(to_regprocedure(entry->>'identity'))),'metadata',current_metadata));
 END LOOP;
 after_view:=replace(before_view,'auth.uid()','private.file_job_actor_v1()');
 IF after_view=before_view THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_VIEW_REWRITE_MISSING'; END IF;
 EXECUTE 'CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2 WITH(security_barrier=true,security_invoker=false) AS '||after_view;
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions)
 INTO current_metadata FROM pg_class c WHERE c.oid='private.ws_authorized_ownership_v2'::regclass;
 IF current_metadata IS DISTINCT FROM view_metadata THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_VIEW_METADATA_CHANGED'; END IF;
 -- Refresh only these sealed dependency body hashes. Envelope, policy and table
 -- authority remain untouched and are revalidated by both real validators.
 SELECT jsonb_agg(CASE WHEN updated.value IS NOT NULL THEN jsonb_set(old.value,'{body_md5}',updated.value->'body_hash') ELSE old.value END ORDER BY old.ordinality)
 INTO revised FROM jsonb_array_elements(saved->'contract'->'functions') WITH ORDINALITY old(value,ordinality)
 LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(after_functions) WHERE value->>'identity'=old.value->>'signature') updated ON true;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised) WHERE singleton;
 SELECT jsonb_agg(CASE WHEN value->>'name'='private.ws_authorized_ownership_v2' THEN jsonb_set(value,'{body_md5}',to_jsonb(md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true)))) ELSE value END ORDER BY ordinality)
 INTO revised FROM jsonb_array_elements(saved->'contract'->'views') WITH ORDINALITY;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{views}',revised) WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_POSTFLIGHT_FAILED'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object(
  'status_contract',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton),'functions',after_functions,
  'view',jsonb_build_object('identity','private.ws_authorized_ownership_v2','body_hash',md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true)),'metadata',view_metadata))
 WHERE name='worker_principal_dependencies_v1';
END $principal_dependencies$;
COMMIT;
