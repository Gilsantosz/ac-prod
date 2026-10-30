-- Keep every public RLS policy. A point metadata proof only suppresses the
-- equivalent extra workspace predicate; any drift retains the original check.
-- This changes no actor claims, scope GUC, projection data, revision or flags.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $patch_read_bodies$
DECLARE item record; proc pg_catalog.pg_proc; prior jsonb; body text; definition text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
('private.consultation_feature_query_v2(text)','aef5f0b9eb6a5f236dc63cdc4c2a856d','24bc73d53a67e98a4a67cd0da414a53e','i',$body_0$
DECLARE base text:=$query$
 SELECT p.id,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity,c.is_replacement
 FROM public.production_pieces p JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
 WHERE __SCOPE__ AND p.is_active IS TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND p.id>=coalesce($3,'00000000-0000-0000-0000-000000000000'::uuid) AND ($3 IS NULL OR p.id>$3)
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
 AND ($5 IS NULL OR private.consultation_matches_v2(c.filter_body,c.categories,c.state,c.needs_review,$5))
 ORDER BY p.id LIMIT $4
$query$; direct text; legacy text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=$2)';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND coalesce(l.production_order_id,l.order_id)=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 replace(base,'__SCOPE__',legacy)||') legacy_rows ORDER BY 1 LIMIT $4';
END $body_0$),
('private.consultation_physical_rows_v2(text,uuid,uuid[])','0974fd32285b397abf34976604705aba','8df16fd0ea5c206469a7f7d3bca62eb7','s',$body_1$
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
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
$legacy$ USING p_kind,p_id,p_piece_ids;
  RETURN;
 END IF;
 RETURN QUERY EXECUTE $query$WITH selected_pieces AS MATERIALIZED (
 SELECT p.* FROM public.production_pieces p WHERE p.is_active IS TRUE
 AND ($3 IS NULL OR p.id=ANY($3))
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
),
selected_lots AS MATERIALIZED (
 SELECT l.* FROM public.production_lots l WHERE l.id IN(SELECT p.lot_id FROM selected_pieces p)
),
selected_orders AS MATERIALIZED (
 SELECT o.* FROM public.production_orders o WHERE o.id IN(SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_batches AS MATERIALIZED (
 SELECT b.* FROM public.promob_import_batches b WHERE b.id IN(SELECT coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_items AS MATERIALIZED (
 SELECT item.* FROM public.production_lot_items item WHERE item.id IN(SELECT p.legacy_production_lot_item_id FROM selected_pieces p)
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
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
$query$ USING p_kind,p_id,p_piece_ids;
END
$body_1$)
 ) changes(identity,before_md5,after_md5,volatility,body) LOOP
  SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure(item.identity);
  IF pg_get_userbyid(proc.proowner)<>'postgres' OR proc.prosecdef OR proc.provolatile::text<>item.volatility
  OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
  OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
  OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql') THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_METADATA_DRIFT: %',item.identity; END IF;
  IF md5(proc.prosrc)=item.after_md5 THEN CONTINUE; END IF;
  IF md5(proc.prosrc)<>item.before_md5 OR md5(item.body)<>item.after_md5 THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_SOURCE_DRIFT: %',item.identity; END IF;
  prior:=to_jsonb(proc)-'prosrc';definition:=pg_get_functiondef(proc.oid);
  IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||item.body||'$function$');
  IF (SELECT md5(p.prosrc)<>item.after_md5 OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
  THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_VERIFICATION_FAILED: %',item.identity; END IF;
 END LOOP;
END $patch_read_bodies$;
DO $patch_private_policy$
DECLARE prior jsonb; actual text;
BEGIN
 SELECT to_jsonb(p)-'polqual',md5(pg_get_expr(p.polqual,p.polrelid)) INTO STRICT prior,actual
 FROM pg_policy p WHERE p.polrelid='private.consultation_piece_features_v2'::regclass AND p.polname='consultation_feature_read_v2';
 IF actual NOT IN('387f9ea2abb13ca07ea126e9539ada00','a878991b4d737d45afd4562e41734dae')
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='private.consultation_piece_features_v2'::regclass
 AND p.polname='consultation_feature_read_v2' AND p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[] AND p.polwithcheck IS NULL)
 THEN RAISE EXCEPTION 'CONSULTATION_FEATURE_POLICY_DRIFT'; END IF;
 IF actual='387f9ea2abb13ca07ea126e9539ada00' THEN RETURN; END IF;
 ALTER POLICY consultation_feature_read_v2 ON private.consultation_piece_features_v2
 USING((SELECT public.can_view_order_consultation()) AND EXISTS(
 SELECT 1 FROM public.production_pieces p WHERE p.id=piece_id
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))));
 IF (SELECT md5(pg_get_expr(p.polqual,p.polrelid))<>'387f9ea2abb13ca07ea126e9539ada00'
 OR (to_jsonb(p)-'polqual') IS DISTINCT FROM prior FROM pg_policy p
 WHERE p.polrelid='private.consultation_piece_features_v2'::regclass AND p.polname='consultation_feature_read_v2')
 THEN RAISE EXCEPTION 'CONSULTATION_FEATURE_POLICY_VERIFICATION_FAILED'; END IF;
END $patch_private_policy$;
-- The unused proof helper remains; no DROP and no change to any feature rows.
COMMIT;
