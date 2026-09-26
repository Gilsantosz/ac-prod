-- Piece validation and genealogical lookups must start at piece_id. The
-- existing unique approved index excludes NULL step_name and cannot serve
-- all of these lookups; the cell/lot index has piece_id only in third place.
BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE INDEX idx_stage_readings_piece_status
  ON public.production_stage_readings (piece_id, status) INCLUDE (step_name)
  WHERE piece_id IS NOT NULL;
COMMIT;
