BEGIN;
-- A declared active order without an eligible physical root must not vanish
-- from a report that promises the complete order population.
DO $patch$
DECLARE definition text;
 anchor text:=$anchor$ IF (SELECT coalesce(sum((x->>'planned')::bigint),0) FROM jsonb_array_elements(result_lots) x)<>root_count THEN RAISE EXCEPTION 'REPORT_LOT_SOURCE_INCOMPLETE'; END IF;$anchor$;
 addition text:=$guard$
 -- Require every active order to be represented, including source gaps.
 IF jsonb_array_length(result_orders) IS DISTINCT FROM order_count THEN RAISE EXCEPTION 'REPORT_LOT_SOURCE_INCOMPLETE'; END IF;$guard$;
BEGIN
 SELECT pg_get_functiondef('public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure) INTO definition;
 IF position(anchor IN definition)=0 OR position(addition IN definition)>0 THEN RAISE EXCEPTION 'COMETA_ORDER_GUARD_PATCH_TARGET'; END IF;
 EXECUTE replace(definition,anchor,anchor||addition);
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
