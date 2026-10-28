-- Some RPCs/background jobs insert user_id without the display snapshot.
-- Resolve missing fields from that exact ID, never from the reader's session.
-- Explicit operator/system snapshots can refer to an operator acting through
-- another account; preserve those instead of substituting the account owner.
CREATE OR REPLACE FUNCTION private.fill_system_audit_actor_snapshot_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  actor public.profiles%ROWTYPE;
BEGIN
  IF NEW.user_id IS NULL OR (
    nullif(btrim(NEW.user_name), '') IS NOT NULL
    AND nullif(btrim(NEW.user_email), '') IS NOT NULL
    AND nullif(btrim(NEW.user_role), '') IS NOT NULL
  ) THEN
    RETURN NEW;
  END IF;

  SELECT * INTO actor FROM public.profiles WHERE id = NEW.user_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF nullif(btrim(NEW.user_name), '') IS NOT NULL
    AND NEW.user_name IS DISTINCT FROM actor.name
    AND NEW.user_name IS DISTINCT FROM actor.email THEN
    RETURN NEW;
  END IF;

  NEW.user_name := coalesce(nullif(btrim(NEW.user_name), ''),
    nullif(btrim(actor.name), ''), nullif(btrim(actor.email), ''));
  NEW.user_email := coalesce(nullif(btrim(NEW.user_email), ''),
    nullif(btrim(actor.email), ''));
  NEW.user_role := coalesce(nullif(btrim(NEW.user_role), ''),
    nullif(btrim(actor.role), ''));
  RETURN NEW;
END;
$function$;

-- Trigger-only helper; no new callable Data API endpoint or profile access.
REVOKE ALL ON FUNCTION private.fill_system_audit_actor_snapshot_v1()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER system_audit_actor_snapshot_v1
BEFORE INSERT ON public.system_audit_logs
FOR EACH ROW EXECUTE FUNCTION private.fill_system_audit_actor_snapshot_v1();

-- Keep the exact old/new identity fields for a conditional rollback and to
-- distinguish recovered current profile data from an original event snapshot.
CREATE TABLE IF NOT EXISTS private.system_audit_actor_repairs_v1 (
  log_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  old_user_name text,
  old_user_email text,
  old_user_role text,
  repaired_user_name text,
  repaired_user_email text,
  repaired_user_role text,
  repaired_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
COMMENT ON TABLE private.system_audit_actor_repairs_v1 IS
  'Missing audit identity fields recovered from the current profile by the existing user_id; original values retained for rollback.';
ALTER TABLE private.system_audit_actor_repairs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.system_audit_actor_repairs_v1
  FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO private.system_audit_actor_repairs_v1 (
  log_id, user_id, old_user_name, old_user_email, old_user_role,
  repaired_user_name, repaired_user_email, repaired_user_role
)
SELECT l.id, l.user_id, l.user_name, l.user_email, l.user_role,
  coalesce(nullif(btrim(l.user_name), ''), nullif(btrim(p.name), ''), nullif(btrim(p.email), '')),
  coalesce(nullif(btrim(l.user_email), ''), nullif(btrim(p.email), '')),
  coalesce(nullif(btrim(l.user_role), ''), nullif(btrim(p.role), ''))
FROM public.system_audit_logs l
JOIN public.profiles p ON p.id = l.user_id
WHERE (nullif(btrim(l.user_name), '') IS NULL OR l.user_name IN (p.name, p.email))
  AND (nullif(btrim(l.user_name), '') IS NULL
    OR nullif(btrim(l.user_email), '') IS NULL
    OR nullif(btrim(l.user_role), '') IS NULL)
ON CONFLICT (log_id) DO NOTHING;

UPDATE public.system_audit_logs l
SET user_name = r.repaired_user_name,
    user_email = r.repaired_user_email,
    user_role = r.repaired_user_role
FROM private.system_audit_actor_repairs_v1 r
WHERE l.id = r.log_id AND l.user_id = r.user_id
  AND l.user_name IS NOT DISTINCT FROM r.old_user_name
  AND l.user_email IS NOT DISTINCT FROM r.old_user_email
  AND l.user_role IS NOT DISTINCT FROM r.old_user_role
  AND ROW(l.user_name, l.user_email, l.user_role) IS DISTINCT FROM
    ROW(r.repaired_user_name, r.repaired_user_email, r.repaired_user_role);
