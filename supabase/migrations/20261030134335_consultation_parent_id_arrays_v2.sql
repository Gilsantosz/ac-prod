-- Materialize parent ID arrays so indexed point candidates precede public RLS.
-- Every public-table policy, DTO value, fallback and scope check is retained.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $parent_id_arrays$
DECLARE proc pg_catalog.pg_proc; prior jsonb; definition text; body text:=$new_body$
BEGIN
 IF p_piece_ids IS NULL THEN
  RETURN QUERY EXECUTE $legacy$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$legacy$ USING p_kind,p_id,p_piece_ids;
  RETURN;
 END IF;
 RETURN QUERY EXECUTE $query$WITH selected_pieces AS MATERIALIZED (
 SELECT p.* FROM public.production_pieces p WHERE p.is_active IS TRUE
 AND ($3 IS NULL OR p.id=ANY($3))
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
),
selected_lots AS MATERIALIZED (
 SELECT l.* FROM public.production_lots l WHERE l.id=ANY(ARRAY(SELECT DISTINCT p.lot_id FROM selected_pieces p))
),
selected_orders AS MATERIALIZED (
 SELECT o.* FROM public.production_orders o WHERE o.id=ANY(ARRAY(SELECT DISTINCT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id))
),
selected_batches AS MATERIALIZED (
 SELECT b.* FROM public.promob_import_batches b WHERE b.id=ANY(ARRAY(SELECT DISTINCT coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id))
),
selected_items AS MATERIALIZED (
 SELECT item.* FROM public.production_lot_items item WHERE item.id=ANY(ARRAY(SELECT DISTINCT p.legacy_production_lot_item_id FROM selected_pieces p))
)
 SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))

 FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id
 LEFT JOIN selected_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN selected_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN selected_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$query$ USING p_kind,p_id,p_piece_ids;
END
$new_body$;
BEGIN
 SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure('private.consultation_physical_rows_v2(text,uuid,uuid[])');
 IF pg_get_userbyid(proc.proowner)<>'postgres' OR proc.prosecdef OR proc.provolatile<>'s'
 OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
 OR NOT proc.proretset OR pg_get_function_result(proc.oid)<>'TABLE(piece_id uuid, body jsonb)'
 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_METADATA_DRIFT'; END IF;
 IF md5(proc.prosrc)='70d9e0598276463576c92c01182771d5' THEN RETURN; END IF;
 IF md5(proc.prosrc)<>'0974fd32285b397abf34976604705aba' OR md5(body)<>'70d9e0598276463576c92c01182771d5' THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_SOURCE_DRIFT'; END IF;
 prior:=to_jsonb(proc)-'prosrc';definition:=pg_get_functiondef(proc.oid);
 IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(p.prosrc)<>'70d9e0598276463576c92c01182771d5' OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_VERIFICATION_FAILED'; END IF;
END $parent_id_arrays$;
COMMIT;
