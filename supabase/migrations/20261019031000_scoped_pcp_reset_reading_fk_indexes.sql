-- Source-row deletion checks these nullable FKs for every reading/entry.
-- Partial indexes avoid rescanning the remaining production history per row.
-- Existing indexes already cover piece_id, tag, lot and collection-event FKs.
DO $migration$
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  CREATE INDEX IF NOT EXISTS idx_pcp_reset_entries_rework_reading
    ON public.production_entries(rework_of_reading_id) WHERE rework_of_reading_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_pcp_reset_entries_correction
    ON public.production_entries(correction_of) WHERE correction_of IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_pcp_reset_readings_entry
    ON public.production_stage_readings(production_entry_id) WHERE production_entry_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_pcp_reset_readings_rework
    ON public.production_stage_readings(rework_of_reading_id) WHERE rework_of_reading_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_pcp_reset_items_rejection_reading
    ON public.production_lot_items(last_rejection_reading_id) WHERE last_rejection_reading_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_pcp_reset_events_legacy_reading
    ON public.production_events(legacy_stage_reading_id) WHERE legacy_stage_reading_id IS NOT NULL;
END
$migration$;
