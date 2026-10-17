CREATE OR REPLACE FUNCTION public.validar_fluxo_da_peca(p_piece_id uuid, p_target_stage text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_piece record;
  v_lot record;
  v_order record;
  v_step_idx integer := 0;
  v_step text;
  v_pending_stages text[] := '{}'::text[];
BEGIN
  -- 1. Buscar peça
  SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = p_piece_id;
  IF v_piece.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Peça inexistente no sistema.'
    );
  END IF;

  -- 2. Buscar lote
  SELECT * INTO v_lot FROM sector_workspace.production_lots WHERE id = v_piece.lot_id;
  IF v_lot.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Peça não vinculada a nenhum lote de produção ativo.'
    );
  END IF;

  IF v_lot.status = 'cancelled' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O lote desta peça foi cancelado.'
    );
  END IF;

  IF v_lot.status = 'closed' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O lote desta peça já foi finalizado/fechado.'
    );
  END IF;

  IF v_lot.status = 'blocked_for_shipping' OR v_lot.status = 'blocked' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O lote desta peça encontra-se bloqueado para processamento.'
    );
  END IF;

  -- 3. Buscar pedido
  SELECT * INTO v_order FROM sector_workspace.production_orders WHERE id = v_piece.production_order_id;
  IF v_order.id IS NOT NULL AND (v_order.status = 'closed' OR v_order.status = 'shipped') THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O pedido correspondente a esta peça já foi expedido.'
    );
  END IF;

  -- 4. Verificar condições da peça
  IF v_piece.status = 'cancelled' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Esta peça foi cancelada no sistema.'
    );
  END IF;

  IF v_piece.status = 'replaced' OR v_piece.replacement_status = 'replaced' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Esta peça foi reprovada e já substituída por reposição.'
    );
  END IF;

  -- REMOVIDO bloqueio de v_piece.status = 'rejected' para permitir a recoleta da peça.

  IF v_piece.status = 'rework_pending' OR v_piece.status = 'rework_in_progress' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'warning',
      'alert_level', 'yellow',
      'message', 'ATENÇÃO — Peça aguarda ou está em retrabalho. Conclua o retrabalho antes de avançar.'
    );
  END IF;

  -- 5. Verificar se já passou por esta estação
  IF p_target_stage = ANY(v_piece.completed_steps) THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'duplicated',
      'alert_level', 'yellow',
      'message', 'ATENÇÃO — Peça já foi processada e aprovada nesta estação.'
    );
  END IF;

  -- 6. Validar sequenciamento e etapas obrigatórias
  IF v_piece.route_steps IS NULL OR array_length(v_piece.route_steps, 1) IS NULL THEN
    -- Fallback para rota do lote
    SELECT array_agg(step_code ORDER BY step_order) INTO v_piece.route_steps
    FROM sector_workspace.production_routes
    WHERE lot_id = v_piece.lot_id AND required = true;
  END IF;

  -- Se ainda não tem rota definida
  IF v_piece.route_steps IS NULL OR array_length(v_piece.route_steps, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'approved',
      'alert_level', 'blue',
      'message', 'INFORMAÇÃO DO FLUXO: Rota não definida. Entrada liberada.'
    );
  END IF;

  -- Localiza índice da etapa destino
  FOR i IN 1..array_length(v_piece.route_steps, 1) LOOP
    IF LOWER(v_piece.route_steps[i]) = LOWER(p_target_stage) THEN
      v_step_idx := i;
      EXIT;
    END IF;
  END LOOP;

  -- Se a etapa não pertence à rota da peça
  IF v_step_idx = 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: A estação de ' || p_target_stage || ' não pertence ao roteiro de fabricação desta peça.'
    );
  END IF;

  -- Verificar se há etapas pendentes anteriores obrigatórias
  FOR i IN 1..(v_step_idx - 1) LOOP
    v_step := v_piece.route_steps[i];
    IF NOT (v_step = ANY(COALESCE(v_piece.completed_steps, '{}'::text[])))
       AND COALESCE((
         SELECT policy.traceable_collection_required
         FROM public.production_stage_policies policy
         WHERE policy.stage_code = v_step
       ), true)
    THEN
      v_pending_stages := array_append(v_pending_stages, v_step);
    END IF;
  END LOOP;

  IF array_length(v_pending_stages, 1) > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'wrong_step',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: A peça pulou etapas obrigatórias anteriores: ' || array_to_string(v_pending_stages, ', ')
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'approved',
    'alert_level', 'green',
    'message', 'Fluxo produtivo sequencial validado com sucesso.'
  );
END;
$function$
