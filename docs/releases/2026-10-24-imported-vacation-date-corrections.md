# Correct inaccurate historical dates in imported vacation schedules

A pending imported schedule with a start date in the past was treated as proof
that vacation days had already been consumed. This prevented an HR record manager
from correcting inaccurate dates in the imported source. The operational command
now accepts both start and end corrections with a fresh reason and revision check.
Before/after audit and the matching internal interval remain synchronized.

The change removes only the elapsed-date restriction for the already identified
pending imported fact path. Existing authentication, sector/cell scope, source
provenance, revision, overlap and employment-window checks are unchanged. A legally
checked decision or a ledger-backed request continues through the formal HR
workflow. The grant command, legal validator, permissions and ledger are unchanged.

## Verification

- PostgreSQL 17 regression moves an incorrect past start to a future 16-day
  schedule and also corrects an inaccurate past interval. It verifies audit,
  internal interval, unchanged ledger, idempotency, scope and guarded rollback.
- UI and browser regression uses an imported 19/10/2026–03/11/2026 schedule,
  changes the start to 26/10/2026, and confirms the computed end is 10/11/2026.
- A transaction against the actual screenshot record, under the existing HR
  manager's authenticated permissions, accepted 26/10/2026–10/11/2026 and the
  supplied correction reason. The transaction was rolled back. Aggregate record
  digest and all 47 records remained unchanged; ledger rows remained zero.

Production migration: `20261024035201_people_imported_vacation_date_corrections`.
Project: `ac-prod / uozuzdfvnufsjsonswag`.

| Function / control | Result |
| --- | --- |
| Operational command MD5 before | `4d0ece989e5d3cd8be3e7bfdbc3e272f` |
| Operational command MD5 after | `2c3994ee62a77d3ee2c195785ff0a659` |
| Command ACL MD5 | unchanged: `5fc13192159b7c60c3a808895ae2c2c8` |
| Formal grant command MD5 | unchanged: `de52a499e298887ab22f4948ba3d22ec` |
| Legal validator MD5 | unchanged: `650125745058132306e2aacfa0a20659` |
| Vacation aggregate digest before/after deployment and reverted test | `ed59b2bca4eb2c8845c92ea5d974e08e` |

The paired rollback checks the current function hash before restoring the former
restriction. It does not undo corrected dates or remove any audit, ledger or
receipt data. Prefer the forward correction for this reported case.
