CREATE OR REPLACE FUNCTION public.refresh_pcp_batch_progress(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_progress jsonb;
  v_total_parts bigint := 0;
  v_completed_parts bigint := 0;
  v_total_operations bigint := 0;
  v_completed_operations bigint := 0;
  v_progress_percent numeric := 0;
  v_batch_completed boolean := false;
BEGIN
  IF p_batch_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_progress := public.get_lot_route_stage_progress(p_batch_id);
  v_batch_completed := coalesce((v_progress ->> 'batch_completed')::boolean, false);

  SELECT
    coalesce(sum((stage.value ->> 'required_pieces')::bigint), 0),
    coalesce(sum((stage.value ->> 'effective_completed_pieces')::bigint), 0)
  INTO v_total_operations, v_completed_operations
  FROM jsonb_array_elements(coalesce(v_progress -> 'batch_stages', '[]'::jsonb)) stage(value);

  -- A partially finished order must contribute each completed logical root.
  -- Keep the existing whole-order credit for approved aggregate/manual production.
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
    FROM public.production_piece_accounting_for_scope(p_batch_id,NULL::uuid) accounting
    JOIN sector_workspace.production_pieces root ON root.id=accounting.root_piece_id
    LEFT JOIN sector_workspace.production_pieces effective ON effective.id=accounting.effective_piece_id
    WHERE root.pcp_import_batch_id=p_batch_id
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
  )
  SELECT count(*)::bigint,
    count(*) FILTER(WHERE NOT root.replacement_pending AND root.has_required_steps
      AND (root.is_complete OR (coalesce(lot.is_complete,false) AND NOT root.unprojected_pending)))::bigint
  INTO v_total_parts,v_completed_parts
  FROM root_completion root LEFT JOIN lot_completion lot ON lot.lot_id=root.lot_id;

  -- A coarse stage aggregate cannot force a root with a pending special route
  -- or open replacement to complete. Approved standard manual credit is retained.
  v_batch_completed:=v_batch_completed AND v_completed_parts=v_total_parts;

  v_progress_percent := CASE
    WHEN v_total_operations > 0
      THEN round((100.0 * v_completed_operations / v_total_operations)::numeric, 2)
    WHEN v_total_parts > 0
      THEN round((100.0 * v_completed_parts / v_total_parts)::numeric, 2)
    ELSE 0
  END;

  UPDATE public.promob_import_batches batch
  SET total_parts = v_total_parts,
      completed_parts = least(v_completed_parts, v_total_parts),
      pending_parts = greatest(v_total_parts - v_completed_parts, 0),
      total_operations = v_total_operations,
      completed_operations = least(v_completed_operations, v_total_operations),
      progress_percent = least(greatest(v_progress_percent, 0), 100)
  WHERE batch.id = p_batch_id;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'batch_completed', v_batch_completed,
    'total_parts', v_total_parts,
    'completed_parts', least(v_completed_parts, v_total_parts),
    'pending_parts', greatest(v_total_parts - v_completed_parts, 0),
    'total_operations', v_total_operations,
    'completed_operations', least(v_completed_operations, v_total_operations),
    'progress_percent', least(greatest(v_progress_percent, 0), 100),
    'route_progress', v_progress
  );
END;
$function$
