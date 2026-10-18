BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Preserve authorized consultation after an audited external completion.
-- Business records, permissions, evidence and retained source files are untouched.
DO $guard$
DECLARE identity regprocedure:='public.current_profile_readable_lot_ids()'::regprocedure; entry jsonb; n integer; current_hash text;
BEGIN
 IF NOT coalesce((SELECT pg_get_userbyid(proowner)='postgres' AND prosecdef AND provolatile='s'
   AND proconfig=ARRAY['search_path=pg_catalog, public']::text[]
   AND proacl::text='{postgres=X/postgres,service_role=X/postgres,anon=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=identity),false)
 OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'OFFICIAL_COMPLETED_LOT_CONTRACT_CHANGED';
 END IF;
 current_hash:=md5(pg_get_functiondef(identity));
 IF current_hash NOT IN('cbeccbbf968b7e613273d0025243004b','302558b0dc8d922ed9c382d4ab87f389') THEN RAISE EXCEPTION 'OFFICIAL_COMPLETED_LOT_SOURCE_CHANGED'; END IF;
 PERFORM 1 FROM private.collection_piece_status_scope_contract_v1 WHERE singleton FOR UPDATE;
 SELECT count(*),min(value::text)::jsonb INTO n,entry
 FROM private.collection_piece_status_scope_contract_v1 snapshot,
   LATERAL jsonb_array_elements(snapshot.contract->'functions') value
 WHERE snapshot.singleton AND value->>'signature'='public.current_profile_readable_lot_ids()';
 IF n<>1 OR entry->>'body_md5' IS DISTINCT FROM current_hash THEN RAISE EXCEPTION 'OFFICIAL_COMPLETED_LOT_ENTRY_CHANGED'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE allowed_cells text[]; allowed_stages text[];
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN; END IF;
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
  RETURN QUERY EXECUTE $scope$
    WITH allowed AS MATERIALIZED (SELECT unnest($1::text[]) AS name),
    accessible AS (
      SELECT lot.id FROM sector_workspace.production_lots lot JOIN allowed ON allowed.name=lot.current_cell
      UNION
      SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell
      WHERE item.current_cell=ANY($1::text[])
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
            AND piece.current_stage=ANY($2::text[])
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
              WHERE public.canonical_production_stage_name(route.step)=ANY($2::text[])
                AND EXISTS (
                  SELECT 1 FROM unnest(decision.route_prefix) audited(step)
                  WHERE public.canonical_production_stage_name(audited.step)=public.canonical_production_stage_name(route.step)
                )
            )
        )
      UNION
      SELECT route.lot_id FROM sector_workspace.production_routes route JOIN allowed ON allowed.name=route.cell_name
      UNION
      SELECT reading.lot_id FROM sector_workspace.production_stage_readings reading JOIN allowed ON allowed.name=reading.cell_name
      UNION
      SELECT event.lot_id FROM sector_workspace.production_collection_events event JOIN allowed ON allowed.name=event.cell_name
      UNION
      SELECT lot.id FROM sector_workspace.production_entries entry JOIN allowed ON allowed.name=entry.cell
      JOIN sector_workspace.production_lots lot ON coalesce(lot.production_order_id,lot.order_id)=entry.production_order_id
    )
    SELECT lot.id FROM sector_workspace.production_lots lot JOIN accessible ON accessible.id=lot.id
  $scope$ USING allowed_cells,allowed_stages;
END;
$function$

;
DO $seal$
DECLARE saved record; revised jsonb; n integer;
BEGIN
 IF md5(pg_get_functiondef('public.current_profile_readable_lot_ids()'::regprocedure)) IS DISTINCT FROM '302558b0dc8d922ed9c382d4ab87f389' THEN
  RAISE EXCEPTION 'OFFICIAL_COMPLETED_LOT_PATCH_HASH_CHANGED';
 END IF;
 SELECT contract,envelope INTO saved FROM private.collection_piece_status_scope_contract_v1 WHERE singleton FOR UPDATE;
 SELECT jsonb_agg(CASE WHEN value->>'signature'='public.current_profile_readable_lot_ids()'
   THEN jsonb_set(value,'{body_md5}',to_jsonb('302558b0dc8d922ed9c382d4ab87f389'::text)) ELSE value END ORDER BY ordinal)
 INTO revised FROM jsonb_array_elements(saved.contract->'functions') WITH ORDINALITY entries(value,ordinal);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised)
 WHERE singleton AND contract=saved.contract AND envelope=saved.envelope;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1()
 OR NOT coalesce((SELECT pg_get_userbyid(proowner)='postgres' AND prosecdef AND provolatile='s'
   AND proconfig=ARRAY['search_path=pg_catalog, public']::text[]
   AND proacl::text='{postgres=X/postgres,service_role=X/postgres,anon=X/postgres,authenticated=X/postgres}'
   FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure),false) THEN
  RAISE EXCEPTION 'OFFICIAL_COMPLETED_LOT_POSTFLIGHT_FAILED';
 END IF;
END $seal$;

COMMIT;

