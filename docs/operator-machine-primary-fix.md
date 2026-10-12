# Operator save with no primary machine

An operator could select authorized machines and keep “Máquina principal:
Nenhuma” in the form, but saving failed with a NOT NULL violation on
`operator_machine_assignments.is_primary`. PostgreSQL evaluates
`machine_id = NULL` as NULL; the explicit INSERT therefore did not use the
column's default.

The additive migration wraps only that comparison in `coalesce(..., false)`.
An authorized machine remains authorized without being marked primary.
Selecting a primary machine still marks the selected machine. The form and both
save paths (direct and linked to an HR employee) keep their existing behavior.
The migration checks the exact current function hash and requires one match;
unexpected function changes stop the migration.

## Validation

- An isolated PostgreSQL fixture loads the exact production base/v2 RPC bodies,
  reproduces the original error, and tests creation, updates, zero or multiple
  authorized machines, removing a primary selection, blank PIN preservation,
  scope rejection, historical assignments, credential redaction and rollback.
  Permission dependency fixtures are synthetic; they do not replace a complete
  authorization audit.
- The real operator form test submits the screenshot case with Embalagem,
  Projepack, null primary machine, unchanged PIN, and 14:00–22:00 shift.
- On production, an authenticated call to `admin_upsert_operator_v2` with the
  existing packaging operator and no primary machine succeeded. The verification
  transaction was rolled back. Before/after digests of operators, cell
  assignments and machine assignments matched exactly.
- The base function's grants, owner and security context are preserved, its v2
  wrapper and HR link helper are unchanged, and the NOT NULL constraint remains.

Local migration: `20261012181231_operator_machine_primary_null_safe.sql`.
Applied production migration: `20261012181534`.
Base definition MD5 before: `6eec9e99abb4fe83f3d4dbe0ebc4484b`.
Base definition MD5 after: `6452a63f3c32ca856d0ec41c856b3649`.

The guarded emergency rollback restores the old function and therefore also
restores its defect. Prefer a forward fix for any subsequent issue. It does not
remove operator records, assignment history or constraints.
