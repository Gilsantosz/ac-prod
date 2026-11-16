BEGIN;
-- Additive read bridge. Existing workspace views, file-job helpers, grants and
-- sealed collection contracts are deliberately untouched.
CREATE FUNCTION private.recipient_report_cell_key_v1(value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT lower(regexp_replace(btrim(translate(coalesce(value,''),
 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç',
 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')),'\s+',' ','g'))
$$;
CREATE FUNCTION private.recipient_report_cell_allowed_v1(value text,allowed text[],registry text[]) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE normalized text:=private.recipient_report_cell_key_v1(value); matches text[];
BEGIN
 -- An exact registry identity always wins over whitespace or historical aliases.
 IF value=ANY(registry) THEN RETURN value=ANY(allowed); END IF;
 matches:=ARRAY(SELECT name FROM unnest(registry) name WHERE private.recipient_report_cell_key_v1(name)=normalized);
 IF cardinality(matches)>0 THEN RETURN cardinality(matches)=1 AND matches[1]=ANY(allowed); END IF;
 normalized:=CASE normalized WHEN 'borda' THEN 'bordo' WHEN 'furadeira' THEN 'furacao' WHEN 'usinagem' THEN 'usinagem cnc' ELSE normalized END;
 matches:=ARRAY(SELECT name FROM unnest(registry) name WHERE CASE private.recipient_report_cell_key_v1(name)
  WHEN 'borda' THEN 'bordo' WHEN 'furadeira' THEN 'furacao' WHEN 'usinagem' THEN 'usinagem cnc' ELSE private.recipient_report_cell_key_v1(name) END=normalized);
 RETURN cardinality(matches)=1 AND matches[1]=ANY(allowed);
END $$;

CREATE FUNCTION public.report_recipient_source_rows_v1(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_cells text[],p_source text,p_query jsonb DEFAULT '{}'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE allowed text[]; registry text[]; rows jsonb; row_count bigint; date_from date; date_to date;
 row_offset integer:=coalesce((p_query->>'offset')::integer,0); row_limit integer:=coalesce((p_query->>'limit')::integer,1000); lot_ids uuid[];
BEGIN
 PERFORM private.telegram_service_guard();
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 allowed:=public.report_message_recipient_cells_v1(p_actor,p_sector,p_profile,p_contact);
 IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 100 OR NOT p_cells<@allowed THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 allowed:=p_cells;
 IF p_source NOT IN('production_entries','production_daily_goals','workday_calendar','cells','production_lots','collection_stage_facts')
  OR p_source IS NULL OR jsonb_typeof(p_query) IS DISTINCT FROM 'object' OR row_offset NOT BETWEEN 0 AND 500000 OR row_limit NOT BETWEEN 1 AND 1000
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_query) key WHERE key NOT IN('from','to','offset','limit','lotIds')) THEN RAISE EXCEPTION 'REPORT_SOURCE_QUERY_INVALID'; END IF;
 SELECT ARRAY(SELECT name FROM public.ws_data_cells ORDER BY id) INTO registry;
 IF p_source IN('production_entries','production_daily_goals','workday_calendar') THEN
  date_to:=(p_query->>'to')::date;
  IF date_to IS NULL THEN RAISE EXCEPTION 'REPORT_DATE_INVALID'; END IF;
  IF p_source<>'production_daily_goals' THEN
   date_from:=(p_query->>'from')::date;
   IF date_from IS NULL OR date_from>date_to OR date_to-date_from>2 THEN RAISE EXCEPTION 'REPORT_DATE_INVALID'; END IF;
  END IF;
 END IF;
 IF p_source='production_entries' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO rows FROM (
   SELECT id,date,shift,cell,hour,produced,target,scrap,downtime,created_at,client_event_id,metric_unit,metric_name,
    process_step,operation_name,route_name,approval_status,entry_mode,source,pieces_quantity,edge_meters,sheet_count,covers_quantity
   FROM public.ws_data_production_entries e WHERE e.date BETWEEN date_from AND date_to
    AND private.recipient_report_cell_allowed_v1(e.cell,allowed,registry)
   ORDER BY created_at,id OFFSET row_offset LIMIT row_limit) r;
 ELSIF p_source='production_daily_goals' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO rows FROM (
   SELECT id,date,shift,cell_name,metric_unit,target,capacity,updated_at FROM public.ws_data_production_daily_goals g
   WHERE g.date<=date_to AND private.recipient_report_cell_allowed_v1(g.cell_name,allowed,registry)
   ORDER BY date,updated_at,id OFFSET row_offset LIMIT row_limit) r;
 ELSIF p_source='workday_calendar' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO rows FROM (
   SELECT id,date,cell,shift,is_workday,updated_at FROM public.ws_data_workday_calendar c
   WHERE c.date BETWEEN date_from AND date_to AND (nullif(btrim(c.cell),'') IS NULL OR private.recipient_report_cell_allowed_v1(c.cell,allowed,registry))
   ORDER BY date,id OFFSET row_offset LIMIT row_limit) r;
 ELSIF p_source='cells' THEN
  -- Keep the sector registry complete: the renderer uses it to decide whether
  -- this is a full-sector report before including sector-wide manual fields.
  SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') INTO rows FROM (
   SELECT id,name,active FROM public.ws_data_cells ORDER BY id OFFSET row_offset LIMIT row_limit) r;
 ELSIF p_source='production_lots' THEN
  WITH permitted AS MATERIALIZED (
   SELECT id,lot_code,current_cell,current_stage,status,planned_quantity,updated_at FROM public.ws_data_production_lots l
   WHERE l.current_cell=ANY(allowed) AND l.status NOT IN('cancelled','canceled','shipped','completed')
  ), page AS (SELECT * FROM permitted ORDER BY lot_code,id OFFSET row_offset LIMIT row_limit)
  SELECT coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM page p),'[]'),(SELECT count(*) FROM permitted) INTO rows,row_count;
 ELSE
  IF jsonb_typeof(p_query->'lotIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p_query->'lotIds') NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'REPORT_SOURCE_QUERY_INVALID'; END IF;
  lot_ids:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_query->'lotIds'));
  IF EXISTS(SELECT 1 FROM unnest(lot_ids) requested(id) WHERE NOT EXISTS(SELECT 1 FROM public.ws_data_production_lots l WHERE l.id=requested.id AND l.current_cell=ANY(allowed) AND l.status NOT IN('cancelled','canceled','shipped','completed'))) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
  WITH permitted AS MATERIALIZED (
   SELECT f.reading_id,f.lot_id,f.cell_name,f.step_code_canonico,f.quantity,r.unit_of_measure,f.read_at,f.status
   FROM public.ws_data_collection_stage_facts f JOIN public.ws_data_production_stage_readings r ON r.id=f.reading_id AND r.lot_id=f.lot_id
   WHERE f.lot_id=ANY(lot_ids) AND f.cell_name=ANY(allowed) AND r.cell_name=f.cell_name AND f.status='approved' AND r.status='approved'
  ), page AS (SELECT * FROM permitted ORDER BY reading_id OFFSET row_offset LIMIT row_limit)
  SELECT coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM page p),'[]'),(SELECT count(*) FROM permitted) INTO rows,row_count;
 END IF;
 RETURN jsonb_build_object('rows',rows,'count',row_count);
END $$;
REVOKE ALL ON FUNCTION private.recipient_report_cell_key_v1(text),private.recipient_report_cell_allowed_v1(text,text[],text[]),public.report_recipient_source_rows_v1(uuid,uuid,uuid,uuid,text[],text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_source_rows_v1(uuid,uuid,uuid,uuid,text[],text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
