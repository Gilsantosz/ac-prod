-- Desfaz 20261220172000_quality_nc_lot_order_customer_v1: remove o gatilho e a função que
-- completam lote, pedido e cliente da NC. Os campos já preenchidos nas NCs ficam como estão.
DROP TRIGGER IF EXISTS trg_enrich_quality_nonconformity_context ON public.quality_nonconformities;
DROP FUNCTION IF EXISTS public.enrich_quality_nonconformity_context();
