-- Keep the explicit PCP route for unlabelled PaiLeo/panels/strips; persist machining code.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure)) <> '64d054289f076bab43ebe9225efe3510'
    OR md5(pg_get_functiondef('public.parse_pcp_route_tokens(text)'::regprocedure)) <> '0163002189b3ffba5f33a318e89f9f08' THEN
    RAISE EXCEPTION 'PCP_IMPORT_SOURCE_CHANGED';
  END IF;
END;
$guard$;
DO $route_definition$
BEGIN
  EXECUTE replace($route_source$CREATE OR REPLACE FUNCTION public.parse_pcp_route_tokens(p_route_text text)
 RETURNS text[]
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_route_clean text;
  v_tokens text[];
  v_token text;
  v_stages text[] := '{}'::text[];
  v_ordered text[] := ARRAY['cut', 'edge', 'drill', 'cnc', 'canal', 'maranello', 'portajoias', 'sorrento', 'usi_especial', 'rasgo_freggio', 'joinery', 'separation', 'packaging'];
  v_result text[] := '{}'::text[];
  v_stage text;
BEGIN
  -- Normaliza tokens compostos antes do split
  v_route_clean := UPPER(COALESCE(p_route_text, ''));
  v_route_clean := REPLACE(v_route_clean, 'USI ESPECIAL', 'USIESPECIAL');
  v_route_clean := REPLACE(v_route_clean, 'PORTA JOIAS', 'PORTAJOIAS');
  v_route_clean := REPLACE(v_route_clean, 'RASGO FREGGIO', 'RASGOFREGGIO');

  -- Divide o texto por delimitadores comuns
  v_tokens := regexp_split_to_array(v_route_clean, '[\s,;/+\-]+');
@@PCP_ROUTE_BLANK@@
  FOREACH v_token IN ARRAY v_tokens LOOP
    v_token := TRIM(v_token);
    IF v_token = 'CORTAR' OR v_token = 'CORTE' THEN
      v_stages := array_append(v_stages, 'cut');
    ELSIF v_token = 'BORDEAR' OR v_token = 'BORDO' OR v_token = 'BORDA' OR v_token = 'EDGE' THEN
      v_stages := array_append(v_stages, 'edge');
    ELSIF v_token = 'FURAR' OR v_token = 'FURAÇÃO' OR v_token = 'DRILL' THEN
      v_stages := array_append(v_stages, 'drill');
    ELSIF v_token = 'USINAGEM' OR v_token = 'CNC' OR v_token = 'USINAR' THEN
      v_stages := array_append(v_stages, 'cnc');
    ELSIF v_token = 'CANAL' OR v_token = 'RASGO' THEN
      v_stages := array_append(v_stages, 'canal');
    ELSIF v_token = 'MARANELLO' THEN
      v_stages := array_append(v_stages, 'maranello');
    ELSIF v_token = 'PORTAJOIAS' THEN
      v_stages := array_append(v_stages, 'portajoias');
    ELSIF v_token = 'SORRENTO' THEN
      v_stages := array_append(v_stages, 'sorrento');
    ELSIF v_token = 'USIESPECIAL' THEN
      v_stages := array_append(v_stages, 'usi_especial');
    ELSIF v_token = 'RASGOFREGGIO' THEN
      v_stages := array_append(v_stages, 'rasgo_freggio');
    ELSIF v_token = 'MARCENARIA' OR v_token = 'JOINERY' THEN
      v_stages := array_append(v_stages, 'joinery');
    END IF;
  END LOOP;

  -- Garante Separação e Embalagem ao final de todas as rotas
  v_stages := array_append(v_stages, 'separation');
  v_stages := array_append(v_stages, 'packaging');

  -- Ordena de forma determinística canônica e remove duplicados
  FOREACH v_stage IN ARRAY v_ordered LOOP
    IF v_stage = ANY(v_stages) THEN
      v_result := array_append(v_result, v_stage);
    END IF;
  END LOOP;

  RETURN v_result;
END;
$function$$route_source$, '@@PCP_ROUTE_BLANK@@', '  ');
END;
$route_definition$;

