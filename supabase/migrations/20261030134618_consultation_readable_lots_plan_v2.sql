-- Reuse a generic SQL plan while binding the current cell/stage authorization
-- on every call. No actor/data cache and no public RLS or industrial changes.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $read_scope_pre$
DECLARE b jsonb;a jsonb;s jsonb;j private.file_job_function_journal_v1;m jsonb;d text;src text;catalog jsonb;
BEGIN
 IF NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'READ_SCOPE_BASELINE_DRIFT';END IF;
 SELECT * INTO STRICT j FROM private.file_job_function_journal_v1 WHERE identity='public.current_profile_readable_lot_ids()' FOR UPDATE;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT before_snapshot,after_snapshot INTO b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_static_scope_v1' FOR UPDATE;
 IF FOUND THEN
  IF a IS NULL OR b->>'definition_md5' IS DISTINCT FROM 'acd425c5066cc7e8f8f802e0af10f9bd'
  OR b->>'source_md5' IS DISTINCT FROM '7cb2468327dafe3069bcd07b4d4a50fd'
  OR a->>'definition_md5' IS DISTINCT FROM '3f9fb788cba948304eb7bb7babb500b6'
  OR a->>'source_md5' IS DISTINCT FROM '3c19c05c4214818324065c6a5645a445'
  THEN RAISE EXCEPTION 'READ_SCOPE_REAPPLY_DRIFT';END IF;
  IF md5(d)=a->>'definition_md5' AND src=a->>'source_md5' AND m=a->'metadata' AND catalog=a->'catalog'
  AND to_jsonb(j)=a->'parent_journal' AND s=a->'status_contract' THEN RETURN;END IF;
  IF md5(d)=b->>'definition_md5' AND src=b->>'source_md5' AND m=b->'metadata' AND catalog=b->'catalog'
  AND to_jsonb(j)=b->'parent_journal' AND s=b->'status_contract' THEN RETURN;END IF;
  RAISE EXCEPTION 'READ_SCOPE_REAPPLY_CURRENT_DRIFT';
 END IF;
 IF md5(d) IS DISTINCT FROM 'acd425c5066cc7e8f8f802e0af10f9bd'
 OR src IS DISTINCT FROM '7cb2468327dafe3069bcd07b4d4a50fd'
 OR j.after_hash IS DISTINCT FROM md5(d) OR j.metadata IS DISTINCT FROM m
 OR md5(j.definition) IS DISTINCT FROM j.before_hash OR m->>'owner' IS DISTINCT FROM 'postgres'
 OR m->'config' IS DISTINCT FROM to_jsonb(ARRAY['search_path=pg_catalog, public']::text[])
 THEN RAISE EXCEPTION 'READ_SCOPE_PARENT_DRIFT';END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('readable_lots_static_scope_v1',jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'parent_journal',to_jsonb(j),'status_contract',s));
