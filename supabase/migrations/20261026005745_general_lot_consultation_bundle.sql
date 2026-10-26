BEGIN;
CREATE FUNCTION public.get_general_lot_consultation_v1(p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $bundle$
DECLARE selected uuid:=private.ws_requested_sector(); batch jsonb; lots jsonb; pieces jsonb; orders jsonb; extra_lots jsonb;
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 SELECT to_jsonb(source) INTO batch FROM (SELECT b.id,b.general_lot_code,b.file_name,b.created_at,b.production_archived,b.production_closed_at FROM public.promob_import_batches b WHERE b.id=p_batch_id) source;
 IF batch IS NULL THEN RETURN jsonb_build_object('version',1,'complete',true,'found',false,'sector_id',selected,'batch_id',p_batch_id); END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.id),'[]'::jsonb) INTO lots FROM
  (SELECT l.id,l.lot_code,l.order_number,l.production_order_id,l.order_id,l.pcp_import_batch_id,l.general_lot_code,l.customer_name,l.created_at,l.detail_archived_at,l.status,l.current_status FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id ORDER BY l.id LIMIT 50001) source;
 SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.id),'[]'::jsonb) INTO pieces FROM
  (SELECT p.id,p.traceability_code,p.piece_code,p.machining_code,p.machining_side_a,p.machining_side_b,p.machining_source,p.piece_name,p.description,p.material,p.color,p.length,p.width,p.thickness,p.height,p.quantity,p.lot_id,p.production_order_id,p.pcp_import_batch_id,p.is_active,p.is_rework,p.is_replacement,p.is_blocked,p.block_reason,p.status,p.current_stage,p.updated_at,p.route_steps,p.completed_steps,p.manual_joinery,p.manual_joinery_reason,p.requires_joinery,p.environment,p.environment_name,p.order_number,p.lot_code,p.general_lot_code,p.customer_name,p.module_name,p.grain_direction,p.edge_front,p.edge_back,p.edge_left,p.edge_right,p.sequence_number,p.total_in_lot,CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END pcp_item
   FROM public.production_pieces p LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
   WHERE p.is_active IS TRUE AND (p.pcp_import_batch_id=p_batch_id OR (p.pcp_import_batch_id IS NULL AND p.lot_id IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(lots))))
   ORDER BY p.id LIMIT 50001) source;
 IF jsonb_array_length(pieces)>50000 OR jsonb_array_length(lots)>50000 THEN RAISE EXCEPTION 'Consulta muito grande. Selecione um pedido menor. Nenhum total parcial foi exibido.' USING errcode='54000'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.id),'[]'::jsonb) INTO extra_lots FROM
  (SELECT l.id,l.lot_code,l.order_number,l.production_order_id,l.order_id,l.pcp_import_batch_id,l.general_lot_code,l.customer_name,l.created_at,l.detail_archived_at,l.status,l.current_status FROM public.production_lots l
   WHERE l.id IN(SELECT (value->>'lot_id')::uuid FROM jsonb_array_elements(pieces))
    AND l.id NOT IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(lots))) source;
 lots:=lots || extra_lots;
 SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.id),'[]'::jsonb) INTO orders FROM
  (SELECT o.id,o.order_code,o.order_number,o.customer_order_number,o.system_order_number,o.customer_name,o.created_at FROM public.production_orders o WHERE o.id IN(
   SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id)
   FROM jsonb_to_recordset(pieces) p(production_order_id uuid,lot_id uuid)
   LEFT JOIN jsonb_to_recordset(lots) l(id uuid,production_order_id uuid,order_id uuid) ON l.id=p.lot_id)) source;
 RETURN jsonb_build_object('version',1,'complete',true,'found',true,'sector_id',selected,'batch_id',p_batch_id,
  'as_of',statement_timestamp(),'record',batch,'lots',lots,'pieces',pieces,'piece_count',jsonb_array_length(pieces),'orders',orders,'batches',jsonb_build_array(batch));
END $bundle$;
REVOKE ALL ON FUNCTION public.get_general_lot_consultation_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_general_lot_consultation_v1(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
