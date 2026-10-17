SET LOCAL lock_timeout='2s';
DO $rollback$
BEGIN
 IF md5(pg_get_functiondef('public.sync_production_lot_item_to_piece()'::regprocedure))='4d82ca37ec19e432c7209ca04fc4d6e2' THEN RETURN;END IF;
 IF md5(pg_get_functiondef('public.sync_production_lot_item_to_piece()'::regprocedure))<>'57b4c558cad08506fdfd92f463702029' THEN RAISE EXCEPTION 'PCP_IMAGE_STATE_ROLLBACK_SOURCE_CHANGED';END IF;
 EXECUTE $baseline$CREATE OR REPLACE FUNCTION public.sync_production_lot_item_to_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_lot_item public.lot_items%ROWTYPE;
  v_piece_id uuid;
  v_uid      text;
  v_tcode    text;
  v_order_id uuid;
BEGIN
  -- Busca o production_order_id do lote pai
  SELECT production_order_id INTO v_order_id
  FROM sector_workspace.production_lots
  WHERE id = NEW.lot_id;

  -- Se tiver origem em lot_items, busca os dados complementares
  IF NEW.source_lot_item_id IS NOT NULL THEN
    SELECT * INTO v_lot_item
    FROM sector_workspace.lot_items
    WHERE id = NEW.source_lot_item_id;
  END IF;

  -- Gera UID unico para a peca
  v_uid   := 'PC-' || to_char(now(), 'YYYYMMDD') || '-' ||
             upper(substring(encode(extensions.gen_random_bytes(4), 'hex') FROM 1 FOR 6));
  v_tcode := COALESCE(NEW.item_code, replace(v_uid, 'PC-', ''));

  -- Verifica se ja existe uma production_piece para este production_lot_item
  SELECT id INTO v_piece_id
  FROM sector_workspace.production_pieces
  WHERE legacy_production_lot_item_id = NEW.id
  ORDER BY created_at, id
  LIMIT 1;

  IF v_piece_id IS NULL THEN
    -- Cria nova peca
    INSERT INTO public.production_pieces (
      piece_uid, traceability_code, production_order_id, lot_id,
      module_name, environment, piece_name, description, material, color,
      thickness, width, height, length, edge_front, edge_back, edge_left,
      edge_right, requires_cut, requires_edge, requires_cnc, requires_joinery,
      requires_separation, requires_packaging, current_stage, status,
      source_origin, legacy_lot_item_id, legacy_production_lot_item_id, created_at
    ) VALUES (
      v_uid, v_tcode,
      COALESCE(v_order_id, (SELECT order_id FROM sector_workspace.production_lots WHERE id = NEW.lot_id)),
      NEW.lot_id,
      NULL,
      COALESCE(NEW.environment_name, v_lot_item.environment_name),
      -- piece_name: production_lot_items.product_name (coluna correta na tabela)
      COALESCE(NEW.product_name, v_lot_item.piece_name, 'Peça sem nome'),
      NULL,
      v_lot_item.material,
      v_lot_item.color,
      COALESCE(v_lot_item.thickness, 0),
      COALESCE(v_lot_item.width, 0),
      COALESCE(v_lot_item.height, 0),
      COALESCE(v_lot_item.depth, 0),
      v_lot_item.edge_front,
      v_lot_item.edge_back,
      v_lot_item.edge_left,
      v_lot_item.edge_right,
      COALESCE(v_lot_item.requires_cut, true),
      COALESCE(v_lot_item.requires_edge, false),
      COALESCE(v_lot_item.requires_cnc, false),
      COALESCE(v_lot_item.requires_joinery, false),
      COALESCE(v_lot_item.requires_separation, true),
      COALESCE(v_lot_item.requires_packaging, true),
      NEW.current_step,
      CASE
        WHEN NEW.status = 'completed' THEN 'completed'
        WHEN NEW.status = 'cancelled' THEN 'cancelled'
        WHEN NEW.status = 'rework'    THEN 'rework'
        ELSE 'planned'
      END,
      CASE WHEN NEW.source_lot_item_id IS NOT NULL THEN 'promob_xml' ELSE 'manual' END,
      NEW.source_lot_item_id,
      NEW.id,
      NEW.created_at
    ) RETURNING id INTO v_piece_id;

    INSERT INTO public.production_events (
      piece_id, traceability_code, production_order_id, lot_id,
      event_type, from_stage, to_stage, event_status, created_at
    ) VALUES (
      v_piece_id, v_tcode, v_order_id, NEW.lot_id,
      'reading', NULL, NEW.current_step, 'accepted', NEW.created_at
    );
  ELSE
    -- Atualiza peca existente
    UPDATE public.production_pieces
    SET current_stage = CASE
          WHEN pcp_import_batch_id IS NULL THEN NEW.current_step
          ELSE current_stage
        END,
        status = CASE
          WHEN NEW.status = 'completed' THEN 'completed'
          WHEN NEW.status = 'cancelled' THEN 'cancelled'
          WHEN NEW.status = 'rework'    THEN 'rework'
          ELSE 'in_progress'
        END,
        updated_at = now()
    WHERE id = v_piece_id;
  END IF;

  RETURN NEW;
END;
$function$
$baseline$;
END;$rollback$;
