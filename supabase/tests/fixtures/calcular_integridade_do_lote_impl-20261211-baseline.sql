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