END $read_scope_pre$;
CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE allowed_cells text[]; allowed_stages text[];
BEGIN
  IF (SELECT private.file_job_actor_v1()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    RETURN QUERY SELECT id FROM sector_workspace.production_lots;
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_stages := CASE WHEN public.can_view_order_consultation() THEN
    ARRAY(SELECT DISTINCT public.canonical_production_stage_name(name)
      FROM unnest(allowed_cells) AS cells(name)
      WHERE public.canonical_production_stage_name(name) IS NOT NULL)
    ELSE ARRAY[]::text[] END;
  -- Bind the real scope so the planner can choose indexed lookups for one
  -- physical cell instead of a generic plan that scans every station.
  RETURN QUERY 
    WITH allowed AS MATERIALIZED (SELECT unnest(allowed_cells) AS name),
    accessible AS (
      SELECT lot.id FROM sector_workspace.production_lots lot JOIN allowed ON allowed.name=lot.current_cell WHERE lot.current_cell=ANY(allowed_cells)
      UNION
      SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell
      WHERE item.current_cell=ANY(allowed_cells)
      UNION
      SELECT planned.id FROM sector_workspace.production_lots planned
      JOIN private.ws_ownership parent_scope
        ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
      WHERE nullif(btrim(planned.current_cell),'') IS NULL
        AND EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND (piece.status IS NULL OR lower(btrim(piece.status)) NOT IN ('cancelled','canceled','replaced'))
            AND piece.current_stage=ANY(allowed_stages)
            AND piece.current_stage=ANY(coalesce(piece.route_steps,ARRAY[]::text[]))
        )
      UNION
      -- Retain consultation access after an officially reconciled piece reaches
      -- Concluída. The ledger replaces the prior current-stage evidence only;
      -- page, sector, original route and completed-prefix checks remain required.
      SELECT planned.id FROM sector_workspace.production_lots planned
      JOIN private.ws_ownership parent_scope
        ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
      WHERE nullif(btrim(planned.current_cell),'') IS NULL
        AND EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          JOIN private.external_packaging_decisions decision
            ON decision.piece_id=piece.id AND decision.processed AND decision.action='complete' AND decision.result='externally_completed'
          JOIN private.external_packaging_imports imported
            ON imported.id=decision.import_id AND imported.state='completed'
            AND imported.batch_id=piece.pcp_import_batch_id AND imported.batch_id=planned.pcp_import_batch_id
            AND imported.sector_id=parent_scope.sector_id
          JOIN public.production_pieces original ON original.id=decision.root_piece_id
            AND original.pcp_import_batch_id=imported.batch_id AND original.lot_id=planned.id
          JOIN private.ws_ownership original_scope
            ON original_scope.relation_name='production_pieces' AND original_scope.resource_id=original.id::text
            AND original_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND piece.status='completed' AND piece.packaging_status='packed'
            AND cardinality(decision.route_prefix)>0
            AND piece.route_steps[1:cardinality(decision.route_prefix)]=decision.route_prefix
            AND public.normalize_route_step_code(decision.route_prefix[cardinality(decision.route_prefix)])='packaging'
            AND NOT EXISTS (
              SELECT 1 FROM unnest(decision.route_prefix) prefix(step)
              WHERE public.normalize_route_step_code(prefix.step)='shipping'
                OR NOT (prefix.step=ANY(coalesce(piece.completed_steps,ARRAY[]::text[])))
                OR NOT EXISTS (
                  SELECT 1 FROM private.external_packaging_evidence evidence
                  WHERE evidence.import_id=imported.id AND evidence.piece_id=piece.id
                    AND evidence.step_code=public.normalize_route_step_code(prefix.step)
                )
            )
            AND EXISTS (
              SELECT 1 FROM unnest(coalesce(original.route_steps,ARRAY[]::text[])) route(step)
              WHERE public.canonical_production_stage_name(route.step)=ANY(allowed_stages)
                AND EXISTS (
                  SELECT 1 FROM unnest(decision.route_prefix) audited(step)
                  WHERE public.canonical_production_stage_name(audited.step)=public.canonical_production_stage_name(route.step)
                )
            )
        )
      UNION
      SELECT route.lot_id FROM sector_workspace.production_routes route JOIN allowed ON allowed.name=route.cell_name WHERE route.cell_name=ANY(allowed_cells)
      UNION
      SELECT reading.lot_id FROM sector_workspace.production_stage_readings reading JOIN allowed ON allowed.name=reading.cell_name WHERE reading.cell_name=ANY(allowed_cells)
      UNION
      SELECT event.lot_id FROM sector_workspace.production_collection_events event JOIN allowed ON allowed.name=event.cell_name WHERE event.cell_name=ANY(allowed_cells)
      UNION
      SELECT lot.id FROM sector_workspace.production_entries entry JOIN allowed ON allowed.name=entry.cell
      JOIN sector_workspace.production_lots lot ON coalesce(lot.production_order_id,lot.order_id)=entry.production_order_id WHERE entry.cell=ANY(allowed_cells)
    )
    SELECT lot.id FROM sector_workspace.production_lots lot JOIN accessible ON accessible.id=lot.id
  ;
END;
$function$;
DO $read_scope_post$
DECLARE b jsonb;a jsonb;m jsonb;expected jsonb;d text;src text;s jsonb;entries jsonb;j jsonb;catalog jsonb;
cfg jsonb:=to_jsonb(ARRAY['search_path=pg_catalog, public','plan_cache_mode=force_generic_plan']::text[]);
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_static_scope_v1' FOR UPDATE;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT to_jsonb(f) INTO STRICT j FROM private.file_job_function_journal_v1 f WHERE identity='public.current_profile_readable_lot_ids()' FOR UPDATE;
 IF a IS NOT NULL AND md5(d)=a->>'definition_md5' AND src=a->>'source_md5'
 AND m=a->'metadata' AND catalog=a->'catalog' AND j=a->'parent_journal' AND s=a->'status_contract' THEN RETURN;END IF;
 expected:=jsonb_set(b->'metadata','{config}',cfg);
 IF src IS DISTINCT FROM '3c19c05c4214818324065c6a5645a445'
 OR md5(d) IS DISTINCT FROM '3f9fb788cba948304eb7bb7babb500b6'
 OR m IS DISTINCT FROM expected OR catalog IS DISTINCT FROM b->'catalog'
 OR j IS DISTINCT FROM b->'parent_journal' OR s IS DISTINCT FROM b->'status_contract'
 THEN RAISE EXCEPTION 'READ_SCOPE_AFTER_DRIFT';END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e
 WHERE e->>'signature'='public.current_profile_readable_lot_ids()') IS DISTINCT FROM 1::bigint
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e
 WHERE e->>'signature'='public.current_profile_readable_lot_ids()'
 AND e->>'body_md5'=b->>'definition_md5' AND e->'config'=b->'metadata'->'config')
 THEN RAISE EXCEPTION 'READ_SCOPE_SEAL_REQUIRED';END IF;
 SELECT jsonb_agg(CASE WHEN e->>'signature'='public.current_profile_readable_lot_ids()'
 THEN jsonb_set(jsonb_set(e,'{body_md5}',to_jsonb(md5(d))),'{config}',cfg) ELSE e END ORDER BY n)
 INTO entries FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') WITH ORDINALITY a(e,n);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(d),metadata=m WHERE identity='public.current_profile_readable_lot_ids()';
 IF NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'READ_SCOPE_POSTFLIGHT';END IF;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton;
 SELECT to_jsonb(f) INTO STRICT j FROM private.file_job_function_journal_v1 f WHERE identity='public.current_profile_readable_lot_ids()';
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'parent_journal',j,'status_contract',s) WHERE name='readable_lots_static_scope_v1';
END $read_scope_post$;
COMMIT;
