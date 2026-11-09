-- Coleta: o gatilho que enriquece production_entries lia as visões protegidas do
-- setor (security_barrier) com JOIN. Visões security_barrier não recebem a
-- condição do JOIN, então a visão inteira de production_lot_items (~49 mil
-- linhas, uma checagem de setor por linha) era avaliada a cada lançamento:
-- ~0,7 s por linha em repouso e estouro de 8 s (statement timeout) no worker
-- de coleta com várias leituras por segundo.
-- Mesma regra e mesmas visões; só troca os JOINs por buscas por chave, que a
-- visão aceita (igualdade leakproof com parâmetro): ~0,7 s → ~20 ms.
CREATE OR REPLACE FUNCTION public.enrich_production_entry_metric()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_pcp_input_edge numeric := NEW.edge_meters;
  v_reading_item_id uuid;
  v_item_id uuid;
  v_item_sheet numeric := 0;
  v_item_edge numeric := 0;
  v_item_pieces numeric := 0;
  v_item_covers numeric := 0;
  v_inferred_unit text;
  v_unit text;
  v_realized numeric;
  v_base numeric;
  v_piece record;
  v_has_diagram boolean := false;
BEGIN
  IF NEW.client_event_id IS NOT NULL THEN
    SELECT psr.item_id INTO v_reading_item_id
    FROM sector_workspace.production_stage_readings psr
    WHERE psr.client_event_id IS NOT NULL AND psr.client_event_id = NEW.client_event_id
    ORDER BY psr.created_at DESC
    LIMIT 1;
    IF v_reading_item_id IS NOT NULL THEN
      SELECT pli.id, pli.sheet_count, pli.edge_meters, pli.pieces_quantity, pli.covers_quantity
      INTO v_item_id, v_item_sheet, v_item_edge, v_item_pieces, v_item_covers
      FROM sector_workspace.production_lot_items pli
      WHERE pli.id = v_reading_item_id;
    END IF;
  END IF;

  IF v_item_id IS NULL AND NEW.order_item_id IS NOT NULL THEN
    SELECT id, sheet_count, edge_meters, pieces_quantity, covers_quantity
    INTO v_item_id, v_item_sheet, v_item_edge, v_item_pieces, v_item_covers
    FROM sector_workspace.production_order_items
    WHERE id = NEW.order_item_id
    LIMIT 1;
  END IF;

  v_inferred_unit := public.production_metric_unit_for_cell(
    NEW.cell,
    COALESCE(NEW.operation_name, NEW.process_step),
    NEW.operation_name
  );

  v_unit := CASE
    WHEN NEW.metric_unit IN ('sheets','meters','covers') THEN NEW.metric_unit
    WHEN NEW.metric_unit = 'pieces' AND v_inferred_unit = 'pieces' THEN 'pieces'
    ELSE v_inferred_unit
  END;

  NEW.metric_unit := v_unit;
  NEW.metric_unit_label := public.production_metric_unit_label(v_unit);
  NEW.metric_name := COALESCE(NULLIF(NEW.metric_name, ''), public.production_metric_name_for_unit(v_unit, NEW.cell));
  NEW.planned_target := COALESCE(NULLIF(NEW.planned_target, 0), NEW.target, 0);
  NEW.planned_capacity := COALESCE(NEW.planned_capacity, 0);

  v_realized := COALESCE(NULLIF(NEW.realized_quantity, 0), 0);

  IF v_realized = 0 THEN
    IF v_unit = 'meters' THEN
      v_realized := COALESCE(NULLIF(NEW.edge_meters, 0), NULLIF(v_item_edge, 0), GREATEST(COALESCE(NEW.produced, 0), 1));
      NEW.edge_meters := COALESCE(NULLIF(NEW.edge_meters, 0), NULLIF(v_item_edge, 0), v_realized);
    ELSIF v_unit = 'sheets' THEN
      v_realized := COALESCE(NULLIF(NEW.sheet_count, 0), NULLIF(v_item_sheet, 0), COALESCE(NEW.produced, 1));
      NEW.sheet_count := COALESCE(NULLIF(NEW.sheet_count, 0), NULLIF(v_item_sheet, 0), v_realized);
    ELSIF v_unit = 'covers' THEN
      v_realized := COALESCE(NULLIF(NEW.covers_quantity, 0), NULLIF(v_item_covers, 0), COALESCE(NEW.produced, 0));
      NEW.covers_quantity := COALESCE(NULLIF(NEW.covers_quantity, 0), NULLIF(v_item_covers, 0), v_realized);
    ELSE
      v_realized := COALESCE(NULLIF(NEW.pieces_quantity, 0), NULLIF(v_item_pieces, 0), COALESCE(NEW.produced, 0));
      NEW.pieces_quantity := COALESCE(NULLIF(NEW.pieces_quantity, 0), NULLIF(v_item_pieces, 0), v_realized);
    END IF;
  END IF;

  IF v_unit = 'meters' AND v_item_id IS NOT NULL THEN
    -- Mesma condição do EXISTS anterior, peça a peça (chaves como parâmetro).
    FOR v_piece IN
      SELECT p.pcp_import_batch_id AS batch_id, p.traceability_code AS code
      FROM sector_workspace.production_pieces p
      WHERE p.legacy_production_lot_item_id = v_item_id
        AND p.pcp_import_batch_id IS NOT NULL AND p.traceability_code IS NOT NULL
    LOOP
      SELECT EXISTS (
        SELECT 1 FROM sector_workspace.pcp_import_rows r
        JOIN public.pcp_piece_images i ON i.batch_id = r.batch_id
          AND i.file_key = upper(btrim(regexp_replace(replace(coalesce(r.raw_cells->>23, r.normalized_payload->'raw_cells'->>23, ''), chr(92), '/'), '^.*/', '')))
        WHERE r.batch_id = v_piece.batch_id AND r.barcode_normalized = v_piece.code
          AND i.diagram_analysis->>'status' IN ('detected','reviewed')
      ) INTO v_has_diagram;
      EXIT WHEN v_has_diagram;
    END LOOP;
    IF v_has_diagram THEN
      IF TG_OP = 'INSERT' THEN
        v_realized := v_item_edge;
        NEW.edge_meters := v_item_edge;
      ELSIF OLD.metric_unit = 'meters' AND OLD.edge_meters = 0 AND OLD.realized_quantity = 0
         AND coalesce(v_pcp_input_edge, 0) = 0 AND coalesce(NEW.realized_quantity, 0) = 0 THEN
        v_realized := 0;
        NEW.edge_meters := 0;
      END IF;
    END IF;
  END IF;

  NEW.realized_quantity := COALESCE(v_realized, 0);
  v_base := COALESCE(NULLIF(NEW.planned_target, 0), NULLIF(NEW.planned_capacity, 0), 0);
  NEW.difference_quantity := NEW.realized_quantity - v_base;
  NEW.efficiency_percent := CASE WHEN COALESCE(NEW.planned_target, 0) > 0
    THEN ROUND((NEW.realized_quantity / NEW.planned_target) * 100, 1)
    ELSE 0
  END;

  RETURN NEW;
END;
$function$;
