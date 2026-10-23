# Complete official CSV missing-product population

The saved official CSV for lot 15926 declares 19 units in 18 records. One record has a direct physical PCP association; the other 17 records declare 18 units accepted within their lot/order scope. The previous main consultation projected only physical missing UUIDs, so its cards, table and PDF showed one unit despite the reconciliation retaining all source records.

The getter now returns the complete, unpaginated source-row population with its original quantities, descriptions, Items, customers, order context, file/row provenance and genuine physical links. The consultation counts each source record once, including quantity two and finished products without a physical component identity. Cards, categories and the PDF use this population. Source products and their component UUIDs remain separate: labels and replacement requests resolve only to existing authorized PCP pieces. A source record cannot be encoded as a physical barcode or silently acquire a component's drawing, dimensions, machining program or production route.

The current saved file is named `15926.csv`; its SHA-256 is identical to the supplied `15926.2.csv`: `a307579d4aaf3f6e22cf74bfb25549897975a1f46cfeb7a976b6714ac6a7fd23`. No re-upload or reapplication is required. No declaration, decision, summary, production completion, replacement, permission or policy is changed by this fix.

## Database release

- Project: `ac-prod / uozuzdfvnufsjsonswag`.
- Applied migration: `20261023162227_external_packaging_source_population.sql`.
- Getter: `private.external_packaging_get(uuid,integer)`; previous body MD5 `c4f4edabfe614931d95a59f542867fa4`, new body MD5 `be9ebe0bbd9856acee66fce9594de189`.
- Migration SHA-256: `7b13a8dc0bcce5b15898de143498872184478bdd7baa47abc41cd7a2c1b01d37`.
- Rollback SHA-256: `5fd571bbc2642f1cdfa2ababaaa7c688397d0613520390f534112a3c84725e1d`.
- Owner, ACL, stable volatility, security-definer configuration and public wrapper preserved. Exact source/metadata guards reject drift. Rollback restores the previous getter without changing records.
- Read-only production canary, authenticated existing declaration author: complete=true, 18 records, 19 units, one physical match, 17 order-scope records, zero unknown quantities. Observed execution 70.265 ms; this one functional probe is not a throughput/capacity measurement.
- Saved production summary remained 1 physical missing, 18 external missing, 1,941 physical completions and 38 replacement completions; no business reprocessing was performed.

## Regression evidence

- `node tests/csv-missing-source-population/database.mjs`: 88 checks, including complete pagination beyond 100, source-row deduplication for group/component decisions, quantity two, fractional/unknown quantities, metadata mismatch, active/preview selection, operational authorization, unchanged facts/ACLs and exact rollback.
- UI/model/PDF/label regressions cover the 18-record/19-unit case, every source row in the real generated PDF, source-only product details, actual physical label resolution, no fictional labels/replacements and stale selection after same-file refresh.
- Existing ordinary consultation label exports retain their original category/status filters; only the documented missing-product view resolves to a separate physical export snapshot.
- Existing external reconciliation tests remain in CI; the complete-source database and UI/model/PDF/label suites are added to that workflow.
- The actual client CSV is not committed as a fixture. Local regression data is synthetic; production evidence queries return aggregate counts only.

Local validation logs are stored outside the repository under `/private/tmp/leoflow-csv-source-*`. Production UI/build verification is recorded in the delivery conversation after publication.
