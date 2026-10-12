-- Roll application back first. Disable new edits/readiness, preserve source
-- originals, override state, native inclusion flags, ledger, audit and receipts.
-- Defaults stay installed so legacy native inserts remain compatible. Existing
-- planning_active values are retained for a reviewed forward reactivation.
BEGIN;
CREATE OR REPLACE FUNCTION private.hr_planning_controls_ready() RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER
 SET search_path=pg_catalog AS $$ SELECT false $$;
REVOKE EXECUTE ON FUNCTION public.update_hr_lsm_planning_v1(uuid,uuid,integer,text,integer,jsonb,boolean) FROM authenticated;
REVOKE EXECUTE ON FUNCTION private.hr_update_lsm_planning(uuid,uuid,integer,text,integer,jsonb,boolean) FROM authenticated;
COMMIT;
