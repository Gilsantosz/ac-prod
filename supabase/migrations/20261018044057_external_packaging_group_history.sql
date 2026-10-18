begin;
-- Quantity equivalence is an authorized logical allocation, not unit barcode evidence.
-- Depends on external_packaging_optional_barcode; no business or audit rows are changed.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='private'
      AND table_name='external_packaging_decisions' AND column_name='match_context') THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_GROUP_CONTEXT_MISSING';
  END IF;
  IF md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure)) <> '7bc76dd7989a02033f302d2c9b5d8099'
     OR md5(pg_get_functiondef('private.external_packaging_history_v1(uuid,uuid)'::regprocedure)) <> '70660931b149f62fc2789df71835ce87'
     OR md5(pg_get_functiondef('private.has_external_packaging_evidence_v1(uuid,text)'::regprocedure)) <> '5239b98382e505b11ee7d91d616d7799' THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_GROUP_HISTORY_SOURCE_DRIFT';
  END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION private.has_external_packaging_group_evidence_v1(p_piece_id uuid,p_step_code text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
  SELECT private.has_external_packaging_evidence_v1(p_piece_id,p_step_code)
    AND EXISTS (
      SELECT 1 FROM private.external_packaging_evidence evidence
      JOIN private.external_packaging_decisions decision
        ON decision.import_id=evidence.import_id AND decision.piece_id=evidence.piece_id
      WHERE evidence.piece_id=p_piece_id AND evidence.proven IS FALSE
        AND evidence.step_code=coalesce(public.normalize_route_step_code(p_step_code),lower(btrim(p_step_code)))
        AND decision.processed AND decision.action='complete'
        AND decision.match_context @> '{"unit_identity_proven":false}'::jsonb
    );
$function$;
REVOKE ALL ON FUNCTION private.has_external_packaging_group_evidence_v1(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.has_external_packaging_group_evidence_v1(uuid,text) TO authenticated,service_role;
COMMENT ON FUNCTION private.has_external_packaging_group_evidence_v1(uuid,text) IS
  'Boolean-only logical quantity provenance, authorized through the existing active-profile and selected-sector evidence boundary.';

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
      'message', CASE WHEN EXISTS (
          SELECT 1 FROM sector_workspace.production_stage_readings reading
          WHERE reading.piece_id=v_piece.id AND reading.status='approved'
            AND coalesce(public.normalize_route_step_code(reading.step_name),lower(btrim(reading.step_name)))
              =coalesce(public.normalize_route_step_code(p_target_stage),lower(btrim(p_target_stage)))
        ) THEN 'ATENÇÃO — Peça já foi processada e aprovada nesta estação.'
        WHEN private.has_external_packaging_group_evidence_v1(v_piece.id,p_target_stage)
        THEN 'Conciliação por quantidade; identidade unitária não comprovada. Revise a associação antes de registrar nova coleta.'
        WHEN private.has_external_packaging_evidence_v1(v_piece.id,p_target_stage)
        THEN 'ATENÇÃO — Etapa já concluída por conciliação externa; nenhuma produção foi duplicada.'
        ELSE 'ATENÇÃO — Peça já foi processada e aprovada nesta estação.' END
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
;

CREATE OR REPLACE FUNCTION private.external_packaging_history_v1(p_piece_id uuid DEFAULT NULL::uuid, p_lot_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  selected uuid := private.ws_requested_sector();
  target_lot uuid;
  piece public.production_pieces;
  lot public.production_lots;
  result jsonb;
BEGIN
  IF (p_piece_id IS NULL) = (p_lot_id IS NULL) THEN
    RAISE EXCEPTION 'Informe uma peça ou um lote para consultar o histórico externo.' USING ERRCODE='22023';
  END IF;
  IF selected IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id=auth.uid() AND actor.active IS TRUE)
     OR NOT coalesce(private.sector_can_read(selected),false)
     OR NOT coalesce(public.can_view_order_consultation() OR public.has_permission('view_traceability'),false) THEN
    RAISE EXCEPTION 'Sem permissão para consultar o histórico de conciliação neste setor.' USING ERRCODE='42501';
  END IF;
  IF p_piece_id IS NOT NULL THEN
    SELECT * INTO piece FROM sector_workspace.production_pieces WHERE id=p_piece_id;
    IF piece.id IS NULL OR NOT private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(piece)) THEN
      RAISE EXCEPTION 'Peça não disponível neste setor.' USING ERRCODE='42501';
    END IF;
    target_lot := piece.lot_id;
  ELSE
    target_lot := p_lot_id;
  END IF;
  SELECT * INTO lot FROM sector_workspace.production_lots WHERE id=target_lot;
  IF lot.id IS NULL OR NOT private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot))
     OR NOT EXISTS (SELECT 1 FROM public.current_profile_readable_lot_ids() readable(id) WHERE readable.id=target_lot) THEN
    RAISE EXCEPTION 'Lote não disponível para consulta neste setor.' USING ERRCODE='42501';
  END IF;

  SELECT coalesce(jsonb_agg(event ORDER BY processed_at,decision_id),'[]'::jsonb) INTO result
  FROM (
    SELECT d.id decision_id,d.processed_at,
      jsonb_build_object(
        'id','external-packaging-'||d.id::text,
        'piece_id',p.id,'lot_id',p.lot_id,
        'event_type','external_reconciliation',
        'event_label',CASE WHEN coalesce(d.match_context @> '{"unit_identity_proven":false}'::jsonb,false) THEN
          CASE WHEN d.result='already_completed' THEN 'Conferência por quantidade equivalente'
            WHEN d.action='complete' THEN 'Conclusão por quantidade equivalente' ELSE 'Reposição por quantidade equivalente' END
          WHEN d.result='already_completed' THEN 'Conferência por conciliação externa'
          WHEN d.action='complete' THEN 'Conclusão por conciliação externa' ELSE 'Reposição por conciliação externa' END,
        'created_at',d.processed_at,'step_name','Embalagem','step_code','packaging',
        'source','external_reconciliation','quantity',0,
        'notes',CASE WHEN coalesce(d.match_context @> '{"unit_identity_proven":false}'::jsonb,false) THEN
          'Arquivo '||i.file_name||': conciliação por quantidade de peças equivalentes; identidade unitária não comprovada. '
          || CASE WHEN d.result='already_completed'
             THEN 'Conclusão existente preservada; nenhuma nova baixa produtiva gerada.'
             WHEN d.action='complete'
             THEN 'Conclusão alocada logicamente ao grupo; Embalagem e etapas sem conclusão anterior são inferidas. Não representa coleta de operador.'
             WHEN d.result='replacement_existing' THEN 'Quantidade faltante alocada ao grupo; reposição já existente mantida.'
             ELSE 'Quantidade faltante alocada ao grupo; reposição solicitada automaticamente.' END
          WHEN d.result='already_completed'
          THEN 'Arquivo '||i.file_name||': peça já embalada antes desta decisão; conclusão existente preservada e nenhuma nova baixa produtiva gerada.'
          WHEN d.action='complete'
          THEN 'Arquivo '||i.file_name||': embalagem confirmada pela lista completa de faltantes; etapas ainda sem conclusão anterior inferidas pelo roteiro. Não representa coleta de operador.'
          WHEN d.result='replacement_existing'
          THEN 'Arquivo '||i.file_name||': peça indicada como faltante; reposição já existente mantida.'
          ELSE 'Arquivo '||i.file_name||': peça indicada como faltante; reposição solicitada automaticamente.' END,
        'metadata',jsonb_build_object(
          'import_id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,
          'source_row',d.source_row,'source_identifier',d.identifier,'source_machining',d.source_machining,'match_method',d.match_method,'route_prefix',d.route_prefix,
          'source_quantity',d.source_quantity,'source_unit',d.source_unit,
          'match_context',coalesce(d.match_context,'{}'::jsonb),
          'aggregate_packaging_proven',d.match_context->'aggregate_packaging_proven',
          'unit_identity_proven',d.match_context->'unit_identity_proven',
          'group_key',d.match_context->'group_key','group_population',d.match_context->'group_population',
          'group_missing_requested',d.match_context->'group_missing_requested','allocation_order',d.match_context->'allocation_order',
          'proven_stage',CASE WHEN d.action='complete' AND d.result='externally_completed'
            AND NOT coalesce(d.match_context @> '{"unit_identity_proven":false}'::jsonb,false) THEN 'packaging' ELSE NULL END,
          'preserved_stages',coalesce(coalesce(d.apply_before_state,d.before_state)->'completed_steps','[]'::jsonb),
          'inferred_stages',CASE WHEN d.action='complete' AND d.result='externally_completed' THEN coalesce((
            SELECT jsonb_agg(step ORDER BY ord)
            FROM unnest(d.route_prefix) WITH ORDINALITY route(step,ord)
            WHERE coalesce(public.normalize_route_step_code(step),lower(btrim(step))) <> 'shipping'
              AND (coalesce(d.match_context @> '{"unit_identity_proven":false}'::jsonb,false) OR coalesce(public.normalize_route_step_code(step),lower(btrim(step))) <> 'packaging')
              AND NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(CASE
                  WHEN jsonb_typeof(coalesce(d.apply_before_state,d.before_state)->'completed_steps')='array'
                    THEN coalesce(d.apply_before_state,d.before_state)->'completed_steps'
                  ELSE '[]'::jsonb END) completed(step_code)
                WHERE coalesce(public.normalize_route_step_code(completed.step_code),lower(btrim(completed.step_code)))
                  =coalesce(public.normalize_route_step_code(step),lower(btrim(step)))
              )
          ),'[]'::jsonb) ELSE '[]'::jsonb END,
          'action',d.action,'result',d.result,'replacement_order_id',d.replacement_order_id)
      ) event
    FROM private.external_packaging_decisions d
    JOIN private.external_packaging_imports i ON i.id=d.import_id
    JOIN sector_workspace.production_pieces p ON p.id=d.piece_id
    WHERE d.processed AND d.processed_at IS NOT NULL AND d.action IN ('complete','missing')
      AND p.lot_id=target_lot AND (p_piece_id IS NULL OR p.id=p_piece_id)
      AND i.sector_id=selected AND i.batch_id=p.pcp_import_batch_id
      AND private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p))
    ORDER BY d.processed_at,d.id LIMIT 20001
  ) events;
  IF jsonb_array_length(result)>20000 THEN
    RAISE EXCEPTION 'Histórico acima de 20.000 eventos. Consulte uma peça específica; nenhum histórico parcial foi exibido.';
  END IF;
  RETURN result;
END;
$function$
;

commit;
