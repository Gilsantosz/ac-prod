# Mobile search input reliability

Run `node tests/mobile-piece-search-input/database.mjs` from the repository root. The suite installs the actual shipped baseline, reproduces four failures, then applies the new guarded migration. Its RLS fixture is synthetic; current production authorization helper definitions are reused. This is correctness evidence, not production throughput or latency evidence.

The change addresses three concrete search-input problems:

- A compact measurement cue such as `560×169×18 mm` previously could not match a piece whose dimensions were stored separately and whose description omitted those numbers.
- Structured text such as customer `NILTON CAMPOS` required a contiguous phrase and could not match `NILTON DE OLIVEIRA CAMPOS`. Useful tokens now intersect within that field; every supplied field still intersects with the other fields.
- The field labeled “Usinagem / Item” now searches `piece_code` as well as the machining program fields. An item code alone remains a candidate.

Only explicitly labeled, known headings (`Cliente:`, `Peça:`, `Medidas:`, etc.), recognized dimension separators and the `mm` unit are syntax. Unknown words and adjectives are retained as constraints. Human text tokenization never repairs an OCR code, strips leading zeros, or changes the literal lookup/evidence for physical UID/traceability identity. The traceability filter remains a literal substring. Missing heading values are rejected, not converted into an unrestricted list.

Portuguese thousands/decimal punctuation is recognized only inside a dimensional expression or a number with the `mm` suffix: `2.500 × 986,5 × 6 mm` becomes textual cues `2500`, `986.5`, `6`. A plain ambiguous `2.500` stays literal, and a program/item such as `FUN2.500X986,5X6` stays a program cue. This does not repair identifiers or reinterpret registered dimensions.

Numeric filters retain their exact registered values, optional swapped face behavior and strict thickness. Free-text dimension cues remain textual candidates; they do not assert a dimensional measurement. The returned DTO, physical ambiguity rules, historical completed-piece visibility and invoker table/parent RLS are unchanged. The new parser helper is immutable, security invoker and executable only by owner/authenticated. No index, business data, authorization helper or read policy is changed.

Tests cover baseline reproduction, exact full-JSON parity for existing code/permission/numeric cases, parser inputs, item code, ambiguity boundaries, unknown adjectives, contradictory filters, missing values, scope/cell/role/current-profile revocation, hidden parent metadata, immutable facts/policies, source/metadata/default-ACL drift, reapply and exact rollback to `ac813594d2fcc4c9bf31167c6fc19af4`.
