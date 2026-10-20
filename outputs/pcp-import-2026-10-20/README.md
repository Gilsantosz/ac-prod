# PCP import: scoped replacement accounting

Applied to ac-prod (`uozuzdfvnufsjsonswag`) on 2026-10-20 at 22:33 UTC,
migration `20261020223335_pcp_accounting_point_replacement_scope`.

## Observed failure

The operator supplied a photo of the 2,776-piece file for general lot 15944.
The persisted import had exactly 50 ledger rows and 50 pieces, no error text,
and status `parsed`. No import SQL was running during the inspection.
These confirmed records were preserved; this investigation did not start,
resume, replace, delete or finalize the operator's import.

Bounded production gateway logs (2026-10-20 21:20–22:20 UTC, non-OPTIONS)
showed one `create_pcp_import_batch` HTTP 200 in 53 ms and six
`commit_pcp_import` calls: one HTTP 200 in 49,141 ms and five HTTP 500 in
55,037–55,073 ms. These are project-window observations, not individually
proven request-to-batch correlations. No request bodies or credentials were
collected.

The commit function refreshes batch progress after each chunk. Its scoped
accounting query estimated one root where this batch actually had 50. The
planner flattened `EXISTS` into a nested loop over a sequential scan of
`replacement_orders`, repeating expensive workspace authorization checks
for unrelated replacements. This was not a large file parsing cost.

## Narrow correction

Only `public.production_piece_accounting_for_scope(uuid,uuid)` changed.
For a selected batch or lot, `OFFSET 0` inside the replacement existence
subquery retains the correlated lookup and the existing index on
`original_piece_id`. With both parameters NULL, the executed SQL remains
byte-for-byte identical to the original global query.

Invoker security, STABLE volatility, owner, ACL, search path and all other
`pg_proc` attributes are preserved and checked. The same sector views,
predicates, bound parameters, pending statuses, latest-order rules, cycle
protection and depth limit remain in use. There is no authorization bypass,
larger chunk, higher timeout, global setting, new index or data rewrite.

Original function body MD5: `8b21ea0517019f9df56ae02ea75bb3cf`.
Applied body MD5: `121f2a7a61c61132af22dd880a825ae2`.
The shipped rollback restores the original body and metadata under drift guards.

## Evidence and limits

| Check | Result | Scope |
| --- | --- | --- |
| Original accounting call, existing 50-piece batch | SQL timeout at 6 s | Read-only owner call with authenticated operational claims and LSM sector, as inside the commit's security-definer context |
| Candidate accounting inner query, same batch and claims | 37.491 ms execution, 12.465 ms planning; 50 roots | Read-only `EXPLAIN ANALYZE`; replacement index lookup per root, no global replacement sequential scan |
| Applied function, exact call repeated after migration | 22.543 ms execution; 50 roots | Read-only `EXPLAIN ANALYZE`, same production batch and claims as the original timed-out function call; preserved ACL, INVOKER and configuration |
| Full official non-finalizing commit of 50 new synthetic rows | 5,612.381 ms | Actual production SQL RPC under `SET ROLE authenticated` with the operational actor/sector; every test fact rolled back |
| Official creation of that synthetic batch | 14.803 ms | Same reverted transaction; existing original-file metadata reference read, no Storage upload/change |
| Probe data checks | 50 unique UIDs; 50 correct materials/dimensions; 50 correct A/B machining codes; 50 correct routes; zero completed steps or wrong statuses | Rows written and inspected inside the reverted transaction |
| Rollback postflight | Zero synthetic batch, pieces and ledger rows; real batch still has 50 confirmed pieces and rows | Separate read-only production query |
| Isolated accounting regression | 212 checks passed, including independent rerun | PGlite fixture; synthetic authorization model, not a replica of every production RLS policy |

The 37 ms query is not an import latency. The 5.6 s functional result is a
database RPC test, not a browser HTTP measurement or a complete 2,776-piece
import. The gateway baseline includes the public HTTP path. No sustained
load/capacity test was performed. The finalizer was not exercised by the
production rollback probe; its code was not changed.

The local CPU-only profile of the current import job/session bodies used
2,776 synthetic rows and 56 sequential calls. It measured about 61 ms for
the orchestration, including about 38 ms for the durable payload clone.
This excludes actual IndexedDB/disk, rendering, network and database costs.
Existing durable checkpoints, 50-row chunks, session locks and duplicate
protection were retained.

## Repeatable checks

```sh
node tests/pcp-accounting/database.mjs
npm run test:unit -- src/lib/pcpImportJob.test.js src/lib/pcpImportSession.test.js
node tests/pcp-machining/database.mjs
node tests/external-reconciliation/partial-progress-database.mjs
npx eslint tests/pcp-accounting/database.mjs --quiet
git diff --check
```

Accounting tests compare all seven returned fields and cover scoped/global
parameters, intersections, NULL roots/statuses, sectors, profiles, hidden
rows, revoked access, open/cancelled/chained replacements, ties, cycles,
depth 16, idempotent migration, drift rejection and exact rollback. A
dedicated CI workflow runs accounting and import-resume regression checks.

## Operator continuation

Resume the same saved import on its original PCP screen. Its first 50
confirmed pieces must be reused. Do not create a duplicate upload to get
around the previous timeout. Full real-file completion remains unverified
until that continuation has advanced and finalized.
