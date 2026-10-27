BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='10s';
-- The active-only replacement index excludes completed history. Audited
-- completion checks both endpoints and all statuses for every physical piece.
-- This small additive index lets the existing OR use both endpoint indexes.
CREATE INDEX IF NOT EXISTS idx_replacement_orders_completion_piece
 ON public.replacement_orders(replacement_piece_id) WHERE replacement_piece_id IS NOT NULL;
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_index i
   WHERE i.indexrelid='public.idx_replacement_orders_completion_piece'::regclass
     AND i.indrelid='public.replacement_orders'::regclass AND i.indisvalid AND i.indisready
     AND pg_get_indexdef(i.indexrelid)='CREATE INDEX idx_replacement_orders_completion_piece ON public.replacement_orders USING btree (replacement_piece_id) WHERE (replacement_piece_id IS NOT NULL)') THEN
  RAISE EXCEPTION 'COMPLETION_REPLACEMENT_INDEX_DRIFT'; END IF;
END $guard$;
COMMIT;
