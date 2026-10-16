-- Restore the original read policy; workspace and write policies are untouched.
ALTER POLICY production_lot_items_scoped_read ON public.production_lot_items
USING (
  public.current_profile_has_global_cell_access()
  OR public.profile_can_access_cell(current_cell)
  OR (nullif(btrim(current_cell), '') IS NULL AND public.can_access_production_lot(lot_id))
);
