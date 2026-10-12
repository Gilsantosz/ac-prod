-- "Nenhuma" is a valid primary-machine choice even with authorized machines.
-- Preserve the current function, its scope checks, grants and assignment history.
DO $migration$
DECLARE
  routine regprocedure := to_regprocedure('public.admin_upsert_operator(uuid,jsonb)');
  definition text;
  needle constant text := 'requested.machine_id = v_primary_machine_id';
  replacement constant text := 'coalesce(requested.machine_id = v_primary_machine_id, false)';
BEGIN
  IF routine IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_PRIMARY_MACHINE_RPC_MISSING';
  END IF;
  definition := pg_get_functiondef(routine);
  IF md5(definition) <> '6eec9e99abb4fe83f3d4dbe0ebc4484b' THEN
    RAISE EXCEPTION 'OPERATOR_PRIMARY_MACHINE_RPC_DRIFT';
  END IF;
  IF (length(definition) - length(replace(definition, needle, ''))) / length(needle) <> 1 THEN
    RAISE EXCEPTION 'OPERATOR_PRIMARY_MACHINE_PATCH_COUNT';
  END IF;
  EXECUTE replace(definition, needle, replacement);
END
$migration$;
