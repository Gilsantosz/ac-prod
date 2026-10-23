# Manual reports and mobile piece consultation

Manual daily reports are shared by sector and productive date. The message lists the supervisors of the reported shifts, then each resource's shift quantities and daily total. Separate physical units and detail-only products remain separate. An existing shift's saved supervisor is historical data; directory names do not rewrite it. For new dates, the last saved supervisor of a shift with actual entries in that sector is suggested, with the source date shown. There is no assumed personnel-to-shift assignment where the directory has none.

Concurrent editing keeps the existing server revision, stable production entry IDs and request receipts. A three-way client merge retries once for disjoint changes. Conflicting quantities, supervisors or absences preserve a local draft for review. Draft storage keys include account, sector and date; the active editor is bound to the workspace generation; persistence is debounced and flushed on exit. Collapsed manual forms do not fetch their roster.

The existing Save/update action remains. Message format is independent from recorded production: the default day document combines saved shifts, a shift document filters and recalculates only its own presentation, and a custom document uses exact text saved per shift (up to 10,000 characters). Choosing a format never deletes another shift's quantities. Free text is audited with the report body and merged by shift; it never supplies production quantities to indicators. A section selector reduces mobile form length while retaining the other sections' data.

The Dashboard has a manual-report button and origin selector. Daily Summary, Analytical Reports, Trend and OEE expose the same separation for their registered-entry sources. Exports and comparison periods use the selected origin. External CSV/administrative conclusions stay in the Dashboard's existing audited projection, separate from production entry reports. A filtered daily view cannot publish a whole-shift closure as if it contained all sources. A daily quantity report provides no physical manufacturing hour, scrap or downtime evidence; it cannot produce a confirmed OEE/quality percentage.

`/consulta-mobile` is an authenticated, sector-scoped page with explicit, paged searches. Search covers physical identifiers, machining A/B, item code, lot, order, customer, description, material, color and measurements. The read-only RPC uses the existing RLS of the piece and its parents, includes retained historical pieces and never changes production state. Literal UID/traceability lookups use existing indices first. Names, partial references, machining programs and dimensions return candidates. Both orientations of a piece face can return candidates, with an explicit axis warning. Thickness stays strict. A unique literal physical identifier is still confirmed by the operator before printing.

Camera and photographed label recognition are optional and lazy. Image pixels remain on the device. OCR assets are copied from exact npm dependencies to the same origin during prebuild/predev and excluded from PWA precaching. The text is editable before searching; OCR never automatically identifies a client or prints. Closing, cancelling, changing sectors or leaving releases camera streams and recognition workers. An unlabelled photo has no reliable physical scale or customer identity: the operator supplies measurements/references and confirms candidates. Reprints use the shared 105 × 90 mm PDF path. Existing replacement audit/reprint restrictions remain in that workflow.

`/etiquetas-salvas` persists minimal piece references by account and sector. Saving from the mobile consultation can explicitly include up to 20 other eligible accounts in that sector. Shared references never grant additional piece/cell permissions. Own and received references appear in one deduplicated list; removing a reference hides it only from the current account. Labels remain after document generation, which is not evidence of a physical print. This is a print queue, not a PDF/blob archive or a production mutation.

On the computer, a selection of up to 200 pieces is revalidated in bounded, shared-authorization batch reads before generating the existing sequential 105 × 90 mm PDF. The confirmation expires after one minute. A 200-piece fixture performs ten table requests (two piece batches and one deduplicated lot/order/import parent group, each with completeness checks), rather than expanding every piece's full consultation independently. List/directory deadlines are five seconds; save/remove/prepare deadlines are ten seconds. Writes are not retried automatically after an uncertain result.

## Database application and checks

Production identity: ac-prod / uozuzdfvnufsjsonswag. The shipped files match the actual migration ledger:

