-- Desfaz 20261203050000_readable_scope_fast_paths_v1.sql: devolve as
-- definições exatas de antes.
set local lock_timeout = '3s';

create or replace function public.current_profile_readable_order_ids()
returns setof uuid
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
set plan_cache_mode to 'force_generic_plan'
as $function$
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

drop function if exists private.ws_orders_in_requested_sector_v1(uuid[]);

alter policy production_lots_scoped_read on public.production_lots
  using ((id in (select public.current_profile_readable_lot_ids() as current_profile_readable_lot_ids)));

create or replace function public.get_active_mes_alert_count_v1()
returns bigint
language sql
stable
set search_path to 'public', 'pg_temp'
as $function$
 SELECT count(*) FROM sector_workspace.alert_logs a
 WHERE (a.resolved IS FALSE OR a.resolved IS NULL)
$function$;
