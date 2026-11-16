# WhatsApp report schedules

Persistent schedules use private Supabase tables; WhatsApp connection credentials
and transport remain in the existing Cloudflare Durable Object. The email and
Telegram scheduler and channel constraints are unchanged.

Deploy this function with `verify_jwt: false`. User actions (`state`, `save`,
`toggle`, `delete`) still validate `auth.getUser` and the selected workspace; the
service-only RPC checks the actor's active permissions, sector membership,
recipient and cells. Schedules are owned by one actor and sector. The public
state contains metadata, never delivery text or phone snapshots.

The migration clones the existing `run-send-scheduled-reports` command, including
its secret/Vault expression, replacing only the function URL. The new cron runs
every minute. It authenticates via `verify_report_cron_secret`; it cannot invoke
user actions. The existing cron remains at its original frequency.

The migration creates a Vault secret named
`leoflow_whatsapp_scheduler_transport`. A service-only call to
`whatsapp_report_transport_v1()` returns its value and the fixed gateway URL.
Configure that value as the gateway's `WHATSAPP_SCHEDULE_SECRET` without logging
or committing it. The callback action `authorize_run` accepts only this secret
through `x-whatsapp-secret`, then verifies the frozen run again. No user JWT or
Supabase service-role key is stored in Cloudflare.

An occurrence is identified by schedule and scheduled instant. Its audience is
frozen once; each child gets a UUID and immutable authorized draft. Rendering
uses `recipientDeliveryPreview.ts`, shared with manual delivery, for all four
report types. The report date is resolved from the scheduled instant in
`America/Sao_Paulo`, not the wall clock of a retry. Empty data creates a skipped
occurrence; recurring schedules remain enabled and a one-off finishes.

Daily production accepts `includeGoals: boolean`, defaulting to false for older
configurations. Other types omit the option. The renderer must acknowledge the
same value before a new draft is frozen; the SQL freeze also compares it. An
already accepted legacy draft without the field keeps its original text/hash.

Individual absence names and recorded reasons come only from the dedicated
`report_recipient_manual_source_v1` RPC. It rechecks actor, sector, recipient,
cells and shifts and returns a limited projection of the saved report, with an
explicit `absenceDetails` marker. The generic manual RPC remains aggregate;
no HR record identifiers or additional HR details are queried or disclosed.
Apply the additive manual-source and goals migrations before the updated Edge
bundles. Restore the preceding bundles before dropping the manual-source RPC.
The goals rollback refuses any stored configuration/occurrence requesting goals,
and otherwise preserves existing schedules and immutable delivery evidence.

The transport API is `POST /internal/scheduled-report` with `enqueue` or `status`.
Retries first query status and reuse the exact ID and draft. A 202/queued result
does not mean sent. The callback compares SHA-256 of the stored JSONB draft and
the draft's exact fields; the hash is opaque to the gateway. Pauses, deletions,
edits, revoked scopes and changed phones deny new transport. Frozen children
still reconcile already accepted delivery status after a pause or expiry. An
uncertain WhatsApp attempt is never submitted as a new delivery.

No page needs to remain open. An occurrence has a one-hour delivery window;
connection or service outages may delay it. If the gateway status cannot be
recovered by the deadline, it is recorded as unknown rather than blindly resent.
Schedule updates use optimistic versions. The migration rollback refuses to
discard schedules or delivery evidence; it is safe only for an empty ledger.

Local checks:

```sh
node --test tests/whatsapp-schedules/contract.test.mjs tests/whatsapp-schedules/runner.test.mjs
bash tests/whatsapp-schedules/run-local-postgres.sh
deno check --config supabase/functions/whatsapp-report-schedules/deno.json --no-lock --node-modules-dir=none supabase/functions/whatsapp-report-schedules/index.ts
```
