-- Bound header parent IDs before applying the unchanged public-table RLS.
-- Preserve every context field, target, selection check and complete lot list.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $context_id_arrays$
DECLARE p pg_catalog.pg_proc;prior jsonb;definition text;body text:=$body$
DECLARE record jsonb; lots jsonb; orders jsonb; batches jsonb; selected uuid:=private.ws_requested_sector();
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT private.sector_can_read(selected) THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','lot','order') OR p_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF p_kind='general_lot' THEN SELECT to_jsonb(b) INTO record FROM public.promob_import_batches b WHERE b.id=p_id AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 ELSIF p_kind='lot' THEN SELECT to_jsonb(l) INTO record FROM public.production_lots l WHERE l.id=p_id AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 ELSE SELECT to_jsonb(o) INTO record FROM public.production_orders o WHERE o.id=p_id AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)); END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'lot_code',l.lot_code,'order_number',l.order_number,'production_order_id',l.production_order_id,'order_id',l.order_id,'pcp_import_batch_id',l.pcp_import_batch_id,'general_lot_code',l.general_lot_code,'customer_name',l.customer_name,'created_at',l.created_at,'detail_archived_at',l.detail_archived_at,'status',l.status,'current_status',l.current_status) ORDER BY l.id),'[]')
 INTO lots FROM public.production_lots l WHERE CASE p_kind WHEN 'general_lot' THEN l.pcp_import_batch_id=p_id WHEN 'lot' THEN l.id=p_id ELSE l.production_order_id=p_id OR l.order_id=p_id END
 AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'file_name',b.file_name,'created_at',b.created_at,'production_archived',b.production_archived,'production_closed_at',b.production_closed_at,'documented_missing_parts',b.documented_missing_parts) ORDER BY b.id),'[]') INTO batches
 FROM public.promob_import_batches b WHERE b.id=ANY(ARRAY(SELECT (l->>'pcp_import_batch_id')::uuid FROM jsonb_array_elements(lots) l UNION ALL SELECT p_id WHERE p_kind='general_lot'))
 AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'order_code',o.order_code,'order_number',o.order_number,'customer_order_number',o.customer_order_number,'system_order_number',o.system_order_number,'customer_name',o.customer_name,'created_at',o.created_at) ORDER BY o.id),'[]') INTO orders
 FROM public.production_orders o WHERE o.id=ANY(ARRAY(SELECT coalesce((l->>'production_order_id')::uuid,(l->>'order_id')::uuid) FROM jsonb_array_elements(lots) l UNION ALL SELECT p_id WHERE p_kind='order'))
 AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o));
 -- Header DTOs expose the same fields as V1, never raw import metadata.
 IF p_kind='general_lot' THEN SELECT b INTO record FROM jsonb_array_elements(batches) b WHERE b->>'id'=p_id::text;
 ELSIF p_kind='lot' THEN SELECT l INTO record FROM jsonb_array_elements(lots) l WHERE l->>'id'=p_id::text;
 ELSE SELECT o INTO record FROM jsonb_array_elements(orders) o WHERE o->>'id'=p_id::text; END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('kind',p_kind,'id',p_id,'record',record,'lots',lots,'orders',orders,'batches',batches);
END $body$;
BEGIN
 SELECT * INTO STRICT p FROM pg_proc WHERE oid=to_regprocedure('private.consultation_context_v2(text,uuid)');
 IF pg_get_userbyid(p.proowner)<>'postgres' OR p.prosecdef OR p.provolatile<>'s'
 OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
 OR p.prorettype<>'jsonb'::regtype OR p.proretset
 THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_METADATA_DRIFT';END IF;
 IF md5(p.prosrc)='74218a3df6400bfc69353a3bc30a110f' THEN RETURN;END IF;
 IF md5(p.prosrc) IS DISTINCT FROM 'b10b42af8c2caea120ece17d30f952f6' OR md5(body) IS DISTINCT FROM '74218a3df6400bfc69353a3bc30a110f' THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_SOURCE_DRIFT';END IF;
 prior:=to_jsonb(p)-'prosrc';definition:=pg_get_functiondef(p.oid);
 IF strpos(definition,'$function$'||p.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_DEFINITION_DRIFT';END IF;
 EXECUTE replace(definition,'$function$'||p.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(f.prosrc) IS DISTINCT FROM '74218a3df6400bfc69353a3bc30a110f' OR (to_jsonb(f)-'prosrc') IS DISTINCT FROM prior FROM pg_proc f WHERE f.oid=p.oid)
 THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_VERIFY_FAILED';END IF;
END $context_id_arrays$;
COMMIT;
