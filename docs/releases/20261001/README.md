# Leo Flow production transition

No operational records or credentials are included here. The old Worker address is retained. GitHub Pages publishing is skipped for private repositories; Cloudflare Workers Builds remains the production path. build-info.json identifies the deployed commit.

Changes: shared Panel/OEE/Reports calculation; comparable-piece quality bonus; paginated authorized lot catalogue with direct deep links and explicit page volume; invoker MES filtered summary and paginated details; action status/evidence/efficacy and NC closure guards; session-only PCP planning; server-side external research denial.

The SQL fixture/assert files contain synthetic data only. Run them exclusively in a disposable local database, with the two migrations between fixture and assertion. They create roles/tables and must never be run against production. MES assertions cover 33,000 authorized and 11,000 RLS-hidden synthetic records. This is functional testing, not 200-machine/100-station throughput certification.

The migrations add functions and business triggers; they do not replace sector/profile policies or rewrite historical records. rollback.sql removes only this release's objects. Existing open actions require responsible person, deadline and execution evidence before verification. Existing closed NCs are unchanged.

PCP simulations are not saved and cannot release orders. Finite scheduling needs business-approved cycle, setup, machine availability and calendar parameters. Packaging and shipping remain in Promob.

The sector candidate integrates the existing SectorWorkspaceProvider and canonical sector_profiles contract in an isolated branch; the original sector branch is preserved. The server candidate adds request-local selection, grant checks independent of client headers, explicit or unique-lineage ownership, scoped readers before aggregation/LIMIT, and a restrictive shipment_scans boundary. Direct recalculation EXECUTE is restored to its original internal-only contract without changing its audit hash. Interactive Edge requests require context; existing service maintenance and server-verified cron remain supported. Shared holidays retain the existing calendar contract. These candidate SQL changes have not been applied by this integration work.

Sector switches reset queries, local filters, deep links and operator context. Pending/processing/error captures refuse the switch without deleting queued data. Logout, permission revisions, late requests, realtime callbacks and asynchronous PDF/XLSX downloads invalidate the old workspace. There is no second global sector store.

Run `npm install --prefix /tmp/sector-test-engine --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.3.7`, then `PGLITE_MODULE=/tmp/sector-test-engine/node_modules/@electric-sql/pglite/dist/index.js node tests/sectors/workspace-database.test.mjs` for isolated authorization and rollback tests. The test engine contains synthetic fixtures only; never load its fixture into production. The SQL baseline-restoration script in supabase/changes is a separate emergency procedure: it restores earlier reader definitions and removes the new restrictive policies, so it must not run automatically or without separate security approval. Prefer an application rollback while retaining database boundaries. The recalculation ACL restriction is deliberately retained by that script.

Production acceptance requires exact SHA, CI, deployed build-info SHA, active 100% Cloudflare version, HTTPS/assets/deep links, authenticated user navigation and Supabase recovery/callback URL configuration. Keep any operational verification private and do not export production data.
