-- Reuse a generic SQL plan while binding the current cell/stage authorization
-- on every call. No actor/data cache and no public RLS or industrial changes.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $read_scope_rollback$
DECLARE b jsonb;a jsonb;s jsonb;j jsonb;m jsonb;d text;src text;catalog jsonb;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_static_scope_v1' FOR UPDATE;
 IF b->>'definition_md5' IS DISTINCT FROM 'acd425c5066cc7e8f8f802e0af10f9bd'
 OR b->>'source_md5' IS DISTINCT FROM '7cb2468327dafe3069bcd07b4d4a50fd'
 OR md5(b->>'definition') IS DISTINCT FROM b->>'definition_md5'
 OR a->>'definition_md5' IS DISTINCT FROM '3f9fb788cba948304eb7bb7babb500b6'
 OR a->>'source_md5' IS DISTINCT FROM '3c19c05c4214818324065c6a5645a445'
 THEN RAISE EXCEPTION 'READ_SCOPE_ROLLBACK_SNAPSHOT_DRIFT';END IF;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT to_jsonb(f) INTO STRICT j FROM private.file_job_function_journal_v1 f WHERE identity='public.current_profile_readable_lot_ids()' FOR UPDATE;
 IF md5(d)=b->>'definition_md5' AND src=b->>'source_md5' AND m=b->'metadata'
 AND catalog=b->'catalog' AND j=b->'parent_journal' AND s=b->'status_contract'
 AND coalesce(private.file_job_context_trusted_v1(),false)
 AND coalesce(private.collection_piece_status_contract_valid_v1(),false)
 AND coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RETURN;END IF;
 IF md5(d) IS DISTINCT FROM a->>'definition_md5' OR src IS DISTINCT FROM a->>'source_md5'
 OR m IS DISTINCT FROM a->'metadata' OR catalog IS DISTINCT FROM a->'catalog'
 OR j IS DISTINCT FROM a->'parent_journal' OR s IS DISTINCT FROM a->'status_contract'
 OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false)
 THEN RAISE EXCEPTION 'READ_SCOPE_ROLLBACK_CURRENT_DRIFT';END IF;
 EXECUTE b->>'definition';
 UPDATE private.file_job_function_journal_v1 SET after_hash=b->'parent_journal'->>'after_hash',metadata=b->'parent_journal'->'metadata' WHERE identity='public.current_profile_readable_lot_ids()';
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=b->'status_contract'->'contract',envelope=b->'status_contract'->'envelope' WHERE singleton;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton;
 SELECT to_jsonb(f) INTO STRICT j FROM private.file_job_function_journal_v1 f WHERE identity='public.current_profile_readable_lot_ids()';
 IF md5(d) IS DISTINCT FROM b->>'definition_md5' OR src IS DISTINCT FROM b->>'source_md5'
 OR m IS DISTINCT FROM b->'metadata' OR catalog IS DISTINCT FROM b->'catalog'
 OR j IS DISTINCT FROM b->'parent_journal' OR s IS DISTINCT FROM b->'status_contract'
 OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false)
 THEN RAISE EXCEPTION 'READ_SCOPE_ROLLBACK_POSTFLIGHT';END IF;
END $read_scope_rollback$;
-- Preserve both historical supplemental snapshots for reconciliation.
COMMIT;
