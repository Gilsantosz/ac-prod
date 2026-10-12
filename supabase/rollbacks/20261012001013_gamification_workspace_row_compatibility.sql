-- Restores only the helper call. This deliberately restores the previous bug;
-- use only together with a compatible reader rollback. Does not alter data/RLS.
DO $rollback$
DECLARE
  fn oid := to_regprocedure('public.get_gamification_production_v1(date,date)');
  definition text;
  repaired_call constant text := 'public.gamification_quantity_v1(jsonb_populate_record(NULL::public.production_entries, to_jsonb(p)))';
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'Gamification ranking function missing'; END IF;
  SELECT pg_get_functiondef(fn) INTO definition;
  IF (length(definition)-length(replace(definition,repaired_call,'')))/length(repaired_call)<>1 THEN
    RAISE EXCEPTION 'Unexpected ranking definition; inspect before rollback';
  END IF;
  EXECUTE replace(definition,repaired_call,'public.gamification_quantity_v1(p)');
END;
$rollback$;
