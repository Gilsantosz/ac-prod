-- Read-only reconciliation remains available. Preserve source archives, identities,
-- vacation facts, revision history and receipts. Roll the application back first.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.exclude_hr_lsm_intention_v1(uuid,uuid,text,integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION private.hr_exclude_lsm_intention(uuid,uuid,text,integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_upsert_operator_employee_v1(uuid,jsonb,uuid,integer,uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION private.hr_link_operator(uuid,jsonb,uuid,integer,uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.reconcile_hr_lsm_source_v1(uuid,uuid,jsonb,integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION private.hr_reconcile_lsm(uuid,uuid,jsonb,integer) FROM authenticated;
COMMIT;
