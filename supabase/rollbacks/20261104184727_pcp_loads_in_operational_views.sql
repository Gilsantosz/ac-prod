BEGIN;

DO $rollback$
DECLARE
  source text;
  queue_return text := 'RETURN private.replacement_station_queue_loads_v1(v_result || jsonb_build_object(';
  queue_end text := E'\n    )\n  ), private.ws_requested_sector());\nEND';
  context_return text := E'v_context := public.get_replacement_order_context_impl(p_order_id);\n  return v_context || jsonb_strip_nulls(jsonb_build_object(''pcp_order_load_code'', private.replacement_piece_pcp_load_v1((v_context #>> ''{original_piece,id}'')::uuid, private.ws_requested_sector())));';
BEGIN
  source := pg_get_functiondef('public.get_replacement_station_queue_v4(text,text,integer,integer,text,text)'::regprocedure);
  IF position(queue_return IN source) = 0 OR position(queue_end IN source) = 0 THEN
    RAISE EXCEPTION 'PCP_LOAD_STATION_ROLLBACK_DRIFT';
  END IF;
  EXECUTE replace(replace(source, queue_return, 'RETURN v_result || jsonb_build_object('), queue_end, E'\n    )\n  );\nEND');

  source := pg_get_functiondef('public.get_replacement_order_context(uuid)'::regprocedure);
  IF position(context_return IN source) = 0 THEN RAISE EXCEPTION 'PCP_LOAD_CONTEXT_ROLLBACK_DRIFT'; END IF;
  EXECUTE replace(replace(source, 'v_origin_cell text; v_context jsonb;', 'v_origin_cell text;'), context_return,
    'return public.get_replacement_order_context_impl(p_order_id);');
END
$rollback$;

DROP POLICY pcp_loads_traceability_read ON public.pcp_order_load_assignments;
DROP FUNCTION private.replacement_station_queue_loads_v1(jsonb,uuid);
DROP FUNCTION private.replacement_piece_pcp_load_v1(uuid,uuid);

COMMIT;