CREATE OR REPLACE FUNCTION public.commit_pcp_import(p_batch_id uuid, p_order_code text, p_lot_code text, p_customer text, p_project_name text, p_mapping_profile text, p_mapping_version integer, p_rows jsonb, p_finalize boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '55s'
AS $function$
DECLARE
  v_row jsonb;
  v_current_user uuid := auth.uid();
  v_order_id uuid;
  v_first_order_id uuid;
  v_lot_id uuid;
  v_piece_id uuid;
  v_lot_item_id uuid;
  v_route_steps text[];
  v_row_order_code text;
  v_row_general_lot_code text;
  v_row_lot_code text;
  v_row_customer text;
  v_row_project text;
  v_barcode text;
  v_check_barcode text;
  v_route text;
  v_piece_code text;
  v_piece_name text;
  v_manual_joinery boolean;
  v_no_physical_barcode boolean;
  v_routed_without_label boolean;
  v_quantity integer;
  v_material text;
  v_color text;
  v_thickness numeric;
  v_width numeric;
  v_height numeric;
  v_environment text;
  v_module text;
  v_piece_uid text;
  v_suffix text;
  v_inserted_pieces integer := 0;
  v_inserted_rows integer := 0;
  v_order_count integer := 0;
  v_lot_count integer := 0;
  v_customer_count integer := 0;
  v_total_batch_pieces integer := 0;
  v_total_batch_rows integer := 0;
  v_existing_batch_id uuid;
  v_batch_general_lot_code text;
  v_existing_lot_batch_id uuid;
  v_existing_lot_customer text;
  i integer;
BEGIN
  IF v_current_user IS NULL OR public.get_my_role() NOT IN ('admin','manager','supervisor') THEN
    RAISE EXCEPTION 'Usuário sem permissão para confirmar importação PCP.' USING ERRCODE = '42501';
  END IF;

  SELECT general_lot_code INTO v_batch_general_lot_code
  FROM sector_workspace.promob_import_batches
  WHERE id = p_batch_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote de importação % não localizado.', p_batch_id USING ERRCODE = 'P0008';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'A importação PCP não contém linhas válidas.' USING ERRCODE = 'P0009';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_row_order_code := COALESCE(NULLIF(TRIM(v_row->>'orderCode'), ''), NULLIF(TRIM(p_order_code), ''), 'PED-' || p_batch_id::text);
    v_row_general_lot_code := COALESCE(NULLIF(TRIM(v_row->>'generalLotCode'), ''), NULLIF(TRIM(p_lot_code), ''));
    v_row_lot_code := NULLIF(TRIM(v_row->>'clientLotCode'), '');
    v_row_customer := COALESCE(NULLIF(TRIM(v_row->>'customer'), ''), NULLIF(TRIM(p_customer), ''), 'Cliente não informado');
    v_row_project := COALESCE(NULLIF(TRIM(v_row->>'projectName'), ''), NULLIF(TRIM(p_project_name), ''), '');
    v_barcode := UPPER(TRIM(COALESCE(v_row->>'barcode', '')));
    v_check_barcode := UPPER(TRIM(COALESCE(v_row->>'checkBarcode', '')));
    v_route := TRIM(COALESCE(v_row->>'route', ''));
    v_piece_code := COALESCE(NULLIF(TRIM(v_row->>'pieceCode'), ''), v_barcode);
    v_piece_name := COALESCE(NULLIF(TRIM(v_row->>'pieceName'), ''), 'Sem nome');
    v_manual_joinery := COALESCE((v_row->>'manualJoinery')::boolean, false);
    v_no_physical_barcode := (v_row ? 'physicalBarcode' AND coalesce(trim(v_row->>'physicalBarcode'),'') = '')
      OR v_barcode LIKE 'MARCENARIA-%' OR v_barcode LIKE 'PCP-SEM-ETIQUETA-%';
    v_routed_without_label := v_no_physical_barcode
      AND lower(v_piece_name) ~ '(^|[^a-z0-9])(paileo|painel)([^a-z0-9]|$)'
      AND lower(v_piece_name) !~ '(^|[^a-z0-9])(gallardo|maranello|maranelo|tamburato|sorrento|pivotante)([^a-z0-9]|$)';
    IF v_routed_without_label THEN
      IF nullif(trim(v_row->>'pieceCode'),'') IS NULL OR v_route = ''
         OR cardinality(public.parse_pcp_route_tokens(v_route)) <= 2 THEN
        RAISE EXCEPTION 'Peça sem etiqueta exige código de usinagem (N) e roteiro de produção explícito (AA).' USING ERRCODE = '22023';
      END IF;
      IF v_check_barcode <> '' THEN
        RAISE EXCEPTION 'Código de conferência preenchido em peça sem etiqueta física.' USING ERRCODE = '22023';
      END IF;
      -- A machining code is not a unique physical traceability label.
      -- Keep the file route and the manual tag, without injecting joinery.
      v_manual_joinery := false;
      IF v_barcode NOT LIKE 'MARCENARIA-%' AND EXISTS (
        SELECT 1 FROM sector_workspace.production_pieces existing
        WHERE existing.piece_uid = trim(both '-' from regexp_replace(upper(concat_ws('-',
          'MARCENARIA',v_row_general_lot_code,v_row_lot_code,v_piece_code)), '[^A-Z0-9]+','-','g'))
      ) THEN
        RAISE EXCEPTION 'Peça já cadastrada com identificação manual anterior. Não reimporte o arquivo.' USING ERRCODE = '23505';
      END IF;
    END IF;
    v_quantity := 1;
    v_material := NULLIF(TRIM(v_row->>'material'), '');
    v_color := NULLIF(TRIM(v_row->>'color'), '');
    v_thickness := NULLIF(REPLACE(v_row->>'thickness', ',', '.'), '')::numeric;
    v_width := NULLIF(REPLACE(v_row->>'width', ',', '.'), '')::numeric;
    v_height := NULLIF(REPLACE(v_row->>'height', ',', '.'), '')::numeric;
    v_environment := NULLIF(TRIM(v_row->>'environmentName'), '');
    v_module := NULLIF(TRIM(v_row->>'moduleName'), '');

    IF v_barcode = '' THEN
      RAISE EXCEPTION 'Linha % sem código de barras.', COALESCE((v_row->>'row_number')::integer, v_inserted_rows + 1);
    END IF;
    IF v_row_general_lot_code IS NULL THEN
      RAISE EXCEPTION 'Linha % sem lote geral PCP.', COALESCE((v_row->>'row_number')::integer, v_inserted_rows + 1);
    END IF;
    IF v_batch_general_lot_code IS NULL OR v_batch_general_lot_code = '' THEN
      v_batch_general_lot_code := v_row_general_lot_code;
      UPDATE public.promob_import_batches
      SET general_lot_code = v_batch_general_lot_code
      WHERE id = p_batch_id;
    ELSIF v_batch_general_lot_code <> v_row_general_lot_code THEN
      RAISE EXCEPTION 'Linha % pertence ao lote geral %, mas esta importação é do lote geral %.',
        COALESCE((v_row->>'row_number')::integer, v_inserted_rows + 1),
        v_row_general_lot_code,
        v_batch_general_lot_code;
    END IF;
    IF v_row_lot_code IS NULL THEN
      RAISE EXCEPTION 'Linha % sem lote do cliente.', COALESCE((v_row->>'row_number')::integer, v_inserted_rows + 1);
    END IF;
    IF v_check_barcode <> '' AND v_check_barcode <> v_barcode THEN
      RAISE EXCEPTION 'Linha % com divergência entre código e conferência (% <> %).',
        COALESCE((v_row->>'row_number')::integer, v_inserted_rows + 1), v_barcode, v_check_barcode;
    END IF;

    INSERT INTO public.production_orders (
      order_code, system_order_number, order_number, customer_name,
      customer_legal_name, promob_project_name, status, created_by
    ) VALUES (
      v_row_order_code, v_row_order_code, v_row_order_code, v_row_customer,
      v_row_customer, v_row_project, 'planned', v_current_user
    )
    ON CONFLICT (order_code) DO UPDATE
    SET customer_name = CASE
          WHEN public.production_orders.customer_name = '' THEN EXCLUDED.customer_name
          ELSE public.production_orders.customer_name
        END,
        customer_legal_name = COALESCE(public.production_orders.customer_legal_name, EXCLUDED.customer_legal_name),
        promob_project_name = COALESCE(public.production_orders.promob_project_name, EXCLUDED.promob_project_name),
        updated_at = now()
    RETURNING id INTO v_order_id;

    v_first_order_id := COALESCE(v_first_order_id, v_order_id);

    SELECT l.id, l.pcp_import_batch_id,
           (SELECT pli.customer_name FROM sector_workspace.production_lot_items pli WHERE pli.lot_id = l.id AND pli.customer_name IS NOT NULL LIMIT 1)
    INTO v_lot_id, v_existing_lot_batch_id, v_existing_lot_customer
    FROM sector_workspace.production_lots l
    WHERE upper(l.lot_code) = upper(v_row_lot_code)
    FOR UPDATE;

    IF v_lot_id IS NULL THEN
      INSERT INTO public.production_lots (
        lot_code, order_id, production_order_id, order_number, customer_name,
        status, created_by, pcp_import_batch_id, actual_start
      ) VALUES (
        v_row_lot_code, v_order_id, v_order_id, v_row_order_code, v_row_customer,
        'planned', v_current_user, p_batch_id, NULL
      ) RETURNING id INTO v_lot_id;
    ELSE
      IF v_existing_lot_batch_id IS NOT NULL AND v_existing_lot_batch_id <> p_batch_id THEN
        RAISE EXCEPTION 'Lote do cliente % já pertence a outro lote geral PCP.', v_row_lot_code;
      END IF;
      IF v_existing_lot_customer IS NOT NULL AND lower(v_existing_lot_customer) <> lower(v_row_customer) THEN
        RAISE EXCEPTION 'Lote do cliente % está vinculado a % e não pode receber peças de %.',
          v_row_lot_code, v_existing_lot_customer, v_row_customer;
      END IF;
      UPDATE public.production_lots
      SET pcp_import_batch_id = p_batch_id,
          customer_name = COALESCE(NULLIF(customer_name, ''), v_row_customer),
          order_number = COALESCE(NULLIF(order_number, ''), v_row_order_code),
          updated_at = now()
      WHERE id = v_lot_id;
    END IF;

    INSERT INTO public.pcp_import_rows (
      batch_id, row_number, raw_cells, normalized_payload, barcode_raw,
      barcode_normalized, validation_status, validation_errors,
      mapping_version, row_hash
    ) VALUES (
      p_batch_id,
      COALESCE((v_row->>'row_number')::integer, v_inserted_rows + 1),
      COALESCE(v_row->'raw_cells', '[]'::jsonb),
      v_row,
      v_barcode,
      v_barcode,
      'valid',
      '[]'::jsonb,
      COALESCE(p_mapping_version, 1),
      md5(p_batch_id::text || ':' || v_row::text)
    )
    ON CONFLICT (batch_id, row_number) DO UPDATE
    SET raw_cells = EXCLUDED.raw_cells,
        normalized_payload = EXCLUDED.normalized_payload,
        barcode_raw = EXCLUDED.barcode_raw,
        barcode_normalized = EXCLUDED.barcode_normalized,
        validation_status = EXCLUDED.validation_status,
        validation_errors = EXCLUDED.validation_errors,
        mapping_version = EXCLUDED.mapping_version,
        row_hash = EXCLUDED.row_hash;

    v_route_steps := public.parse_pcp_route_tokens(v_route);
    IF v_manual_joinery THEN
      v_route_steps := array_prepend('joinery', array_remove(v_route_steps, 'joinery'));
    END IF;

    FOR i IN 1..v_quantity LOOP
      v_suffix := CASE WHEN v_quantity > 1 THEN '-' || i::text ELSE '' END;
      v_piece_uid := v_barcode || v_suffix;

      SELECT pcp_import_batch_id INTO v_existing_batch_id
      FROM sector_workspace.production_pieces
      WHERE piece_uid = v_piece_uid;

      IF FOUND THEN
        IF v_existing_batch_id = p_batch_id THEN
          CONTINUE;
        END IF;
        RAISE EXCEPTION 'Código de barras % já pertence a outra importação PCP.', v_piece_uid;
      END IF;

      INSERT INTO public.production_lot_items (
        lot_id, item_code, product_code, product_name, current_step, status,
        lot_code, load_number, order_number, customer_name, environment_name,
        pieces_quantity
      ) VALUES (
        v_lot_id, v_piece_uid, v_piece_code, v_piece_name,
        COALESCE(v_route_steps[1], 'Importado'), 'pending',
        v_row_lot_code, NULL, v_row_order_code, v_row_customer, v_environment, 1
      ) RETURNING id INTO v_lot_item_id;

      v_piece_id := NULL;
      SELECT id INTO v_piece_id
      FROM sector_workspace.production_pieces
      WHERE legacy_production_lot_item_id = v_lot_item_id
      ORDER BY created_at, id
      LIMIT 1
      FOR UPDATE;

      IF v_piece_id IS NULL THEN
        INSERT INTO public.production_pieces (
          piece_uid, traceability_code, piece_code, production_order_id, lot_id,
          module_name, environment, piece_name, material, color,
          thickness, width, height, length, requires_joinery, manual_joinery,
          manual_joinery_reason, current_stage, status,
          source_origin, legacy_production_lot_item_id, route_steps,
          pcp_import_batch_id, created_by
        ) VALUES (
          v_piece_uid, v_piece_uid, v_piece_code, v_order_id, v_lot_id,
          v_module, v_environment, v_piece_name, v_material, v_color,
          v_thickness, v_width, v_height, v_height, v_manual_joinery, v_manual_joinery,
          NULLIF(TRIM(v_row->>'manualJoineryReason'), ''),
          COALESCE(v_route_steps[1], 'created'), 'planned',
          CASE
            WHEN lower(COALESCE(v_row->>'sourceFormat', p_mapping_profile, '')) LIKE '%csv%' THEN 'csv'
            ELSE 'xlsx'
          END,
          v_lot_item_id, v_route_steps, p_batch_id, v_current_user
        ) RETURNING id INTO v_piece_id;
      ELSE
        UPDATE public.production_pieces
        SET piece_uid = v_piece_uid,
            traceability_code = v_piece_uid,
            piece_code = v_piece_code,
            production_order_id = v_order_id,
            lot_id = v_lot_id,
            module_name = v_module,
            environment = v_environment,
            piece_name = v_piece_name,
            material = v_material,
            color = v_color,
            thickness = v_thickness,
            width = v_width,
            height = v_height,
            length = v_height,
            requires_joinery = v_manual_joinery,
            manual_joinery = v_manual_joinery,
            manual_joinery_reason = NULLIF(TRIM(v_row->>'manualJoineryReason'), ''),
            current_stage = COALESCE(v_route_steps[1], 'created'),
            status = 'planned',
            source_origin = CASE
              WHEN lower(COALESCE(v_row->>'sourceFormat', p_mapping_profile, '')) LIKE '%csv%' THEN 'csv'
              ELSE 'xlsx'
            END,
            route_steps = v_route_steps,
            pcp_import_batch_id = p_batch_id,
            created_by = v_current_user,
            updated_at = now()
        WHERE id = v_piece_id;

        UPDATE public.production_events
        SET traceability_code = v_piece_uid,
            production_order_id = v_order_id,
            event_type = 'note',
            from_stage = NULL,
            to_stage = COALESCE(v_route_steps[1], 'created'),
            notes = 'Peça criada pela importação PCP.',
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
              'source', 'pcp_import',
              'pcp_import_batch_id', p_batch_id,
              'general_lot_code', v_row_general_lot_code,
              'client_lot_code', v_row_lot_code
            )
        WHERE piece_id = v_piece_id
          AND event_type = 'reading'
          AND operator_id IS NULL
          AND legacy_stage_reading_id IS NULL;
      END IF;

      INSERT INTO public.production_tags (
        lot_id, item_id, piece_id, tag_value, tag_type, active
      ) VALUES (
        v_lot_id, v_lot_item_id, v_piece_id, v_piece_uid,
        CASE WHEN v_manual_joinery OR v_no_physical_barcode THEN 'manual' ELSE 'barcode' END,
        true
      );

      v_inserted_pieces := v_inserted_pieces + 1;
    END LOOP;

    v_inserted_rows := v_inserted_rows + 1;
  END LOOP;

  SELECT count(*),
         count(DISTINCT p.production_order_id),
         count(DISTINCT p.lot_id),
         count(DISTINCT NULLIF(TRIM(l.customer_name), ''))
  INTO v_total_batch_pieces, v_order_count, v_lot_count, v_customer_count
  FROM sector_workspace.production_pieces p
  LEFT JOIN sector_workspace.production_lots l ON l.id = p.lot_id
  WHERE p.pcp_import_batch_id = p_batch_id;

  SELECT count(*) INTO v_total_batch_rows
  FROM sector_workspace.pcp_import_rows
  WHERE batch_id = p_batch_id;

  SELECT production_order_id INTO v_first_order_id
  FROM sector_workspace.production_pieces
  WHERE pcp_import_batch_id = p_batch_id
    AND production_order_id IS NOT NULL
  ORDER BY created_at, id
  LIMIT 1;

  UPDATE public.production_lots l
  SET planned_quantity = x.piece_count,
      pending_quantity = x.piece_count,
      progress_percent = 0,
      updated_at = now()
  FROM (
    SELECT lot_id, count(*)::numeric AS piece_count
    FROM sector_workspace.production_pieces
    WHERE pcp_import_batch_id = p_batch_id
    GROUP BY lot_id
  ) x
  WHERE l.id = x.lot_id;

  UPDATE public.promob_import_batches
  SET status = CASE WHEN p_finalize THEN 'processed' ELSE 'parsed' END,
      imported_at = CASE WHEN p_finalize THEN now() ELSE imported_at END,
      validated_at = CASE WHEN p_finalize THEN now() ELSE validated_at END,
      customer_name = CASE WHEN v_order_count > 1 THEN 'Múltiplos clientes' ELSE p_customer END,
      promob_project_name = p_project_name,
      order_code = CASE WHEN v_order_count > 1 THEN 'Múltiplos pedidos' ELSE p_order_code END,
      generated_op_id = CASE WHEN v_order_count = 1 THEN v_first_order_id ELSE NULL END,
      total_parts = v_total_batch_pieces,
      client_lots_count = v_lot_count,
      customers_count = v_customer_count,
      source_format = p_mapping_profile,
      mapping_profile = p_mapping_profile,
      mapping_version = COALESCE(p_mapping_version, 1),
      total_lines = v_total_batch_rows,
      valid_lines = v_total_batch_rows,
      empty_lines = 0,
      duplicate_lines = 0,
      notes = format(
        'PCP consolidado: %s peças, %s pedido(s), %s lote(s).',
        v_total_batch_pieces, v_order_count, v_lot_count
      )
  WHERE id = p_batch_id;

  PERFORM public.refresh_pcp_batch_progress(p_batch_id);

  IF p_finalize THEN
    -- Gerar capas automaticamente ao finalizar
    PERFORM public.create_customer_covers_for_batch(p_batch_id);

    INSERT INTO public.pcp_import_logs (
      import_file_id, user_id, action, message, severity, metadata_json
    ) VALUES (
      p_batch_id,
      v_current_user,
      'PCP_IMPORT',
      format(
        'Importação PCP finalizada: %s peças, %s pedido(s), %s lote(s).',
        v_total_batch_pieces, v_order_count, v_lot_count
      ),
      'info',
      jsonb_build_object(
        'pieces_created', v_total_batch_pieces,
        'source_rows', v_total_batch_rows,
        'orders', v_order_count,
        'lots', v_lot_count,
        'pcp_import_batch_id', p_batch_id
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', p_batch_id,
    'pieces_created', v_total_batch_pieces,
    'pieces_created_in_chunk', v_inserted_pieces,
    'rows_imported', v_total_batch_rows,
    'rows_imported_in_chunk', v_inserted_rows,
    'orders', v_order_count,
    'lots', v_lot_count,
    'finalized', p_finalize
  );
EXCEPTION WHEN OTHERS THEN
  UPDATE public.promob_import_batches
  SET status = 'error', error_message = SQLERRM
  WHERE id = p_batch_id;
  RAISE;
END;
$function$;
