-- Reuse parents already validated and locked within this one RPC call.
-- Cache keys include exact customer/project context. Divergent rows still run
-- existing conflict checks. Permission, sector, route, piece identity, duplicate,
-- write guards, auditing and finalization retain their existing behavior.
SET LOCAL lock_timeout='2s';
DO $migration$
DECLARE identity regprocedure:='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure;
 source text:=pg_get_functiondef(identity); metadata jsonb;
BEGIN
 IF md5(source)='f23b25a741d6df98140250de97ec61e6' THEN RETURN;END IF;
 IF md5(source)<>'8b3c5991b27c869dd677c9be6fae3722' THEN RAISE EXCEPTION 'PCP_PARENT_REUSE_SOURCE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile)
 INTO metadata FROM pg_proc WHERE oid=identity;
 source:=replace(source,$olddecl$  v_order_id uuid;$olddecl$,$newdecl$  v_order_id uuid;
  v_parent_key text;
  v_order_cache jsonb := '{}'::jsonb;
  v_lot_cache jsonb := '{}'::jsonb;$newdecl$);
 source:=replace(source,$oldorder$    INSERT INTO public.production_orders (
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
    RETURNING id INTO v_order_id;$oldorder$,$neworder$    v_parent_key := jsonb_build_array(v_row_order_code,v_row_customer,v_row_project)::text;
    v_order_id := (v_order_cache->>v_parent_key)::uuid;
    IF v_order_id IS NULL THEN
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
      v_order_cache := v_order_cache || jsonb_build_object(v_parent_key,v_order_id);
    END IF;$neworder$);
 source:=replace(source,$oldlot$    SELECT l.id, l.pcp_import_batch_id,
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
    END IF;$oldlot$,$newlot$    v_parent_key := jsonb_build_array(upper(v_row_lot_code),v_row_customer,v_row_order_code)::text;
    v_lot_id := (v_lot_cache->>v_parent_key)::uuid;
    IF v_lot_id IS NULL THEN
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
      v_lot_cache := v_lot_cache || jsonb_build_object(v_parent_key,v_lot_id);
    END IF;$newlot$);
 EXECUTE source;
 IF md5(pg_get_functiondef(identity))<>'f23b25a741d6df98140250de97ec61e6' OR
 (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN
  RAISE EXCEPTION 'PCP_PARENT_REUSE_POSTFLIGHT_FAILED';END IF;
END;$migration$;
-- Two importer/synchronizer lookups used full piece scans before this index.
CREATE INDEX IF NOT EXISTS idx_production_pieces_legacy_item_order
 ON public.production_pieces(legacy_production_lot_item_id,created_at,id)
 WHERE legacy_production_lot_item_id IS NOT NULL;
