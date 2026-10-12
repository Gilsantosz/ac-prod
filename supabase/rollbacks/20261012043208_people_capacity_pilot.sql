-- Logical rollback of the additive People/Capacity module only.
-- Preserve every identity, balance movement, request receipt, import result,
-- private history and outbox event. No DROP, DELETE, TRUNCATE or policy weakening.
-- Execute through the reviewed database release path, never from the browser.
BEGIN;
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT sector_id FROM public.hr_workspace_settings ORDER BY sector_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||r.sector_id::text,0));
 END LOOP;
 FOR r IN UPDATE public.hr_workspace_settings
  SET pilot_enabled=false,official_approvals_enabled=false,revision=revision+1,updated_at=now()
  RETURNING sector_id,revision LOOP
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision)
   VALUES(r.sector_id,r.revision,'config_rollback',r.sector_id,r.revision);
 END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.hr_command_v1(uuid,text,text,jsonb,integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION private.hr_command(uuid,text,text,jsonb,integer) FROM authenticated;
-- The protected snapshot remains readable for reconciliation. The application
-- release may also return to the previously served commit without undoing data.
COMMIT;
