CREATE OR REPLACE FUNCTION public.current_profile_readable_order_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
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
  RETURN QUERY EXECUTE $scope$
    WITH allowed AS MATERIALIZED (SELECT unnest($1::text[]) AS name),
    allowed_lots AS MATERIALIZED (SELECT unnest($2::uuid[]) AS id),
    accessible AS (
      SELECT entry.production_order_id AS id FROM sector_workspace.production_entries entry
      JOIN allowed ON allowed.name=entry.cell
      UNION
      SELECT coalesce(lot.production_order_id,lot.order_id) FROM sector_workspace.production_lots lot
      JOIN allowed_lots ON allowed_lots.id=lot.id
    )
    SELECT orders.id FROM sector_workspace.production_orders orders JOIN accessible ON accessible.id=orders.id
  $scope$ USING allowed_cells,allowed_lots;
END;
$function$
