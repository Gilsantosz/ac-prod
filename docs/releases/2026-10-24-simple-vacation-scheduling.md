# Simple vacation scheduling and sharing

The vacation page now opens a short operational scheduling form: employee, first
day and number of calendar days. It computes the inclusive last day, preserves
input on failures and distinguishes a saved proposal from a confirmed team
schedule. The full legal review remains available separately, with documentation
and legal blockers collapsed instead of duplicated throughout the modal.

Pending `LSM-Ferias` imported facts previously had an approved-looking source
status but no legal approval or ledger movement. Editing them incorrectly entered
the formal grant workflow. HR record managers can now correct their scheduling
dates with a fresh reason, a revision check and an immutable before/after audit.
The server requires the pending source provenance and no checked legal decision
or ledger entries. It preserves source status, compliance, employment and period,
updates the matching internal interval, and refuses to erase elapsed vacation
days. Multiple or inconsistent internal intervals require RH review. Other
approved records retain the existing protected grant/edit path.

The lightweight workspace exposes only a boolean classification, retaining legal
document redaction. Opening the ordinary schedule editor needs no full HR lookup.
No approval permissions, homologation flags, legal validator or grant command were
changed. Operational scheduling is not a legal concession.

Calendar sharing offers a sanitized PNG generated locally, copied dates, and an
all-day ICS file. The end is inclusive in the UI and exclusive in ICS. Saved
events retain UID and revision when dates are revised. Unsaved examples are
clearly marked. No automatic recipient selection or sending is performed.

## Production database verification

Project: `ac-prod / uozuzdfvnufsjsonswag`. Both additive migrations were applied
with the Supabase migration tool; local version numbers match schema history.

| Check | Before | After |
| --- | --- | --- |
| Scheduling command MD5 | `75f9106a7df096c61a5874b258ddde7e` | `4d0ece989e5d3cd8be3e7bfdbc3e272f` |
| Light snapshot MD5 | `2e377cf56b564d3e0cd87e1709ec2315` | `3992b5223938437e34d624a2057f4c85` |
| Scheduling command ACL MD5 | `5fc13192159b7c60c3a808895ae2c2c8` | unchanged |
| Formal grant command MD5 | `de52a499e298887ab22f4948ba3d22ec` | unchanged |
| Legal validator MD5 | `650125745058132306e2aacfa0a20659` | unchanged |
| Vacation records | 47 | 47 |
| Vacation records aggregate digest | `ed59b2bca4eb2c8845c92ea5d974e08e` | unchanged |
| Vacation ledger rows | 0 | 0 |

No existing employee schedule was changed during deployment. Rollback files
restore the two function bodies, verify the expected current hashes, and preserve
dates, reasons, audit, receipts and ledger. Apply snapshot rollback before command
rollback; neither requires deleting data or changing privileges.

## Validation

- UI/domain tests: 118 assertions across seven test files.
- Isolated PostgreSQL 17: 391 assertions across core, concurrent, source,
  planning and scheduling suites, including both guarded rollbacks.
- Browser suite covers all five personnel routes, sector/cell permissions,
  calendar and coverage, schedule editing, real PNG download and ICS content.
- Typecheck, changed-file ESLint, production build and initial-loading budgets.

Commands:

```sh
HR_TEST_EXTRA_PLANNING=true HR_TEST_VACATION_SCHEDULING=true node tests/hr/postgres.mjs
VITE_SUPABASE_URL=https://people-fixture.supabase.co VITE_SUPABASE_ANON_KEY=sb_publishable_fixture npm run test:e2e -- tests/e2e/people-capacity.spec.js --workers=1
npm run typecheck
npm run build -- --manifest
node scripts/check-page-loading-budget.mjs
```

All browser mutations are intercepted synthetic fixtures; the PostgreSQL suite
owns and stops an isolated cluster. No real vacation concession was made for QA.
