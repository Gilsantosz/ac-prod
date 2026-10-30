-- Staging-only reconciliation of a gap between the versioned 16/10 patch
-- and the audited 18/10 baseline. The exact original and resulting hashes and
-- existing sealed contracts must match. No production data or privilege changes.
DO $before$
BEGIN
 IF md5(pg_get_functiondef('public.current_profile_readable_lot_ids()'::regprocedure))<>'c3ccb7a03b2c37fcc7976a3212c7f944'
  OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1()
 THEN RAISE EXCEPTION 'CAPACITY_READ_SCOPE_LINEAGE_DRIFT'; END IF;
END $before$;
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
$function$;

DO $seal$
DECLARE previous jsonb; revised jsonb; changed integer;
BEGIN
 IF md5(pg_get_functiondef('public.current_profile_readable_lot_ids()'::regprocedure))<>'cbeccbbf968b7e613273d0025243004b'
 THEN RAISE EXCEPTION 'CAPACITY_READ_SCOPE_PATCH_HASH_CHANGED'; END IF;
 SELECT contract INTO previous FROM private.collection_piece_status_scope_contract_v1 WHERE singleton FOR UPDATE;
 IF (SELECT count(*) FROM jsonb_array_elements(previous->'functions') v
  WHERE v->>'signature'='public.current_profile_readable_lot_ids()' AND v->>'body_md5'='c3ccb7a03b2c37fcc7976a3212c7f944')<>1
 THEN RAISE EXCEPTION 'CAPACITY_READ_SCOPE_SEALED_ENTRY_DRIFT'; END IF;
 SELECT jsonb_agg(CASE WHEN v->>'signature'='public.current_profile_readable_lot_ids()'
  THEN jsonb_set(v,'{body_md5}',to_jsonb('cbeccbbf968b7e613273d0025243004b'::text)) ELSE v END ORDER BY ordinal)
 INTO revised FROM jsonb_array_elements(previous->'functions') WITH ORDINALITY entries(v,ordinal);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised)
 WHERE singleton AND contract=previous;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1()
 THEN RAISE EXCEPTION 'CAPACITY_READ_SCOPE_RECONCILIATION_FAILED'; END IF;
END $seal$;
