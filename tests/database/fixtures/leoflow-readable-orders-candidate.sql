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
$function$
