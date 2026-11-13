-- Bordo em metros lineares pelo B1 do desenho: recálculo das coletas já gravadas.
--
-- Regra de negócio (confirmada com a operação em 13/11/2026):
--   * B1 no desenho da peça é a fita de bordo; os metros vêm dos lados marcados
--     e das medidas da própria linha do PCP (set_pcp_image_edges).
--   * Coleta no Bordo de peça com desenho analisado grava os metros da peça.
--   * Peça sem desenho, ou com desenho sem B1, conta como 1 peça produzida e
--     nenhum metro de bordo.
--   * Quando o desenho chega (ou é conferido) depois da coleta, as coletas
--     automáticas daquela peça passam a mostrar os metros reais.
--
-- O que já existia: as três primeiras regras (20261017013355, 20261017014124,
-- 20261109020000 e a normalização do painel). O que faltava: a última. Até aqui
-- "carregar desenhos nunca reescreve o histórico"; o lote 14001 foi coletado
-- sem nenhum desenho e ficaria para sempre em peças.
--
-- Esta migração não altera a função que grava a produção. Ela acrescenta um
-- recálculo pontual, por item, chamado quando o desenho é analisado.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A busca das leituras por item usava (lot_id, item_id, step_name): sem o lote,
-- varria a tabela inteira a cada desenho.
CREATE INDEX IF NOT EXISTS idx_stage_readings_item_client_event
  ON public.production_stage_readings (item_id)
  INCLUDE (client_event_id)
  WHERE client_event_id IS NOT NULL AND item_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.recalculate_edge_entries_for_items_v1(p_item_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE changed integer := 0; touched integer;
BEGIN
  IF p_item_ids IS NULL OR cardinality(p_item_ids) = 0 THEN RETURN 0; END IF;

  -- Só a coleta automática do posto, em metros, ainda válida e nunca corrigida
  -- à mão. Lançamento manual, relatório diário e correções ficam como estão.
  WITH target AS (
    SELECT e.id, li.edge_meters AS meters
    FROM public.production_stage_readings r
    JOIN public.production_lot_items li ON li.id = r.item_id
    JOIN public.production_entries e ON e.client_event_id = r.client_event_id
    WHERE r.item_id = ANY (p_item_ids)
      AND r.client_event_id IS NOT NULL
      AND e.metric_unit = 'meters'
      AND e.entry_mode = 'automatic'
      AND coalesce(e.is_manual, false) IS FALSE
      AND coalesce(e.approval_status, 'valid') = 'valid'
      AND e.correction_of IS NULL AND e.corrected_at IS NULL
  )
  -- Com B1: metros da peça. O gatilho de produção preserva o valor informado.
  UPDATE public.production_entries e
  SET edge_meters = t.meters, realized_quantity = t.meters
  FROM target t
  WHERE e.id = t.id AND t.meters > 0
    AND (e.edge_meters IS DISTINCT FROM t.meters OR e.realized_quantity IS DISTINCT FROM t.meters);
  GET DIAGNOSTICS touched = ROW_COUNT; changed := changed + touched;

  -- Conferido sem B1 depois de já ter metros: volta a ser 1 peça sem bordo.
  WITH target AS (
    SELECT e.id
    FROM public.production_stage_readings r
    JOIN public.production_lot_items li ON li.id = r.item_id
    JOIN public.production_entries e ON e.client_event_id = r.client_event_id
    WHERE r.item_id = ANY (p_item_ids)
      AND r.client_event_id IS NOT NULL
      AND e.metric_unit = 'meters'
      AND e.entry_mode = 'automatic'
      AND coalesce(e.is_manual, false) IS FALSE
      AND coalesce(e.approval_status, 'valid') = 'valid'
      AND e.correction_of IS NULL AND e.corrected_at IS NULL
      AND coalesce(li.edge_meters, 0) = 0
      AND coalesce(e.edge_meters, 0) > 0
  )
  UPDATE public.production_entries e
  SET edge_meters = 0,
      realized_quantity = greatest(coalesce(nullif(e.pieces_quantity, 0), nullif(e.produced, 0), 1), 1)
  FROM target t
  WHERE e.id = t.id;
  GET DIAGNOSTICS touched = ROW_COUNT; changed := changed + touched;

  RETURN changed;
END;
$fn$;
REVOKE ALL ON FUNCTION private.recalculate_edge_entries_for_items_v1(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.recalculate_edge_entries_for_items_v1(uuid[]) IS
  'Recalcula metros de bordo das coletas automáticas já gravadas para os itens informados (B1 do desenho).';

-- set_pcp_image_edges: depois de gravar os metros nas peças do desenho, recalcula
-- as coletas dessas mesmas peças. O corpo vigente é lido do catálogo e só recebe
-- o trecho novo; qualquer divergência aborta a migração sem alterar nada.
DO $patch$
DECLARE
  target regprocedure := 'public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure;
  definition text;
  anchor text := $a$ if affected=0 then raise exception 'Nenhuma peça associada à imagem.' using errcode='22023'; end if;$a$;
  addition text := $b$
 -- Coletas automáticas do Bordo já gravadas para estas peças passam a usar o B1.
 -- Uma coleta fora do setor atual não pode impedir a análise do desenho: a
 -- recusa do guarda de setor fica registrada e o desenho segue.
 begin
  perform private.recalculate_edge_entries_for_items_v1(array(
   select p.legacy_production_lot_item_id
   from sector_workspace.pcp_import_rows w
   join sector_workspace.production_pieces p on p.pcp_import_batch_id=w.batch_id and p.traceability_code=w.barcode_normalized
   where w.batch_id=asset.batch_id and w.image_file_key_hash=md5(asset.file_key)
     and upper(btrim(regexp_replace(replace(coalesce(w.raw_cells->>23,w.normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/','')))=asset.file_key
     and p.legacy_production_lot_item_id is not null));
 exception when insufficient_privilege then
  insert into public.pcp_import_logs(import_file_id,user_id,action,message,severity,metadata_json)
  values(asset.batch_id,auth.uid(),'PCP_IMAGE_B1_RECALC_DENIED','Coletas do bordo não recalculadas: fora do setor atual.','warning',
   jsonb_build_object('image_id',asset.id,'file_key',asset.file_key));
 end; -- fim do recálculo B1$b$;
BEGIN
  SELECT pg_get_functiondef(target) INTO definition;
  IF strpos(definition, 'recalculate_edge_entries_for_items_v1') > 0 THEN RETURN; END IF;
  IF (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1
     OR strpos(definition, 'image_file_key_hash=md5(asset.file_key)') = 0 THEN
    RAISE EXCEPTION 'BORDO_B1_RECALCULATION_SOURCE_DRIFT';
  END IF;
  EXECUTE replace(definition, anchor, anchor || addition);
  IF strpos(pg_get_functiondef(target), 'recalculate_edge_entries_for_items_v1') = 0 THEN
    RAISE EXCEPTION 'BORDO_B1_RECALCULATION_PATCH_NOOP';
  END IF;
END $patch$;

NOTIFY pgrst, 'reload schema';
COMMIT;
