# Leo Flow production transition

No operational records or credentials are included here. The old Worker address is retained. GitHub Pages publishing is skipped for private repositories; Cloudflare Workers Builds remains the production path. build-info.json identifies the deployed commit.

Changes: shared Panel/OEE/Reports calculation; comparable-piece quality bonus; paginated authorized lot catalogue with direct deep links and explicit page volume; invoker MES filtered summary and paginated details; action status/evidence/efficacy and NC closure guards; session-only PCP planning; server-side external research denial.

The SQL fixture/assert files contain synthetic data only. Run them exclusively in a disposable local database, with the two migrations between fixture and assertion. They create roles/tables and must never be run against production. MES assertions cover 33,000 authorized and 11,000 RLS-hidden synthetic records. This is functional testing, not 200-machine/100-station throughput certification.

The migrations add functions and business triggers; they do not replace sector/profile policies or rewrite historical records. rollback.sql removes only this release's objects. Existing open actions require responsible person, deadline and execution evidence before verification. Existing closed NCs are unchanged.

PCP simulations are not saved and cannot release orders. Finite scheduling needs business-approved cycle, setup, machine availability and calendar parameters. Packaging and shipping remain in Promob.

Sector selector/reset integration belongs to the concurrent sector work. Changed query caches include user, permission version and URL sector; no competing global store was added. Remaining broad shipment/rework policies are being reviewed separately.

Production acceptance requires exact SHA, CI, deployed build-info SHA, active 100% Cloudflare version, HTTPS/assets/deep links, authenticated user navigation and Supabase recovery/callback URL configuration. Keep any operational verification private and do not export production data.
