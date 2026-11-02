CREATE OR REPLACE FUNCTION private.consultation_scope_keys_v2(p_row jsonb, p_relation text)
 RETURNS TABLE(kind text, target_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE lot uuid; ord uuid; batch uuid; related record; piece uuid;
BEGIN
 IF p_row IS NULL THEN RETURN; END IF;
 IF p_relation='production_entries' THEN
  FOR related IN SELECT DISTINCT candidate AS id
   FROM unnest(ARRAY[(p_row->>'production_order_id')::uuid,(p_row->>'order_id')::uuid]) AS ids(candidate)
   WHERE candidate IS NOT NULL ORDER BY candidate LOOP
   RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(jsonb_build_object('id',related.id),'production_orders');
  END LOOP;
 END IF;
 IF p_relation='ws_ownership' AND p_row->>'relation_name' IN('production_entries','production_stage_readings','production_collection_events') THEN
  p_relation:=p_row->>'relation_name';
  EXECUTE format('SELECT to_jsonb(e) FROM public.%I e WHERE e.id=$1',p_relation) INTO p_row USING (p_row->>'resource_id')::uuid;
  RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(p_row,p_relation);
  RETURN;
 END IF;
 IF p_relation='ws_ownership' AND p_row->>'relation_name' IN('production_machines','production_order_items') THEN
  FOR related IN
   SELECT to_jsonb(e) AS row_data,'production_entries'::text AS relation_name FROM public.production_entries e
    WHERE (p_row->>'relation_name'='production_machines' AND e.machine_id=(p_row->>'resource_id')::uuid)
     OR (p_row->>'relation_name'='production_order_items' AND e.order_item_id=(p_row->>'resource_id')::uuid)
   UNION ALL SELECT to_jsonb(r),'production_stage_readings'::text FROM public.production_stage_readings r
    WHERE (p_row->>'relation_name'='production_machines' AND r.machine_id=(p_row->>'resource_id')::uuid)
     OR (p_row->>'relation_name'='production_order_items' AND r.order_item_id=(p_row->>'resource_id')::uuid)
   UNION ALL SELECT to_jsonb(e),'production_collection_events'::text FROM public.production_collection_events e
    WHERE (p_row->>'relation_name'='production_machines' AND e.machine_id=(p_row->>'resource_id')::uuid)
     OR (p_row->>'relation_name'='production_order_items' AND e.order_item_id=(p_row->>'resource_id')::uuid)
   UNION ALL SELECT to_jsonb(r),'production_routes'::text FROM public.production_routes r
    WHERE p_row->>'relation_name'='production_order_items' AND r.order_item_id=(p_row->>'resource_id')::uuid
  LOOP
   RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(related.row_data,related.relation_name);
  END LOOP;
  RETURN;
 END IF;
 IF p_relation='ws_ownership' AND p_row->>'relation_name'='packing_volumes' THEN
  FOR related IN SELECT to_jsonb(p) AS row_data FROM public.production_pieces p WHERE p.volume_id=(p_row->>'resource_id')::uuid LOOP
   RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(related.row_data,'production_pieces');
  END LOOP;
  RETURN;
 END IF;
 IF p_relation='external_packaging_evidence' THEN
  SELECT imported.batch_id INTO batch FROM private.external_packaging_imports imported WHERE imported.id=(p_row->>'import_id')::uuid;
  IF batch IS NOT NULL THEN RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(jsonb_build_object('batch_id',batch),'external_packaging_imports'); END IF;
  SELECT to_jsonb(p) INTO p_row FROM public.production_pieces p WHERE p.id=(p_row->>'piece_id')::uuid;
  RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(p_row,'production_pieces');
  RETURN;
 END IF;
 IF p_relation IN('ws_edges','ws_relations','sector_access_control') THEN
  RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid;
  RETURN;
 END IF;
 IF p_relation IN('profiles','sector_profiles','sector_cells','cells','sectors','sector_access_config') THEN
  RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
 END IF;
 IF p_relation='ws_ownership' THEN
  IF p_row->>'relation_name' IN('profiles','cells','operators') THEN
   RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
  END IF;
  IF p_row->>'relation_name'='production_pieces' THEN
   SELECT to_jsonb(p) INTO p_row FROM public.production_pieces p WHERE p.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_pieces';
  ELSIF p_row->>'relation_name'='production_lots' THEN
   SELECT to_jsonb(l) INTO p_row FROM public.production_lots l WHERE l.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_lots';
  ELSIF p_row->>'relation_name'='production_orders' THEN
   SELECT to_jsonb(o) INTO p_row FROM public.production_orders o WHERE o.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_orders';
  ELSIF p_row->>'relation_name'='promob_import_batches' THEN
   SELECT to_jsonb(b) INTO p_row FROM public.promob_import_batches b WHERE b.id=(p_row->>'resource_id')::uuid;
   p_relation:='promob_import_batches';
  ELSE
   -- Unmapped ownership can still authorize a captured child through ws_edges.
   -- A global stamp is conservative and avoids per-row graph scans.
   RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid;
   RETURN;
  END IF;
 END IF;
 IF p_relation='external_packaging_decisions' THEN
  SELECT i.batch_id INTO batch FROM private.external_packaging_imports i WHERE i.id=(p_row->>'import_id')::uuid;
  IF batch IS NOT NULL THEN RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(jsonb_build_object('batch_id',batch),'external_packaging_imports'); END IF;
  RETURN;
 END IF;
 IF p_relation='production_orders' THEN
  ord:=(p_row->>'id')::uuid;
  RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
  FOR related IN SELECT l.id,l.pcp_import_batch_id FROM public.production_lots l
   WHERE l.production_order_id=ord OR l.order_id=ord ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'general_lot'::text,related.pcp_import_batch_id::uuid WHERE related.pcp_import_batch_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 IF p_relation IN('promob_import_batches','external_packaging_imports') THEN
  batch:=CASE WHEN p_relation='promob_import_batches' THEN (p_row->>'id')::uuid ELSE (p_row->>'batch_id')::uuid END;
  RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
  FOR related IN SELECT l.id,coalesce(l.production_order_id,l.order_id) order_id FROM public.production_lots l
   WHERE l.pcp_import_batch_id=batch ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'order'::text,related.order_id::uuid WHERE related.order_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 lot:=CASE WHEN p_relation='production_lots' THEN (p_row->>'id')::uuid ELSE (p_row->>'lot_id')::uuid END;
 ord:=coalesce((p_row->>'production_order_id')::uuid,(p_row->>'order_id')::uuid);
 batch:=(p_row->>'pcp_import_batch_id')::uuid;
 piece:=(p_row->>'piece_id')::uuid;
 IF lot IS NULL AND piece IS NOT NULL THEN
  SELECT p.lot_id,coalesce(ord,p.production_order_id),coalesce(batch,p.pcp_import_batch_id) INTO lot,ord,batch
  FROM public.production_pieces p WHERE p.id=piece;
 END IF;
 IF lot IS NOT NULL THEN
  SELECT l.production_order_id,l.order_id,l.pcp_import_batch_id INTO related FROM public.production_lots l WHERE l.id=lot;
  IF FOUND THEN ord:=coalesce(ord,related.production_order_id,related.order_id);batch:=coalesce(batch,related.pcp_import_batch_id); END IF;
 END IF;
 RETURN QUERY SELECT 'lot'::text,lot::uuid WHERE lot IS NOT NULL;
 RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
 RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
END $function$
