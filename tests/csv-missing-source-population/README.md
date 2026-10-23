# Complete CSV source population

Run `node tests/csv-missing-source-population/database.mjs` from the repository root. This is a local PostgreSQL/PGlite projection regression suite; it does not connect to production or establish latency/capacity.

The fixture installs the exact production `private.external_packaging_get(uuid,integer)` definition (MD5 `74d3d1d42f278c8d1bac625c5956a6d5`, body `c4f4edabfe614931d95a59f542867fa4`), the existing authorization/summary bodies and operational permission helper. Sector ownership and cell visibility are explicitly synthetic fixture boundaries.

The new migration only patches that existing read function. Its owner, ACL, security-definer mode, stable volatility, arguments and configuration are preserved. No new definer function, grant, policy, source file, summary, decision, collection, replacement or business fact is created or altered. The public wrapper and existing accepted-file/own-preview selection remain untouched. The existing physical UUID arrays and paginated detail rows remain byte-equivalent in JSON.

The added `selection` fields are:

- `source_items`: the complete, unpaginated population, ordered by the original positive CSV `source_row`.
- `source_items_complete`: true only when saved row/quantity totals are known, match the full population, and all quantities are valid integers. Unknown legacy totals do not prove completeness.
- `source_item_count`: source rows after grouping repeated physical decisions by `source_row`.
- `source_quantity_total`: declared quantity counted once per source row; null if any quantity is unknown, fractional, nonpositive or out of range.
- `source_unknown_quantity_count`: number of source rows with unknown/invalid quantity.

Each item contains `source_row`, `order_number`, `lot_code`, `source_identifier`, `source_machining`, `source_description`, `source_customer`, `source_quantity`, `match_method`, `physical_piece_ids` and `physical_root_piece_ids`. Only `action='missing'` contributes UUIDs. A grouped/manual association can be logical allocation without proof of physical unit identity; retaining its real UUID does not change that evidence. No missing identifier is replaced with a machining program or a fabricated barcode.

`lot_code` is the authorized batch's general-lot context; raw CSV lot text is not stored on every decision. `order_number` prefers the saved source-order context, then uses the existing physical parent fallback. Invalid/conflict/outside-PCP source rows remain part of the population. Population roots that have no CSV source row are excluded.

A manual source row with quantity 1 and three physical components remains one declared unit. A grouped row with quantity 2 and two allocated UUIDs remains quantity 2. Conflicting duplicate source metadata, invalid source-row links, known total mismatches or populations above 20,000 rows/units are rejected rather than truncated. Unknown quantities remain explicit for a fail-closed consumer.

The suite covers the reported shape (18 rows, 19 units, one physical match and 17 outside-PCP rows), scaled JSON numeric totals such as `19.0000`, quantity 2, manual/group deduplication, all source actions, 155 rows across the legacy 100-row pagination, active versus private preview, administrative-document exclusion, operational/read-only authorization, current profile/page/sector/cell denial, private-table ACLs, malformed metadata, summary/quantity mismatch, fractional/null quantity, upper bounds, unchanged facts/policies/wrapper metadata, reapply, drift rejection and exact rollback.

Rollback restores the exact previous body and changes no data. It must precede rollback of the older administrative source-kind migration on which the existing official-import view already depends. No historical import or decision is removed.
