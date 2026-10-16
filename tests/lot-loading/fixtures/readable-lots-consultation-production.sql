CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE allowed_cells text[];
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    RETURN QUERY SELECT id FROM sector_workspace.production_lots;
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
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
  $scope$ USING allowed_cells;
END;
$function$
