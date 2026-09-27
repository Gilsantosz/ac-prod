-- The replacement request RPC persists the original production route here.
-- Keep the column nullable for older orders and other existing creation paths.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.replacement_orders
  ADD COLUMN IF NOT EXISTS route_steps text[];
COMMENT ON COLUMN public.replacement_orders.route_steps IS
  'Snapshot of the original production route when replacement is requested.';
UPDATE public.replacement_orders AS replacement
SET route_steps = piece.route_steps
FROM public.production_pieces AS piece
WHERE piece.id = replacement.original_piece_id
  AND replacement.route_steps IS NULL
  AND cardinality(piece.route_steps) > 0;
NOTIFY pgrst, 'reload schema';
