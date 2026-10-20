CREATE POLICY alert_logs_scoped_read ON public.alert_logs AS PERMISSIVE FOR SELECT TO authenticated USING(((has_permission('view_mes_alerts'::text) OR has_permission('resolve_mes_alerts'::text)) AND (current_profile_has_global_cell_access() OR profile_can_access_cell(cell))));
CREATE POLICY sector_read_boundary ON public.alert_logs AS RESTRICTIVE FOR SELECT TO authenticated USING(((NOT ( SELECT private.sector_access_is_enforced() AS sector_access_is_enforced)) OR ( SELECT private.sector_is_admin() AS sector_is_admin) OR (lower(regexp_replace(btrim(cell), '\s+'::text, ' '::text, 'g'::text)) IN ( SELECT private.sector_readable_cell_keys() AS sector_readable_cell_keys))));
CREATE POLICY workspace_selected_read ON public.alert_logs AS RESTRICTIVE FOR SELECT TO authenticated USING(((EXISTS ( SELECT 1
   FROM private.ws_authorized_ownership_v2 a
  WHERE ((a.relation_name = 'alert_logs'::text) AND (a.resource_id = (alert_logs.id)::text)))) OR (EXISTS ( SELECT 1
   FROM private.ws_authorized_unowned_v2 u
  WHERE ((u.relation_name = 'alert_logs'::text) AND (u.resource_id = alert_logs.id))))));
CREATE POLICY lots_read ON public.production_lots FOR SELECT TO authenticated USING(private.sector_can_read(sector_id) AND(private.ws_requested_sector() IS NULL OR sector_id=private.ws_requested_sector()));
CREATE POLICY pieces_read ON public.production_pieces FOR SELECT TO authenticated USING(private.sector_can_read(sector_id) AND(private.ws_requested_sector() IS NULL OR sector_id=private.ws_requested_sector()));
CREATE POLICY batch_read ON public.promob_import_batches FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.production_lots l WHERE l.pcp_import_batch_id=promob_import_batches.id));
CREATE VIEW sector_workspace.production_lots WITH(security_barrier=true,security_invoker=true) AS SELECT * FROM public.production_lots;
CREATE VIEW sector_workspace.production_pieces WITH(security_barrier=true,security_invoker=true) AS SELECT * FROM public.production_pieces;
GRANT USAGE ON SCHEMA public,private,auth,sector_workspace TO authenticated,anon,service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace TO authenticated;
GRANT SELECT ON private.ws_authorized_unowned_v2,private.ws_authorized_ownership_v2 TO authenticated;
