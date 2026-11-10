SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='20s';
CREATE INDEX IF NOT EXISTS consultation_planned_stage_lookup_v3 ON public.production_pieces(lot_id,current_stage,id) WHERE is_active IS TRUE AND (status IS NULL OR lower(btrim(status)) NOT IN('cancelled','canceled','replaced'));
CREATE INDEX IF NOT EXISTS consultation_completed_piece_lookup_v3 ON public.production_pieces(lot_id,id) INCLUDE(pcp_import_batch_id,route_steps,completed_steps) WHERE is_active IS TRUE AND status='completed' AND packaging_status='packed';
CREATE INDEX IF NOT EXISTS consultation_completed_evidence_lookup_v3 ON private.external_packaging_decisions(piece_id,import_id,root_piece_id) INCLUDE(route_prefix) WHERE processed AND action='complete' AND result='externally_completed';
CREATE INDEX IF NOT EXISTS rework_original_piece_lookup_v1 ON public.rework_orders(original_piece_id);
CREATE INDEX IF NOT EXISTS rework_replacement_piece_lookup_v1 ON public.rework_orders(replacement_piece_id);
