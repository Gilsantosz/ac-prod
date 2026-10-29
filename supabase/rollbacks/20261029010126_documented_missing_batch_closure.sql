-- Restore only the previous natural-completion rule. Keep the derived count,
-- its secure synchronization, appended view column and correction audit history;
-- dropping a visible view column would require replacing dependent consumers.
ALTER TABLE public.promob_import_batches ALTER COLUMN production_archived SET EXPRESSION AS (
 (production_closed_at IS NOT NULL) OR ((NOT production_closure_pending)
  AND COALESCE(total_parts,0)>0 AND COALESCE(completed_parts,0)>=COALESCE(total_parts,0))
);
ANALYZE public.promob_import_batches;
