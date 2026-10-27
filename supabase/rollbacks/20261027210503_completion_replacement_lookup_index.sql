BEGIN;
SET LOCAL lock_timeout='1s';
DO $guard$
BEGIN
 IF to_regclass('public.idx_replacement_orders_completion_piece') IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM pg_index i
   WHERE i.indexrelid='public.idx_replacement_orders_completion_piece'::regclass
     AND i.indrelid='public.replacement_orders'::regclass
     AND pg_get_indexdef(i.indexrelid)='CREATE INDEX idx_replacement_orders_completion_piece ON public.replacement_orders USING btree (replacement_piece_id) WHERE (replacement_piece_id IS NOT NULL)') THEN
   RAISE EXCEPTION 'COMPLETION_REPLACEMENT_INDEX_DRIFT'; END IF;
  DROP INDEX public.idx_replacement_orders_completion_piece;
 END IF;
END $guard$;
COMMIT;
