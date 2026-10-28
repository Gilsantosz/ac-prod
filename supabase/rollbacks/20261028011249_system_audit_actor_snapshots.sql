-- Restore only fields that still match this repair; preserve later changes.
DROP TRIGGER IF EXISTS system_audit_actor_snapshot_v1 ON public.system_audit_logs;
DROP FUNCTION IF EXISTS private.fill_system_audit_actor_snapshot_v1();

UPDATE public.system_audit_logs l
SET user_name = r.old_user_name,
    user_email = r.old_user_email,
    user_role = r.old_user_role
FROM private.system_audit_actor_repairs_v1 r
WHERE l.id = r.log_id AND l.user_id = r.user_id
  AND l.user_name IS NOT DISTINCT FROM r.repaired_user_name
  AND l.user_email IS NOT DISTINCT FROM r.repaired_user_email
  AND l.user_role IS NOT DISTINCT FROM r.repaired_user_role;

-- Retain the restricted repair ledger as provenance. Do not delete audit rows.
