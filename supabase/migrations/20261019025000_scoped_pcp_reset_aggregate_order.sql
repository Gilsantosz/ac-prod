-- Remove derived stage summaries before their source readings. The live legacy
-- AFTER DELETE trigger updates the existing summary; updating a summary whose
-- last_reading_id was just deleted raises 23503 before ON DELETE SET NULL runs.
-- Keep the trigger, FK, permissions and the selected-lot transaction intact.
DO $migration$
DECLARE
  definition text;
  anchor constant text := ' DELETE FROM public.production_stage_readings WHERE id=ANY(v_readings);';
  replacement constant text := E' -- Delete selected derived summaries before legacy reading triggers run.\n DELETE FROM public.production_lot_stage_aggregates WHERE lot_id=ANY(v_lots);\n DELETE FROM public.production_stage_readings WHERE id=ANY(v_readings);';
BEGIN
  definition := pg_get_functiondef('public.apply_pcp_lot_reset_v1(uuid[],text,uuid)'::regprocedure);
  IF md5(definition) <> '5047e63b95bb2b607abe5b8e09124e7a' THEN
    RAISE EXCEPTION 'SCOPED_PCP_RESET_BASELINE_CHANGED';
  END IF;
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1 THEN
    RAISE EXCEPTION 'SCOPED_PCP_RESET_DELETE_ANCHOR_CHANGED';
  END IF;
  EXECUTE replace(definition,anchor,replacement);
END
$migration$;
