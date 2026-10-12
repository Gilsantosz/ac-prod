-- Emergency function rollback only; does not delete assignment or operator data.
-- This restores the previous behavior, including the original optional-primary
-- defect. Prefer a forward correction if any new problem is discovered.
DO $rollback$
DECLARE
  routine regprocedure := to_regprocedure('public.admin_upsert_operator(uuid,jsonb)');
  definition text;
  needle constant text := 'coalesce(requested.machine_id = v_primary_machine_id, false)';
BEGIN
  IF routine IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_PRIMARY_MACHINE_RPC_MISSING';
  END IF;
  definition := pg_get_functiondef(routine);
  IF md5(definition) <> '6452a63f3c32ca856d0ec41c856b3649' THEN
    RAISE EXCEPTION 'OPERATOR_PRIMARY_MACHINE_ROLLBACK_DRIFT';
  END IF;
  IF (length(definition) - length(replace(definition, needle, ''))) / length(needle) <> 1 THEN
    RAISE EXCEPTION 'OPERATOR_PRIMARY_MACHINE_ROLLBACK_PATCH_COUNT';
  END IF;
  EXECUTE replace(definition, needle, 'requested.machine_id = v_primary_machine_id');
END
$rollback$;
