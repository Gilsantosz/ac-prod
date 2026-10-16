-- Consultation reads the PCP source embedded for each piece. A NULL source
-- cell used to call can_access_production_lot once per item, repeating the
-- entire lot authorization graph and exceeding PostgREST's statement timeout.
-- Reuse the authorized lot set once per statement for consultation accounts.
-- Other accounts retain their original policy, including all write policies.
ALTER POLICY production_lot_items_scoped_read ON public.production_lot_items
USING (
  CASE WHEN (SELECT public.can_view_order_consultation()) THEN
    (SELECT public.current_profile_has_global_cell_access())
    OR public.profile_can_access_cell(current_cell)
    OR lot_id IN (SELECT public.current_profile_readable_lot_ids())
  ELSE
    public.current_profile_has_global_cell_access()
    OR public.profile_can_access_cell(current_cell)
    OR (nullif(btrim(current_cell), '') IS NULL AND public.can_access_production_lot(lot_id))
  END
);
