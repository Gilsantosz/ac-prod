-- Reuse only the SQL plan; current Auth UID, cells and lot IDs bind on every call.
-- Preserve NULL-auth denial, all public RLS, all20 durable journal entries and data.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $orders_pre$
DECLARE b jsonb;a jsonb;d text;src text;m jsonb;catalog jsonb;j jsonb;s jsonb;
BEGIN
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ORDER_SCOPE_CONTRACT_DRIFT';END IF;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_order_ids()'::regprocedure;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 f;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT before_snapshot,after_snapshot INTO b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_orders_static_scope_v1' FOR UPDATE;
 IF FOUND THEN
  IF b->>'definition_md5' IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2' OR md5(b->>'definition') IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2'
   OR b->>'source_md5' IS DISTINCT FROM '6dbd4da490f2dee42cb2fd3b160440e6' OR a->>'definition_md5' IS DISTINCT FROM '47223a926cb11f49f61f433b82fbe3eb'
   OR a->>'source_md5' IS DISTINCT FROM '836bc024187e84f60406bbcbe28973ab' THEN RAISE EXCEPTION 'ORDER_SCOPE_SNAPSHOT_DRIFT';END IF;
  IF md5(d)=a->>'definition_md5' AND src=a->>'source_md5' AND m=a->'metadata' AND catalog=a->'catalog'
  AND j=a->'function_journal' AND s=a->'status_contract' THEN RETURN;END IF;
  IF md5(d)=b->>'definition_md5' AND src=b->>'source_md5' AND m=b->'metadata' AND catalog=b->'catalog'
  AND j=b->'function_journal' AND s=b->'status_contract' THEN RETURN;END IF;
  RAISE EXCEPTION 'ORDER_SCOPE_REAPPLY_DRIFT';
 END IF;
 IF md5(d) IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2' OR src IS DISTINCT FROM '6dbd4da490f2dee42cb2fd3b160440e6'
 OR m->>'owner' IS DISTINCT FROM 'postgres'
 OR m->'config' IS DISTINCT FROM to_jsonb(ARRAY['search_path=pg_catalog, public']::text[])
 OR EXISTS(SELECT 1 FROM private.file_job_function_journal_v1 WHERE identity='public.current_profile_readable_order_ids()')
 THEN RAISE EXCEPTION 'ORDER_SCOPE_BASELINE_DRIFT';END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('readable_orders_static_scope_v1',jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'function_journal',j,'status_contract',s));
END $orders_pre$;
CREATE OR REPLACE FUNCTION public.current_profile_readable_order_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE allowed_cells text[]; allowed_lots uuid[];
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    RETURN QUERY SELECT id FROM sector_workspace.production_orders;
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_lots := ARRAY(SELECT public.current_profile_readable_lot_ids());
  RETURN QUERY 
    WITH allowed AS MATERIALIZED (SELECT unnest(allowed_cells) AS name),
    authorized_lots AS MATERIALIZED (SELECT unnest(allowed_lots) AS id),
    accessible AS (
      SELECT entry.production_order_id AS id FROM sector_workspace.production_entries entry
      JOIN allowed ON allowed.name=entry.cell WHERE entry.cell=ANY(allowed_cells)
      UNION
      SELECT coalesce(lot.production_order_id,lot.order_id) FROM sector_workspace.production_lots lot
      JOIN authorized_lots ON authorized_lots.id=lot.id WHERE lot.id=ANY(allowed_lots)
    )
    SELECT orders.id FROM sector_workspace.production_orders orders WHERE orders.id=ANY(ARRAY(SELECT accessible.id FROM accessible))
  ;
END;
$function$;
DO $orders_post$
DECLARE b jsonb;a jsonb;d text;src text;m jsonb;catalog jsonb;j jsonb;s jsonb;entries jsonb;cfg jsonb:=to_jsonb(ARRAY['search_path=pg_catalog, public','plan_cache_mode=force_generic_plan']::text[]);
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_orders_static_scope_v1' FOR UPDATE;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_order_ids()'::regprocedure;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 f;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 IF a IS NOT NULL AND md5(d)=a->>'definition_md5' AND src=a->>'source_md5' AND m=a->'metadata'
 AND catalog=a->'catalog' AND j=a->'function_journal' AND s=a->'status_contract' THEN RETURN;END IF;
 IF md5(d) IS DISTINCT FROM '47223a926cb11f49f61f433b82fbe3eb' OR src IS DISTINCT FROM '836bc024187e84f60406bbcbe28973ab'
 OR m IS DISTINCT FROM jsonb_set(b->'metadata','{config}',cfg) OR catalog IS DISTINCT FROM b->'catalog'
 OR j IS DISTINCT FROM b->'function_journal' OR s IS DISTINCT FROM b->'status_contract'
 THEN RAISE EXCEPTION 'ORDER_SCOPE_AFTER_DRIFT';END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e WHERE e->>'signature'='public.current_profile_readable_order_ids()') IS DISTINCT FROM 1::bigint
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e
 WHERE e->>'signature'='public.current_profile_readable_order_ids()' AND e->>'body_md5'='6f6f3236ed771a5c1b605e7d04c658a2'
 AND e->'config'=b->'metadata'->'config') THEN RAISE EXCEPTION 'ORDER_SCOPE_SEAL_REQUIRED';END IF;
 SELECT jsonb_agg(CASE WHEN e->>'signature'='public.current_profile_readable_order_ids()'
 THEN jsonb_set(jsonb_set(e,'{body_md5}',to_jsonb(md5(d))),'{config}',cfg) ELSE e END ORDER BY n)
 INTO entries FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') WITH ORDINALITY a(e,n);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ORDER_SCOPE_CONTRACT_DRIFT';END IF;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'function_journal',j,'status_contract',s) WHERE name='readable_orders_static_scope_v1';
END $orders_post$;
COMMIT;
