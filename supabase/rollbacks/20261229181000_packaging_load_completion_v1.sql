-- Reverte supabase/migrations/20261229181000_packaging_load_completion_v1.sql.
-- Apaga os carregamentos concluídos registrados pelo LeoFlow (cabeçalho e foto das peças). Não toca
-- em peças, leituras, lotes nem nas cargas vinculadas pelo PCP. Exporte antes se precisar guardar.
BEGIN;
SET LOCAL lock_timeout='8s';
DROP FUNCTION IF EXISTS public.reopen_packaging_load_v1(uuid,text);
DROP FUNCTION IF EXISTS public.complete_packaging_load_v1(uuid,text,jsonb);
DROP FUNCTION IF EXISTS public.get_packaging_load_report_v1(uuid,text,uuid);
DROP FUNCTION IF EXISTS public.get_packaging_loads_v1(uuid);
DROP FUNCTION IF EXISTS public.get_packaging_load_lots_v1(text,integer);
DROP FUNCTION IF EXISTS private.packaging_load_pieces_v1(uuid);
DROP FUNCTION IF EXISTS private.packaging_load_batch_v1(uuid,uuid);
DROP FUNCTION IF EXISTS private.packaging_load_authorize_v1(boolean);
DROP TABLE IF EXISTS private.packaging_load_items_v1;
DROP TABLE IF EXISTS private.packaging_load_shipments_v1;
COMMIT;
