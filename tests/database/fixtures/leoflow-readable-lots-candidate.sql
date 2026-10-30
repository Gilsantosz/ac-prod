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
$function$
