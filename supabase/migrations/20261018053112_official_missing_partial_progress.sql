BEGIN;

DO $dependencies$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('public.sync_pcp_batch_progress_from_piece()'))) IS DISTINCT FROM 'b52b845037d5ddeaa98548f32ba0eb92'
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.sync_pcp_batch_progress_from_piece()')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'OFFICIAL_MISSING_DEPENDENCY_CHANGED: sync_pcp_batch_progress_from_piece()'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.enforce_piece_route_state()'))) IS DISTINCT FROM '9dce01638590c228f847d84fabf18782'
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.enforce_piece_route_state()')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'OFFICIAL_MISSING_DEPENDENCY_CHANGED: enforce_piece_route_state()'; END IF;
END $dependencies$;

DO $guard$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('public.refresh_pcp_batch_progress(uuid)'))) IS DISTINCT FROM 'c2feb59dcfc60107dff591bf46210e58'
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.refresh_pcp_batch_progress(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'OFFICIAL_MISSING_BASELINE_CHANGED: refresh_pcp_batch_progress(uuid)'; END IF;
END $guard$;
DO $guard$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('public.calcular_integridade_do_lote_impl(uuid)'))) IS DISTINCT FROM '98724dcfff6e38f820f02c0c4cdc6830'
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.calcular_integridade_do_lote_impl(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'OFFICIAL_MISSING_BASELINE_CHANGED: calcular_integridade_do_lote_impl(uuid)'; END IF;
END $guard$;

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

;

CREATE OR REPLACE FUNCTION public.calcular_integridade_do_lote_impl(p_lot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lot record;
  v_total_pieces bigint;
  v_approved_pieces bigint;
  v_pending_pieces bigint := 0;
  v_blocked_pieces bigint;
  v_rejected_pieces bigint;
  v_rework_pieces bigint;
  v_replacement_pieces bigint;
  v_packed_pieces bigint;
  
  v_integrity_percent numeric(5,2) := 0.00;
  v_has_open_replacements boolean := false;
  v_has_open_reworks boolean := false;
  
  v_bottleneck text := 'Nenhum';
  v_most_pending_stage text := 'Nenhuma';
  v_can_close boolean := false;
BEGIN
  SELECT * INTO v_lot FROM sector_workspace.production_lots WHERE id = p_lot_id;
  IF v_lot.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Lote não encontrado.');
  END IF;

  -- Contagens de peças canônicas
  SELECT COUNT(*),
         COUNT(*) FILTER (
           WHERE NOT EXISTS (
             SELECT 1
             FROM unnest(COALESCE(piece.route_steps, '{}'::text[])) route_step
             WHERE NOT (
               route_step = ANY(COALESCE(piece.completed_steps, '{}'::text[]))
             )
               AND COALESCE((
                 SELECT policy.traceable_collection_required
                 FROM public.production_stage_policies policy
                 WHERE policy.stage_code = route_step
               ), true)
           )
         )
  INTO v_total_pieces, v_approved_pieces
  FROM sector_workspace.production_pieces piece
  WHERE piece.lot_id = p_lot_id
    AND piece.status <> 'cancelled'
    AND piece.status <> 'replaced';

  SELECT COUNT(*) FILTER (WHERE is_blocked = true),
         COUNT(*) FILTER (WHERE status = 'rejected'),
         COUNT(*) FILTER (WHERE status = 'rework_pending' OR status = 'rework_in_progress' OR rework_status = 'in_progress'),
         COUNT(*) FILTER (WHERE status = 'replacement_in_production' OR status = 'replacement_requested' OR replacement_status = 'in_production'),
         COUNT(*) FILTER (WHERE status = 'packed' OR packaging_status = 'packed')
  INTO v_blocked_pieces, v_rejected_pieces, v_rework_pieces, v_replacement_pieces, v_packed_pieces
  FROM sector_workspace.production_pieces WHERE lot_id = p_lot_id AND status <> 'cancelled' AND status <> 'replaced';

  -- Contar peças que possuem etapas pendentes na rota
  DECLARE
    v_piece record;
    v_step text;
    v_is_pending boolean;
  BEGIN
    FOR v_piece IN SELECT * FROM sector_workspace.production_pieces WHERE lot_id = p_lot_id AND status <> 'cancelled' AND status <> 'replaced' LOOP
      v_is_pending := false;
      IF v_piece.route_steps IS NOT NULL THEN
        FOREACH v_step IN ARRAY v_piece.route_steps LOOP
          IF NOT (v_step = ANY(COALESCE(v_piece.completed_steps, '{}'::text[])))
             AND COALESCE((
               SELECT policy.traceable_collection_required
               FROM public.production_stage_policies policy
               WHERE policy.stage_code = v_step
             ), true)
          THEN
            v_is_pending := true;
          END IF;
        END LOOP;
      END IF;
      IF v_is_pending THEN
        v_pending_pieces := v_pending_pieces + 1;
      END IF;
    END LOOP;
  END;

  -- Calcular percentual
  IF v_total_pieces > 0 THEN
    v_integrity_percent := ROUND((v_approved_pieces::numeric / v_total_pieces::numeric) * 100, 2);
  ELSE
    v_integrity_percent := 100.00;
  END IF;

  -- Checar ordens em aberto
  IF EXISTS (SELECT 1 FROM sector_workspace.replacement_orders WHERE lot_id = p_lot_id AND status IN ('requested','under_review','approved','released','in_production','Reposição solicitada','Reposição em produção')) THEN
    v_has_open_replacements := true;
  END IF;
  IF EXISTS (SELECT 1 FROM sector_workspace.rework_orders o JOIN sector_workspace.production_pieces p ON p.id = o.original_piece_id WHERE p.lot_id = p_lot_id AND o.status IN ('pending', 'in_progress')) THEN
    v_has_open_reworks := true;
  END IF;

  -- O lote só pode ser fechado se todas as peças estão aprovadas, nenhuma pendência de rota, e nenhuma ordem em aberto
  IF v_approved_pieces = v_total_pieces AND v_pending_pieces = 0 AND NOT v_has_open_replacements AND NOT v_has_open_reworks AND v_blocked_pieces = 0 AND v_rejected_pieces = 0 THEN
    v_can_close := true;
  END IF;

  -- Determinar o gargalo (etapa obrigatória com mais peças acumuladas/não-concluídas)
  DECLARE
    v_stage_count record;
  BEGIN
    -- Compare each piece's required and completed stages. A stage completed
    -- by another piece cannot erase this piece's pending work.
    SELECT route.step_name,COUNT(DISTINCT piece.id) AS c INTO v_stage_count
    FROM sector_workspace.production_pieces piece
    CROSS JOIN LATERAL unnest(coalesce(piece.route_steps,'{}'::text[])) route(step_name)
    LEFT JOIN public.production_stage_policies policy ON policy.stage_code=route.step_name
    WHERE piece.lot_id=p_lot_id AND piece.status<>'cancelled' AND piece.status<>'replaced'
      AND NOT (route.step_name=ANY(coalesce(piece.completed_steps,'{}'::text[])))
      AND coalesce(policy.traceable_collection_required,true)
    GROUP BY route.step_name
    ORDER BY c DESC,route.step_name LIMIT 1;
    
    IF v_stage_count.step_name IS NOT NULL THEN
      SELECT name INTO v_most_pending_stage FROM public.routing_steps WHERE code = v_stage_count.step_name;
      v_most_pending_stage := COALESCE(v_most_pending_stage, v_stage_count.step_name);
      v_bottleneck := v_most_pending_stage || ' (' || v_stage_count.c || ' peças)';
    END IF;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'lot_id', p_lot_id,
    'lot_code', v_lot.lot_code,
    'total_pieces', v_total_pieces,
    'approved_pieces', v_approved_pieces,
    'pending_pieces', v_pending_pieces,
    'blocked_pieces', v_blocked_pieces,
    'rejected_pieces', v_rejected_pieces,
    'rework_pieces', v_rework_pieces,
    'replacement_pieces', v_replacement_pieces,
    'packed_pieces', v_packed_pieces,
    'integrity_percent', v_integrity_percent,
    'has_open_replacements', v_has_open_replacements,
    'has_open_reworks', v_has_open_reworks,
    'bottleneck', v_bottleneck,
    'most_pending_stage', v_most_pending_stage,
    'can_close', v_can_close
  );
END;
$function$

;

COMMIT;

