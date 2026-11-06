BEGIN;
SET LOCAL lock_timeout='3s';
DO $undo$
DECLARE def text := pg_get_functiondef('public.get_public_collection_runtime_health_pre_initplan_v3()'::regprocedure);
BEGIN
  EXECUTE replace(def, 'legacy_release AS MATERIALIZED (', 'legacy_release AS (');
END $undo$;
COMMIT;