- 20261023140709_manual_report_supervisor_defaults.sql: guarded baseline body MD5 `131caefcc1de227f5f342eccf594cd4e`; installed body `312d3ff791332fa2c25d5d42cc4257d8`. No report/person record changed by the migration.
- 20261023140721_mobile_piece_search.sql: installed RPC body MD5 `ac813594d2fcc4c9bf31167c6fc19af4`, invoker security. Normalizer body `dbe1240e874a0b63540114be9298885b`.
- 20261023145003_manual_report_custom_messages.sql: optional message validation only; installed body MD5 `dd039d92995ae41f941e0b35ce3ffd20`. The rollback restores the preceding RPC body and preserves saved reports, free text, revisions and production entries.
- 20261023150051_saved_piece_labels.sql: invoker queue RPC body `04bd67efc67af0d3f41bed4e0a0b55be`; minimal private account-name directory helper `42694dd8c03f330662d241c48696e23c`. The directory never reads piece/customer data; references and current piece data retain caller RLS. Rollback refuses persisted queue data, including soft-removed entries.

Guarded rollbacks live under `supabase/rollbacks/` with the same names. Isolated PGlite checks cover authorization/sector/cell scope, expected grants, rollback/source drift, historical supervisor preservation, receipt/revision behavior, stable entry IDs, candidate ambiguity, physical-code priority and face orientation. Commands:

```
node tests/manual-report-defaults/database.mjs
node tests/mobile-piece-search/database.mjs
node tests/manual-report-custom-messages/database.mjs
node tests/saved-piece-labels/database.mjs
npm run lint
npm run typecheck
npm run test:unit -- --maxWorkers=2
npm run build -- --manifest
npm run check:page-loading
```

Bounded, rollback-only production probes with an authenticated actor returned the correct scope and no business mutations. One literal identity lookup took 148.948 ms and one partial lookup took 3477.318 ms inside PostgreSQL. These are individual database observations, not end-to-end latency or sustained capacity guarantees. The report read returned the existing revision and four directory suggestions without disclosing its body in test logs.

Mobile browser QA uses synthetic labels and clients in a local harness, keeping the production UI, OCR engine and label export. Physical phone camera quality, damaged real-label accuracy and a physical Zebra print require device confirmation; no photograph alone proves a client's identity.

The integrated suite passed 3,028 tests in 384 files with the saved-label service file excluded while that module was frozen separately; the final service run passed its remaining 11 tests. Together these cover all 3,039 application tests. ESLint and typecheck passed. Additional checks passed: 61 consultation VM regressions, 11 consultation access PostgreSQL checks, 12 ongoing-lot PostgreSQL checks, 33 supervisor defaults, 27 legacy manual report checks, 31 custom-message checks, 105 mobile search checks and 197 saved-label/sharing PostgreSQL checks. The latter fixtures reconstruct the actual guarded authorization helpers, retaining scoped invoker reads.

A normal authenticated two-account production probe, entirely inside ROLLBACK, verified sharing idempotency, recipient provenance, isolated removal and no resurrection on an unselected save. Individual database durations were 175.682 ms for shared save, 1,183.328 ms for recipient list and 20.044 ms for removal. After rollback both new reference tables had zero rows. These are bounded functional observations, not a sustained performance guarantee. No production piece state or real report was changed by these probes.

The final build's loading-budget check passed: entry 703,572 bytes, initial modules 1,541,402 bytes and initial gzip 455,529 bytes, within the existing limits. The new pages remain lazy and heavy OCR assets are excluded from initial loading/precache.

Browser checks at an actual 390-pixel viewport confirmed the 1st/2nd-shift consolidation (2,279 + 1,089 = 3,368 pieces; 586 Leo Mob units separate), a second-shift-only document, and a saved custom message revision without changing the numeric entries. A separate two-account fixture verified sharing, the recipient's current-data confirmation and PDF generation, then recipient removal while the owner's reference remained. This browser fixture contains no production records; the persistent production RPC is checked separately.

## Scope of server report services

The manual editor uses `manual_daily_report_v1`; Dashboard, Daily Summary, Reports and OEE calculate their selected-origin views with the modules in the Vite build. Their PDF/XLSX/CSV exports are local. None of the delivered flows invokes the Telegram Edge Functions. Read-only inspection found unrelated differences between live Telegram bundles and repository HEAD, including closed-shift capture and delivery semantics. Those functions and their schedules/destinations were preserved; no external message was sent as a test.
