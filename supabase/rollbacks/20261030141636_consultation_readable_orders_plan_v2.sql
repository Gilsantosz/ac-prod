-- Reuse only the SQL plan; current Auth UID, cells and lot IDs bind on every call.
-- Preserve NULL-auth denial, all public RLS, all20 durable journal entries and data.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $orders_rollback$
DECLARE b jsonb;a jsonb;d text;src text;m jsonb;catalog jsonb;j jsonb;s jsonb;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_orders_static_scope_v1' FOR UPDATE;
 IF b->>'definition_md5' IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2' OR md5(b->>'definition') IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2'
 OR b->>'source_md5' IS DISTINCT FROM '6dbd4da490f2dee42cb2fd3b160440e6' OR a->>'definition_md5' IS DISTINCT FROM '47223a926cb11f49f61f433b82fbe3eb'
 OR a->>'source_md5' IS DISTINCT FROM '836bc024187e84f60406bbcbe28973ab' THEN RAISE EXCEPTION 'ORDER_SCOPE_ROLLBACK_SNAPSHOT_DRIFT';END IF;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ORDER_SCOPE_CONTRACT_DRIFT';END IF;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_order_ids()'::regprocedure;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 f;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 IF md5(d)=b->>'definition_md5' AND src=b->>'source_md5' AND m=b->'metadata' AND catalog=b->'catalog'
 AND j=b->'function_journal' AND s=b->'status_contract' THEN RETURN;END IF;
 IF md5(d) IS DISTINCT FROM a->>'definition_md5' OR src IS DISTINCT FROM a->>'source_md5'
 OR m IS DISTINCT FROM a->'metadata' OR catalog IS DISTINCT FROM a->'catalog'
 OR j IS DISTINCT FROM a->'function_journal' OR s IS DISTINCT FROM a->'status_contract'
 THEN RAISE EXCEPTION 'ORDER_SCOPE_ROLLBACK_DRIFT';END IF;
 EXECUTE b->>'definition';
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=b->'status_contract'->'contract',envelope=b->'status_contract'->'envelope' WHERE singleton;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ORDER_SCOPE_CONTRACT_DRIFT';END IF;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_order_ids()'::regprocedure;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 f;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 IF md5(d) IS DISTINCT FROM b->>'definition_md5' OR src IS DISTINCT FROM b->>'source_md5'
 OR m IS DISTINCT FROM b->'metadata' OR catalog IS DISTINCT FROM b->'catalog'
 OR j IS DISTINCT FROM b->'function_journal' OR s IS DISTINCT FROM b->'status_contract'
 THEN RAISE EXCEPTION 'ORDER_SCOPE_ROLLBACK_VERIFY_FAILED';END IF;
END $orders_rollback$;
-- Retain supplemental and all20 parent snapshots for reconciliation.
COMMIT;
