BEGIN;
-- Read-only logical-piece completion, with the same root/replacement/route
-- rules as refresh_pcp_batch_progress. Never call that mutating refresher.
CREATE FUNCTION public.report_recipient_lot_progress_v1(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_cells text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE allowed text[]; registry text[]; batch_ids uuid[]; batch record; v_progress jsonb;
 result_lots jsonb:='[]'; result_orders jsonb:='[]'; order_rows jsonb; planned bigint; completed bigint;
 pending_batches integer; root_count bigint; order_count bigint; source_updated timestamptz; newest timestamptz; sector_name text;
BEGIN
 PERFORM private.telegram_service_guard();
 -- A collector-only session flag selects an optimized cache in the existing
 -- getter. Report reads must use its canonical branch. Refuse that exceptional
 -- session without trying to change a protected parameter or its privileges.
 IF current_setting('acprod.collection_v3_projection_cache',true)='on' THEN RAISE EXCEPTION 'REPORT_QUERY_INCOMPLETE'; END IF;
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 allowed:=public.report_message_recipient_cells_v1(p_actor,p_sector,p_profile,p_contact);
 registry:=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active ORDER BY c.name);
 IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 100 OR array_position(p_cells,NULL) IS NOT NULL OR NOT p_cells<@allowed THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 -- Final completion spans the whole route, including special operations with
 -- no cell mapping. A partial cell grant cannot authorize a sector-wide result.
 IF cardinality(registry)=0 OR NOT registry<@allowed OR NOT registry<@p_cells THEN RAISE EXCEPTION 'REPORT_LOT_FULL_SCOPE_REQUIRED'; END IF;
 SELECT s.name INTO sector_name FROM public.sectors s WHERE s.id=p_sector AND s.active;
 SELECT ARRAY(SELECT b.id FROM sector_workspace.promob_import_batches b
  WHERE NOT coalesce(b.production_archived,false) AND b.status IN('processed','completed','imported')
   AND EXISTS(SELECT 1 FROM sector_workspace.production_lots l WHERE l.pcp_import_batch_id=b.id AND lower(coalesce(l.status,'')) NOT IN('cancelled','canceled'))
  ORDER BY b.general_lot_code,b.id) INTO batch_ids;
 SELECT count(*) INTO pending_batches FROM sector_workspace.promob_import_batches b
  WHERE NOT coalesce(b.production_archived,false) AND lower(coalesce(b.status,'')) NOT IN('cancelled','canceled','error','failed')
   AND NOT b.id=ANY(batch_ids);
 IF cardinality(batch_ids)>50 THEN RAISE EXCEPTION 'REPORT_LOT_REPORT_TOO_LARGE'; END IF;
 SELECT count(*),max(p.updated_at) INTO root_count,source_updated FROM sector_workspace.production_pieces p
  WHERE p.pcp_import_batch_id=ANY(batch_ids) AND NOT coalesce(p.is_replacement,false) AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled');
 IF root_count>100000 THEN RAISE EXCEPTION 'REPORT_LOT_REPORT_TOO_LARGE'; END IF;
 SELECT count(DISTINCT (l.pcp_import_batch_id,l.order_number)) INTO order_count FROM sector_workspace.production_lots l
  WHERE l.pcp_import_batch_id=ANY(batch_ids) AND lower(coalesce(l.status,'')) NOT IN('cancelled','canceled');
 IF order_count>1000 THEN RAISE EXCEPTION 'REPORT_LOT_REPORT_TOO_LARGE'; END IF;
 -- A corrupt/missing parent must fail the entire snapshot, not silently lower
 -- a denominator or attach a same-number order from another import/sector.
 IF EXISTS(SELECT 1 FROM sector_workspace.production_pieces p WHERE p.pcp_import_batch_id=ANY(batch_ids)
  AND NOT coalesce(p.is_replacement,false) AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled')
  AND NOT EXISTS(SELECT 1 FROM sector_workspace.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=p.pcp_import_batch_id
   AND nullif(btrim(l.order_number),'') IS NOT NULL AND lower(coalesce(l.status,'')) NOT IN('cancelled','canceled'))) THEN RAISE EXCEPTION 'REPORT_LOT_SOURCE_INCOMPLETE'; END IF;
 FOR batch IN SELECT b.id,b.general_lot_code FROM sector_workspace.promob_import_batches b WHERE b.id=ANY(batch_ids) ORDER BY b.general_lot_code,b.id LOOP
  IF nullif(btrim(batch.general_lot_code),'') IS NULL THEN RAISE EXCEPTION 'REPORT_LOT_SOURCE_INCOMPLETE'; END IF;
  v_progress:=public.get_lot_route_stage_progress(batch.id);
  IF jsonb_typeof(v_progress->'lot_stages') IS DISTINCT FROM 'object' OR EXISTS(
   SELECT 1 FROM sector_workspace.production_pieces p WHERE p.pcp_import_batch_id=batch.id
    AND NOT coalesce(p.is_replacement,false) AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled')
    AND jsonb_typeof(v_progress->'lot_stages'->p.lot_id::text) IS DISTINCT FROM 'array') THEN RAISE EXCEPTION 'REPORT_LOT_SOURCE_INCOMPLETE'; END IF;
  -- Copy the canonical final-root projection, including audited administrative
  -- closure and approved whole-order manual credit. Unknown route steps remain
  -- required; canonicalize_production_route alone would discard them.
  WITH accounted_roots AS MATERIALIZED (
    SELECT root.id,root.lot_id,accounting.replacement_pending,
      CASE WHEN cardinality(coalesce(root.route_steps,'{}'::text[]))>0 THEN root.route_steps
      ELSE array_remove(ARRAY[
        CASE WHEN root.requires_cut THEN 'cut' END,
        CASE WHEN root.requires_edge THEN 'edge' END,
        CASE WHEN root.requires_cnc THEN 'cnc' END,
        CASE WHEN root.requires_joinery OR root.manual_joinery THEN 'joinery' END,
        CASE WHEN root.requires_separation THEN 'separation' END,
        CASE WHEN root.requires_packaging THEN 'packaging' END
      ]::text[],NULL) END AS raw_required_steps,
      coalesce(effective.completed_steps,'{}'::text[]) AS raw_completed_steps
    FROM public.production_piece_accounting_for_scope(batch.id,NULL::uuid) accounting
    JOIN sector_workspace.production_pieces root ON root.id=accounting.root_piece_id
    LEFT JOIN LATERAL (
      SELECT candidate.completed_steps FROM sector_workspace.production_pieces candidate
      WHERE candidate.id=accounting.effective_piece_id
      OFFSET 0
    ) effective ON true
    WHERE root.pcp_import_batch_id=batch.id
      AND lower(coalesce(root.status,'')) NOT IN ('cancelled','canceled')
  ), lot_roots AS (
    SELECT root.lot_id,count(*)::bigint AS root_count FROM accounted_roots root
    GROUP BY root.lot_id
  ), lot_completion AS (
    SELECT lot_root.lot_id,
      NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(v_progress->'lot_stages'->lot_root.lot_id::text,'[]'::jsonb)) stage(value)
        WHERE coalesce((stage.value->>'required_pieces')::integer,0)>0
          AND (coalesce((stage.value->>'remaining_pieces')::integer,0)>0
            OR coalesce((stage.value->>'replacement_pending_pieces')::integer,0)>0)
      ) AS is_complete
    FROM lot_roots lot_root
  ), raw_states AS MATERIALIZED (
    SELECT DISTINCT raw_required_steps,raw_completed_steps FROM accounted_roots
  ), normalized_states AS MATERIALIZED (
    -- Normalize only distinct states, preserving special/unknown routed stages.
    -- canonicalize_production_route intentionally omits those special stages.
    SELECT raw_required_steps,raw_completed_steps,
      ARRAY(SELECT DISTINCT public.normalize_route_step_code(step)
        FROM unnest(raw_required_steps) step WHERE nullif(btrim(step),'') IS NOT NULL) AS required_steps,
      ARRAY(SELECT DISTINCT public.normalize_route_step_code(step)
        FROM unnest(raw_completed_steps) step WHERE nullif(btrim(step),'') IS NOT NULL) AS completed_steps
    FROM raw_states
  ), state_metrics AS MATERIALIZED (
    SELECT state.raw_required_steps,state.raw_completed_steps,
      count(*) FILTER(WHERE route.stage_code IS NOT NULL AND coalesce(policy.traceable_collection_required,true))>0 AS has_required_steps,
      count(*) FILTER(WHERE route.stage_code IS NOT NULL AND coalesce(policy.traceable_collection_required,true)
        AND NOT(route.stage_code=ANY(state.completed_steps)))=0 AS is_complete,
      coalesce(bool_or(route.stage_code IS NOT NULL AND coalesce(policy.traceable_collection_required,true)
        AND NOT(route.stage_code=ANY(state.completed_steps))
        AND route.stage_code NOT IN ('cut','edge','drill','cnc','joinery','separation','packaging')),false) AS unprojected_pending
    FROM normalized_states state LEFT JOIN LATERAL unnest(state.required_steps) route(stage_code) ON true
    LEFT JOIN public.production_stage_policies policy ON policy.stage_code=route.stage_code
    GROUP BY state.raw_required_steps,state.raw_completed_steps
  ), root_completion AS (
    SELECT root.id,root.lot_id,root.replacement_pending,metric.has_required_steps,metric.is_complete,metric.unprojected_pending
    FROM accounted_roots root JOIN state_metrics metric
      ON metric.raw_required_steps IS NOT DISTINCT FROM root.raw_required_steps
      AND metric.raw_completed_steps IS NOT DISTINCT FROM root.raw_completed_steps
  ),
  order_rollup AS (
   SELECT l.order_number,a.load_code,count(*)::bigint planned,
    count(*) FILTER(WHERE NOT root.replacement_pending AND ((root.has_required_steps
     AND (root.is_complete OR (coalesce(lot.is_complete,false) AND NOT root.unprojected_pending)))
     OR private.has_admin_batch_completion_root_v1(root.id)))::bigint completed
   FROM root_completion root LEFT JOIN lot_completion lot ON lot.lot_id=root.lot_id
   JOIN sector_workspace.production_lots l ON l.id=root.lot_id AND l.pcp_import_batch_id=batch.id
   LEFT JOIN public.pcp_order_load_assignments a ON a.batch_id=batch.id AND a.order_number=l.order_number
   GROUP BY l.order_number,a.load_code
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('batch_id',batch.id,'order_number',r.order_number,'load_code',r.load_code,'planned',r.planned,'completed',r.completed) ORDER BY r.order_number),'[]'),
   coalesce(sum(r.planned),0),coalesce(sum(r.completed),0)
  INTO order_rows,planned,completed FROM order_rollup r;
  result_orders:=result_orders||order_rows;
  result_lots:=result_lots||jsonb_build_array(jsonb_build_object('batch_id',batch.id,'general_lot_code',batch.general_lot_code,'planned',planned,'completed',completed));
 END LOOP;
 IF (SELECT coalesce(sum((x->>'planned')::bigint),0) FROM jsonb_array_elements(result_lots) x)<>root_count THEN RAISE EXCEPTION 'REPORT_LOT_SOURCE_INCOMPLETE'; END IF;
 -- A source timestamp, not wall-clock rendering time: repeat validation of an
 -- unchanged snapshot must yield identical text. All queries share this read
 -- transaction; no page-limited grand total or partial grouping is returned.
 SELECT max(value) INTO newest FROM (
  SELECT max(p.updated_at) value FROM sector_workspace.production_pieces p WHERE p.pcp_import_batch_id=ANY(batch_ids)
  UNION ALL SELECT max(a.updated_at) FROM public.pcp_order_load_assignments a WHERE a.batch_id=ANY(batch_ids)
  UNION ALL SELECT max(r.created_at) FROM sector_workspace.manual_production_records r WHERE r.pcp_import_batch_id=ANY(batch_ids)
  UNION ALL SELECT max(r.updated_at) FROM sector_workspace.replacement_orders r WHERE EXISTS(SELECT 1 FROM sector_workspace.production_pieces p WHERE p.id=r.original_piece_id AND p.pcp_import_batch_id=ANY(batch_ids))
  UNION ALL SELECT max(b.collection_snapshot_updated_at) FROM sector_workspace.promob_import_batches b WHERE b.id=ANY(batch_ids)
 ) timestamps;
 source_updated:=greatest(source_updated,newest);
 RETURN jsonb_build_object('schema_version','cometa_progress_v1','sector_id',p_sector,'sector_name',sector_name,
  'source_updated_at',source_updated,'scope_cells',registry,'lots',result_lots,'orders',result_orders,
  'excluded_pending_batches',pending_batches,
  'totals',jsonb_build_object(
   'planned',(SELECT coalesce(sum((x->>'planned')::bigint),0) FROM jsonb_array_elements(result_lots) x),
   'completed',(SELECT coalesce(sum((x->>'completed')::bigint),0) FROM jsonb_array_elements(result_lots) x),
   'lot_count',jsonb_array_length(result_lots),'order_count',jsonb_array_length(result_orders),
   'load_count',(SELECT count(DISTINCT x->>'load_code') FROM jsonb_array_elements(result_orders) x WHERE nullif(btrim(x->>'load_code'),'') IS NOT NULL)));
END;
$function$;
REVOKE ALL ON FUNCTION public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
