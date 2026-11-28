-- Desfaz 20261128150000_consultation_lot_loads_v1: remove a leitura de cargas
-- por lote da Consulta. Nenhum dado é alterado; a tela volta a não mostrar a
-- linha de cargas nos cards (a consulta da carga continua disponível).
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.get_consultation_lot_loads_v1(uuid[]);
NOTIFY pgrst, 'reload schema';
