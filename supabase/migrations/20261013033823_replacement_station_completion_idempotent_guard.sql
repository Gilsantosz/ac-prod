-- The reading trigger can finish the replacement before the collector's
-- explicit final update. Allow that completed -> completed update through
-- the same station-only checks, while preserving managerial approval guards.
DO $migration$
DECLARE
  routine regprocedure := to_regprocedure('public.enforce_replacement_approval_permission()');
  definition text;
  needle constant text := $$AND OLD.status IN ('released', 'in_production')$$;
  replacement constant text := $$AND (OLD.status IN ('released', 'in_production') OR (OLD.status = 'completed' AND NEW.status = 'completed'))$$;
BEGIN
  IF routine IS NULL THEN RAISE EXCEPTION 'REPLACEMENT_STATION_GUARD_MISSING'; END IF;
  definition := pg_get_functiondef(routine);
  IF position(replacement IN definition) > 0 AND position(needle IN definition) = 0 THEN RETURN; END IF;
  IF md5(definition) <> '9938bffa4c031fc70cb02a3189903b02'
     OR (length(definition)-length(replace(definition,needle,'')))/length(needle) <> 1 THEN
    RAISE EXCEPTION 'REPLACEMENT_STATION_GUARD_DRIFT';
  END IF;
  EXECUTE replace(definition,needle,replacement);
END
$migration$;
