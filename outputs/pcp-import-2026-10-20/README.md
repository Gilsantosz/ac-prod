# PCP import: scoped replacement accounting

Applied to ac-prod (`uozuzdfvnufsjsonswag`) on 2026-10-20 at 22:33 UTC,
migration `20261020223335_pcp_accounting_point_replacement_scope`.

## Observed failure

The operator supplied a photo of the 2,716-piece file for general lot 15944.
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
database RPC test, not a browser HTTP measurement or a complete 2,716-piece
import. The gateway baseline includes the public HTTP path. No sustained
load/capacity test was performed. The finalizer was not exercised by the
production rollback probe; its code was not changed.

The authenticated test account was the existing importing account; its
application role was verified as `quality_manager`. This is not a claim of
testing the operator-login UI. `SET ROLE authenticated` describes the SQL
connection role, not that application role.

The local CPU-only profile of the current import job/session bodies used
2,776 synthetic rows and 56 sequential calls. It measured about 61 ms for
the orchestration, including about 38 ms for the durable payload clone.
This excludes actual IndexedDB/disk, rendering, network and database costs.
Existing durable checkpoints, 50-row chunks, session locks and duplicate
protection were retained.

## Repeatable checks

```sh
node tests/pcp-accounting/database.mjs
node tests/pcp-progress-point/database.mjs
npm run test:unit -- src/lib/pcpImportJob.test.js src/lib/pcpImportSession.test.js
node tests/pcp-machining/database.mjs
node tests/external-reconciliation/partial-progress-database.mjs
npx eslint tests/pcp-accounting/database.mjs tests/pcp-progress-point/database.mjs --quiet
git diff --check
```

Accounting tests compare all seven returned fields and cover scoped/global
parameters, intersections, NULL roots/statuses, sectors, profiles, hidden
rows, revoked access, open/cancelled/chained replacements, ties, cycles,
depth 16, idempotent migration, drift rejection and exact rollback. A
dedicated CI workflow runs accounting and import-resume regression checks.

## Operator continuation

The operator resumed the same saved import on its original PCP screen and
confirmed the counter advanced. No duplicate upload was created. At 22:49 UTC,
the same batch was verified as `processed`, with 2,716 pieces, 2,716 unique
UIDs, 2,716 ledger rows/row numbers/barcodes, row range 1–2,716, and zero
reported errors or duplicate lines. Its finalization timestamp is
2026-10-20T22:48:54.479699Z. Thus the real continuation exercised the finalizer
after the narrow first correction; the earlier synthetic probe did not.

The bounded final HTTP window (22:39:55–22:49:50 UTC) contains 54 successful
`commit_pcp_import` calls, all HTTP 200: 5,128–24,881 ms, mean 9,415.389 ms.
These remain project-window logs; request bodies/actor tokens were not read.

## Follow-up: effective-piece progress lookup

Read-only profiling found another broad read in
`refresh_pcp_batch_progress(uuid)`: its effective-piece LEFT JOIN scanned
production pieces outside the selected roots. On the same REPEATABLE READ
snapshot, consuming all accounted_roots fields for 1,650 roots, the original
query took 3,475.762 ms and 209,303 shared buffer hits; a key-bounded LATERAL
lookup took 203.782 ms and 57,448 hits. Both returned 1,650 rows.
`progress-point-plans.json` records the selected plan nodes.

Migration `20261020225321_pcp_progress_point_scope` changes only that join,
using the same sector view, effective ID and completed_steps column with
OFFSET 0. There is no CASE fast path, LIMIT, DISTINCT, cache or authorization
change. The complete progress JSON, batch updates and domain facts are
compared by 150 new isolated checks and an independent rerun; all passed.
The prior 212 accounting checks were rerun and passed. Full pg_proc metadata,
SECURITY DEFINER, ACL and configuration are guarded and preserved.

Body MD5: `f737d3d37ec85c669c3bbd7cb81c773f` ->
`ac5b9d4ae7a9f091f53c9b6328fce87a`. The shipped rollback restores the original.

After both corrections, a second new 50-row official SQL commit probe under
the same authenticated account took 3,871.516 ms (batch creation 31.354 ms).
All 50 UIDs, materials/dimensions, P/Q fields and routes passed; no completed
steps or incorrect statuses were introduced. It was rolled back. A separate
read-only postflight found zero synthetic batch/pieces/ledger rows, and the
real batch still processed with 2,716 pieces, 0 production-completed pieces
and 2,716 pending pieces. Import completion is not production completion.

The real-file HTTP measurements above happened after the first correction,
before this follow-up. The latest 3.9 s result is a reverted SQL RPC test,
not a new whole-file HTTP benchmark or a capacity guarantee.
