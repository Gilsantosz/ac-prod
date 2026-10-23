# Mobile lookup reliability

The mobile consultation could return no results for text copied from a label, even when the piece existed. The general search treated headings and compact dimensions as literal words, OCR combined every recognized field into mandatory constraints, and the photo picker requested camera capture without a separate gallery choice.

The correction provides separate camera and gallery inputs, a local photo preview, and reviewable code choices. Code 128 photo decoding uses overlapping regions, both axes and validated barcode boundaries to locate multiple symbols; decoded partial results survive the worker deadline. Native camera detection falls back to ZXing when Code 128 support is missing, initialization fails or detection stalls. Unsupported or cut codes are never reconstructed.

OCR uses one primary reference. Other extracted fields remain editable suggestions and are only applied after a deliberate choice. Choosing a decoded reference starts a bounded read. A unique candidate opens its authoritative details and drawing without waiting for the PDF engine download. Saving and printing still require explicit confirmation; ambiguous results remain selectable candidates.

The SQL migration `20261023155347_mobile_piece_search_input_terms.sql` is present in the production ledger. It recognizes known label headings, compact measurements and contextual Brazilian number formatting, supports noncontiguous customer/name cues within their own field, and includes the registered Item in the “Usinagem / Item” filter. Literal physical identity, leading zeros, invoker RLS, numeric filters and the returned DTO retain their existing contracts. The guarded rollback restores the preceding body; no business rows or policies are changed.

Validation:

- 146 tests passed across 15 affected UI/service/reader files; the final details-loading adjustment passed the 14-test mobile page suite again.
- The capture specialist independently ran 79 tests including legacy camera regressions and real synthetic Code 128 pixels in four rotations, adjacent and stacked layouts, and cut-code rejection.
- 107 new SQL checks reproduce four former failures, preserve 14 complete baseline JSON responses, cover decimal/program collisions, and exercise permissions, RLS, metadata/source drift, reapply and rollback. The preceding 105-check SQL suite also passes.
- ESLint, TypeScript, production build and initial loading budget pass. Initial entry remains 703,572 bytes, total initial graph 1,541,402 bytes.
- Production read-only probes found the expected existing piece by literal code, client/order label text, Brazilian formatted measures and Item. Individual database observations were approximately 150 ms and 3.0–3.5 seconds; these are bounded functional observations, not capacity or percentile claims. A combined three-query probe exceeded its cumulative 8-second budget; separate calls passed without increasing the per-call budget.
- Chrome UI QA used the real gallery chooser, local OCR and the new details flow against clearly synthetic data. Production UI is checked separately after deployment.

The earlier physical label photo is no longer present at its attachment path. Camera hardware on the user's phone and physical Zebra output are not emulated by these tests. Photos are processed locally and no OCR code characters are silently repaired.
