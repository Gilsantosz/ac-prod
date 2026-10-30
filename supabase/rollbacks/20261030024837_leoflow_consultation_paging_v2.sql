-- Disable the V2 read/capture path without deleting derived rows, source
-- evidence, revisions, audit records or confirmed industrial effects.
-- Deploy the frontend with VITE_CONSULTATION_PAGING_V2=false as well.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $rollback$
BEGIN
  IF to_regclass('private.consultation_paging_config_v2') IS NOT NULL THEN
    UPDATE private.consultation_paging_config_v2
      SET enabled=false,capture_enabled=false
      WHERE id;
  END IF;
END $rollback$;
NOTIFY pgrst, 'reload schema';
COMMIT;
-- Restarting requires a new generation and complete bounded backfill through
-- private.start_consultation_projection_v2(), as documented in the runbook.
