-- Restore only the exact operational patch; abort if newer work changed either function.
-- All external evidence and business/audit rows are retained.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure))
      <> '0f297daf77adce9c8c6668a7242a6acf'
     OR md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure))
      <> '7bc76dd7989a02033f302d2c9b5d8099' THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_OPERATIONAL_ROLLBACK_SOURCE_DRIFT';
  END IF;
END;
$guard$;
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
$function$;

CREATE OR REPLACE FUNCTION public.get_collection_route_stage_metrics(p_pcp_import_batch_id uuid, p_lot_id uuid, p_step_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_batch_id uuid := p_pcp_import_batch_id;
  v_step_code text := coalesce(
    public.normalize_route_step_code(p_step_code),
    lower(btrim(p_step_code))
  );
  v_progress jsonb;
  v_stage jsonb;
  v_expected bigint := 0;
  v_approved bigint := 0;
  v_pending bigint := 0;
  v_rejected bigint := 0;
  v_rework bigint := 0;
  v_replacement bigint := 0;
BEGIN
  IF v_batch_id IS NULL AND p_lot_id IS NOT NULL THEN
    SELECT lot.pcp_import_batch_id
    INTO v_batch_id
    FROM sector_workspace.production_lots lot
    WHERE lot.id = p_lot_id;
  END IF;

  IF v_batch_id IS NOT NULL THEN
    v_progress := public.get_lot_route_stage_progress(v_batch_id);

    IF p_lot_id IS NULL THEN
      SELECT stage.value
      INTO v_stage
      FROM jsonb_array_elements(coalesce(v_progress -> 'batch_stages', '[]'::jsonb)) stage(value)
      WHERE public.normalize_route_step_code(stage.value ->> 'stage_code') = v_step_code
      LIMIT 1;
    ELSE
      SELECT stage.value
      INTO v_stage
      FROM jsonb_array_elements(
        coalesce(v_progress -> 'lot_stages' -> p_lot_id::text, '[]'::jsonb)
      ) stage(value)
      WHERE public.normalize_route_step_code(stage.value ->> 'stage_code') = v_step_code
      LIMIT 1;
    END IF;
  END IF;

  IF v_stage IS NOT NULL THEN
    v_expected := coalesce((v_stage ->> 'required_pieces')::bigint, 0);
    v_approved := coalesce((v_stage ->> 'effective_completed_pieces')::bigint, 0);
    v_pending := coalesce(
      (v_stage ->> 'remaining_pieces')::bigint,
      greatest(v_expected - v_approved, 0)
    );
  ELSE
    WITH members AS MATERIALIZED (SELECT * FROM public.collection_stage_members_for_scope(v_batch_id,p_lot_id,v_step_code)),
    approved_slots AS (
      SELECT DISTINCT member.logical_piece_id
      FROM members member
      JOIN LATERAL (
        SELECT scoped.step_name
        FROM sector_workspace.production_stage_readings scoped
        WHERE scoped.piece_id = member.id AND scoped.status = 'approved'
        OFFSET 0
      ) reading ON public.normalize_route_step_code(reading.step_name) = v_step_code
    )
    SELECT
      count(DISTINCT member.logical_piece_id)::bigint,
      count(DISTINCT approved.logical_piece_id)::bigint
    INTO v_expected, v_approved
    FROM members member
    LEFT JOIN approved_slots approved
      ON approved.logical_piece_id = member.logical_piece_id;

    v_pending := greatest(v_expected - v_approved, 0);
  END IF;

  WITH members AS MATERIALIZED (SELECT * FROM public.collection_stage_members_for_scope(v_batch_id,p_lot_id,v_step_code)),
  slots AS (
    SELECT
      member.logical_piece_id,
      bool_or(member.status = 'rejected')
        AND NOT bool_or(
          member.replacement_status = 'replaced'
          OR (
            member.is_replacement
            AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped')
          )
        ) AS rejected_open,
      bool_or(
        member.rework_status IN ('pending','in_progress')
        OR member.status IN ('rework','rework_pending','rework_in_progress')
      ) AS rework_open,
      bool_or(
        member.replacement_status IN ('requested','in_production')
        OR member.status IN ('replacement_requested','replacement_in_production')
      )
        AND NOT bool_or(
          member.replacement_status = 'replaced'
          OR (
            member.is_replacement
            AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped')
          )
        ) AS replacement_open
    FROM members member
    GROUP BY member.logical_piece_id
  )
  SELECT
    count(*) FILTER (WHERE slot.rejected_open)::bigint,
    count(*) FILTER (WHERE slot.rework_open)::bigint,
    count(*) FILTER (WHERE slot.replacement_open)::bigint
  INTO v_rejected, v_rework, v_replacement
  FROM slots slot;

  RETURN jsonb_build_object(
    'pcp_import_batch_id', v_batch_id,
    'lot_id', p_lot_id,
    'step_code', v_step_code,
    'expected', coalesce(v_expected, 0),
    'approved', coalesce(v_approved, 0),
    'pending', coalesce(v_pending, 0),
    'rejected', coalesce(v_rejected, 0),
    'rework', coalesce(v_rework, 0),
    'replacement', coalesce(v_replacement, 0),
    'route_stage', v_stage
  );
END;
$function$;
REVOKE ALL ON FUNCTION private.has_external_packaging_evidence_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.get_external_packaging_history_v1(uuid,uuid),private.external_packaging_history_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
