# KPI refresh: business time and realtime coverage

## Verified incident and database repair

The 250 v3 receipts captured on 28 September 2026 at 21:46-21:52 America/Sao_Paulo were already fully projected (zero pending/dead-letter outbox records). Their date/hour buckets were incorrectly derived using UTC and stored under 29 September 00:46-00:52. The dashboard correctly filtered the local selected date, so these readings did not appear.

The two production worker functions now have a call-scoped `TimeZone=America/Sao_Paulo`. No global database timezone, security-definer privileges, search_path or event timestamps changed.

An audited repair corrected only automatic v3 records that still exactly matched the erroneous UTC derivation and whose projection had finished. The captured timestamp is the evidence for the correction. Rows repaired: 3038 stage readings, 2212 production entries and 3056 collection events. Only 250 readings/events and 136 entries changed calendar day; the others required the hour correction only. Quantities, decisions, traceability identities and created_at are asserted unchanged in the migration.

After repair the database reports **136 approved Corte pieces on 2026-09-28, 21:46-21:52**, and **114 duplicate reads** in the separate non-approved counter. No scans, pieces or import batches were created or replayed. The private audit table retains old/new buckets; rerunning against repaired records selects nothing.

## Frontend changes

Only verified published tables are subscribed. Removed nonexistent table aliases and subscriptions to unpublished quality tables from this global channel. Added missing entry-to-gamification, quality-to-dashboard, batch progress and alert query mappings. Planning and quality contexts also participate in full active-query recovery.

Confirmed changes retain the shared 750 ms fixed-window invalidator with `cancelRefetch:false` and trailing refresh for in-flight requests. WebSocket payloads are not inserted into generic query caches. User, sector, date, cell and unit filtering remain in each authorized query.

A 30-second visible/online watchdog stays active even while the channel reports SUBSCRIBED. CLOSED, TIMED_OUT and CHANNEL_ERROR switch to 15-second recovery. Reconnection, tab visibility, focus and online events schedule a refresh. Unmount/logout removes timers/listeners and ignores stale callbacks.

## Validation boundary

Database migrations applied successfully and before/after counts were queried. The eight pure policy/recovery tests passed locally with Node's test runner (only the Vitest runner import was adapted); syntax checks passed. React integration tests are included for route cleanup, entry INSERT/UPDATE/DELETE invalidation and scoped/disposed callbacks. Full CI and deployed browser behavior must be checked separately; these local tests are not evidence of a production browser session.
