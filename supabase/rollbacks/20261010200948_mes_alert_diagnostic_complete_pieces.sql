-- Publish the preceding frontend before removing this read-only RPC.
BEGIN;
SET LOCAL lock_timeout = '3s';
DROP FUNCTION public.get_mes_diagnostic_pieces_v1();
COMMIT;
