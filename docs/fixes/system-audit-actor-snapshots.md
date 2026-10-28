# System log actor snapshots

The system log page reads `user_name` and `user_email` directly. Several RPCs
and background completion jobs supplied the correct `user_id` without filling
the display snapshot. The generic table audit trigger already filled these
fields, but direct inserts bypassed that helper. The deployed frontend and
GitHub main matched at `f55c966f85b3b26b03db141def48aed8a6d91d16`.

Migration `20261028011249_system_audit_actor_snapshots` adds an INSERT trigger
on `public.system_audit_logs` that fills missing identity fields by that row's
exact `user_id`. It does not use the current reader, `auth.uid()` or a worker's
session to replace the initiating account. Nonempty snapshots remain intact,
including operator names recorded through a different authenticated account.
The trigger does not fire on UPDATE, so later profile edits do not rewrite
event snapshots.

The historical repair filled 14,014 missing names and completed identity fields
in 14,025 records. It changed neither action payloads, timestamps, IDs, nor sector
ownership. Rows without an identifiable account were preserved. The restricted
`private.system_audit_actor_repairs_v1` ledger retains original and repaired
fields, together with the repair timestamp: recovered fields come from the
current profile, rather than an asserted reconstruction of an old profile.

Validation:

- `node --test tests/audit/actor-snapshot.test.mjs`: 11 passing tests, including
  distinct users, worker attribution, operator snapshots, partial fields,
  unchanged history, privileges and conditional rollback.
- Exact migration trial on the production database, inside a rolled-back
  transaction: complete recovery, unchanged non-identity fields, unchanged
  existing ownership and zero new sector assignments from the repair.
- Production verification: 39,773 audit rows retained; zero rows with a stored
  user ID and a missing name after applying the migration.
- The page's 51-row query was repeated with the authenticated role and selected
  LSM workspace: both initiating account names were returned and no identified
  actor was missing its display name.
- The new helper is in the private schema with EXECUTE revoked from PUBLIC,
  anon, authenticated and service_role. The repair ledger has RLS and no
  application access. Its informational “RLS enabled, no policy” advisory is
  intentional for this database-owner-only rollback ledger.

The fix is entirely in the database and takes effect in the existing system
logs page and exports after reloading the data. No frontend/Worker deployment
is required. A conditional rollback is kept at
`supabase/rollbacks/20261028011249_system_audit_actor_snapshots.sql`; it restores
only repaired fields that have not subsequently been changed.
