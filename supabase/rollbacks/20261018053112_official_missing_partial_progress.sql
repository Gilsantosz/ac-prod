BEGIN;
-- Restore only function definitions. Every CSV, decision, event, projection,
-- external evidence and replacement request remains retained.
DO $guard$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('public.refresh_pcp_batch_progress(uuid)'))) NOT IN ('c2feb59dcfc60107dff591bf46210e58','9fdf366f8340adaa7dfd9bb13e6614f2')
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.refresh_pcp_batch_progress(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'OFFICIAL_MISSING_ROLLBACK_DRIFT: refresh_pcp_batch_progress(uuid)'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.calcular_integridade_do_lote_impl(uuid)'))) NOT IN ('98724dcfff6e38f820f02c0c4cdc6830','92eff17f3f480aeed13d2aa8306221d1')
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.calcular_integridade_do_lote_impl(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'OFFICIAL_MISSING_ROLLBACK_DRIFT: calcular_integridade_do_lote_impl(uuid)'; END IF;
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

  WITH lot_roots AS (
    SELECT root.lot_id, count(*)::bigint AS root_count
    FROM public.production_piece_accounting_for_scope(p_batch_id, NULL::uuid) accounting
    JOIN sector_workspace.production_pieces root
      ON root.id = accounting.root_piece_id
    WHERE root.pcp_import_batch_id = p_batch_id
      AND lower(coalesce(root.status, '')) NOT IN ('cancelled','canceled')
    GROUP BY root.lot_id
  ),
  lot_completion AS (
    SELECT
      lot_root.lot_id,
      lot_root.root_count,
      NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          coalesce(v_progress -> 'lot_stages' -> lot_root.lot_id::text, '[]'::jsonb)
        ) stage(value)
        WHERE coalesce((stage.value ->> 'required_pieces')::integer, 0) > 0
          AND (
            coalesce((stage.value ->> 'remaining_pieces')::integer, 0) > 0
            OR coalesce((stage.value ->> 'replacement_pending_pieces')::integer, 0) > 0
          )
      ) AS is_complete
    FROM lot_roots lot_root
  )
  SELECT coalesce(sum(root_count), 0)::bigint,
    coalesce(sum(root_count) FILTER (WHERE is_complete), 0)::bigint
  INTO v_total_parts, v_completed_parts
  FROM lot_completion;

  IF v_batch_completed THEN
    v_completed_parts := v_total_parts;
  END IF;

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
  IF EXISTS (SELECT 1 FROM sector_workspace.replacement_orders WHERE lot_id = p_lot_id AND status IN ('Reposição solicitada', 'Reposição em produção')) THEN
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
    SELECT step_name, COUNT(*) as c INTO v_stage_count
    FROM (
      SELECT unnest(route_steps) as step_name
      FROM sector_workspace.production_pieces
      WHERE lot_id = p_lot_id AND status <> 'cancelled' AND status <> 'replaced'
    ) r
    WHERE step_name NOT IN (
      SELECT unnest(COALESCE(completed_steps, '{}'::text[]))
      FROM sector_workspace.production_pieces
      WHERE lot_id = p_lot_id AND status <> 'cancelled' AND status <> 'replaced'
    )
      AND COALESCE((
        SELECT policy.traceable_collection_required
        FROM public.production_stage_policies policy
        WHERE policy.stage_code = step_name
      ), true)
    GROUP BY step_name
    ORDER BY c DESC LIMIT 1;
    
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

