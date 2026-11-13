-- Remove o recálculo das coletas do Bordo ao analisar o desenho. Os metros já
-- recalculados nas coletas permanecem (são a medição real da peça).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $unpatch$
DECLARE
  target regprocedure := 'public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure;
  definition text; start_at integer; end_at integer; marker text := ' -- Coletas automáticas do Bordo já gravadas para estas peças passam a usar o B1.';
  tail text := ' end; -- fim do recálculo B1';
BEGIN
  SELECT pg_get_functiondef(target) INTO definition;
  start_at := strpos(definition, E'\n' || marker);
  IF start_at = 0 THEN RETURN; END IF;
  end_at := strpos(substr(definition, start_at), tail);
  IF end_at = 0 THEN RAISE EXCEPTION 'BORDO_B1_RECALCULATION_ROLLBACK_DRIFT'; END IF;
  EXECUTE substr(definition, 1, start_at - 1) || substr(definition, start_at + end_at - 1 + length(tail));
  IF strpos(pg_get_functiondef(target), 'recalculate_edge_entries_for_items_v1') > 0 THEN
    RAISE EXCEPTION 'BORDO_B1_RECALCULATION_ROLLBACK_NOOP';
  END IF;
END $unpatch$;
DROP FUNCTION IF EXISTS private.recalculate_edge_entries_for_items_v1(uuid[]);
DROP INDEX IF EXISTS public.idx_stage_readings_item_client_event;
NOTIFY pgrst, 'reload schema';
COMMIT;
