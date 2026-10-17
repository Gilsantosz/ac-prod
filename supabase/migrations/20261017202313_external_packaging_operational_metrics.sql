-- Preserve real scans and production accounting while exposing operational
-- progress supported by the separately audited external-packaging ledger.
-- Depends on external_packaging_missing_list; this migration writes no business rows.

DO $guard$
BEGIN
  IF to_regclass('private.external_packaging_evidence') IS NULL THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_EVIDENCE_MISSING';
  END IF;
  IF md5(pg_get_functiondef('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure))
      <> 'f2ca6c1ee892b7dd2fa8b1f4fbb11f60'
     OR md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure))
      <> '5a218547f0b40506e5309c7acb068c8a' THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_OPERATIONAL_SOURCE_DRIFT';
  END IF;
END;
$guard$;

-- The invoker flow validator cannot read the private ledger. Expose only a
-- boolean for a piece already visible through the existing sector boundary.
CREATE OR REPLACE FUNCTION private.has_external_packaging_evidence_v1(
  p_piece_id uuid, p_step_code text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT (coalesce(auth.role() = 'service_role',false) OR EXISTS (
      SELECT 1 FROM public.profiles profile
      WHERE profile.id = auth.uid() AND profile.active IS TRUE
    ))
    AND EXISTS (
      SELECT 1
      FROM sector_workspace.production_pieces visible_piece
      JOIN private.external_packaging_evidence evidence
        ON evidence.piece_id = visible_piece.id
      WHERE visible_piece.id = p_piece_id
        AND (
          (coalesce(auth.role() = 'service_role',false) AND private.ws_requested_sector() IS NULL)
          OR (private.ws_requested_sector() IS NOT NULL AND private.ws_matches_in_sector(
            private.ws_requested_sector(), 'production_pieces', to_jsonb(visible_piece)))
        )
        AND evidence.step_code = coalesce(
          public.normalize_route_step_code(p_step_code), lower(btrim(p_step_code)))
    );
$function$;
REVOKE ALL ON FUNCTION private.has_external_packaging_evidence_v1(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.has_external_packaging_evidence_v1(uuid,text) TO authenticated,service_role;
COMMENT ON FUNCTION private.has_external_packaging_evidence_v1(uuid,text) IS
  'Boolean-only external completion provenance restricted to the existing visible sector piece.';

DO $patch$
DECLARE
  definition text;
  original text := $original$      JOIN LATERAL (
        SELECT scoped.step_name
        FROM sector_workspace.production_stage_readings scoped
        WHERE scoped.piece_id = member.id AND scoped.status = 'approved'
        OFFSET 0
      ) reading ON public.normalize_route_step_code(reading.step_name) = v_step_code$original$;
  replacement text := $replacement$      -- Canonical operational completion also includes audited external evidence.
      WHERE EXISTS (
        SELECT 1 FROM sector_workspace.production_pieces scoped_piece
        WHERE scoped_piece.id = member.id
          AND EXISTS (
            SELECT 1 FROM unnest(coalesce(scoped_piece.completed_steps, '{}'::text[])) completed(step_code)
            WHERE coalesce(public.normalize_route_step_code(completed.step_code),
              lower(btrim(completed.step_code))) = v_step_code
          )
      ) OR EXISTS (
        SELECT 1 FROM sector_workspace.production_stage_readings scoped
        WHERE scoped.piece_id = member.id AND scoped.status = 'approved'
          AND public.normalize_route_step_code(scoped.step_name) = v_step_code
        OFFSET 0
      )$replacement$;
BEGIN
  definition := pg_get_functiondef('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure);
  IF position(original IN definition) = 0
     OR (length(definition)-length(replace(definition,original,'')))/length(original) <> 1 THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_OPERATIONAL_METRIC_PATCH_MISMATCH';
  END IF;
  EXECUTE replace(definition,original,replacement);

  definition := pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure);
  original := '''ATENÇÃO — Peça já foi processada e aprovada nesta estação.''';
  replacement := $message$CASE WHEN private.has_external_packaging_evidence_v1(v_piece.id,p_target_stage)
        THEN 'ATENÇÃO — Etapa já concluída por conciliação externa; nenhuma produção foi duplicada.'
        ELSE 'ATENÇÃO — Peça já foi processada e aprovada nesta estação.' END$message$;
  IF position(original IN definition) = 0
     OR (length(definition)-length(replace(definition,original,'')))/length(original) <> 1 THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_OPERATIONAL_VALIDATOR_PATCH_MISMATCH';
  END IF;
  EXECUTE replace(definition,original,replacement);
END;
$patch$;

DO $verify$
BEGIN
  IF position('Canonical operational completion also includes audited external evidence.'
      IN pg_get_functiondef('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure)) = 0
     OR position('private.has_external_packaging_evidence_v1(v_piece.id,p_target_stage)'
      IN pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_OPERATIONAL_PATCH_INCOMPLETE';
  END IF;
END;
$verify$;

-- Historical decisions remain visible after a newer consultation file replaces
-- the active snapshot. Originals stay private; this endpoint returns no bytes.
CREATE INDEX external_packaging_history_piece
  ON private.external_packaging_decisions(piece_id,processed_at,id)
  WHERE processed AND action IN ('complete','missing');

CREATE OR REPLACE FUNCTION private.external_packaging_history_v1(
  p_piece_id uuid DEFAULT NULL, p_lot_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog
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
        'event_label',CASE WHEN d.result='already_completed' THEN 'Conferência por conciliação externa'
          WHEN d.action='complete' THEN 'Conclusão por conciliação externa' ELSE 'Reposição por conciliação externa' END,
        'created_at',d.processed_at,'step_name','Embalagem','step_code','packaging',
        'source','external_reconciliation','quantity',0,
        'notes',CASE WHEN d.result='already_completed'
          THEN 'Arquivo '||i.file_name||': peça já embalada antes desta decisão; conclusão existente preservada e nenhuma nova baixa produtiva gerada.'
          WHEN d.action='complete'
          THEN 'Arquivo '||i.file_name||': embalagem confirmada pela lista completa de faltantes; etapas ainda sem conclusão anterior inferidas pelo roteiro. Não representa coleta de operador.'
          WHEN d.result='replacement_existing'
          THEN 'Arquivo '||i.file_name||': peça indicada como faltante; reposição já existente mantida.'
          ELSE 'Arquivo '||i.file_name||': peça indicada como faltante; reposição solicitada automaticamente.' END,
        'metadata',jsonb_build_object(
          'import_id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,
          'source_row',d.source_row,'source_identifier',d.identifier,'source_machining',d.source_machining,'match_method',d.match_method,'route_prefix',d.route_prefix,
          'proven_stage',CASE WHEN d.action='complete' AND d.result='externally_completed' THEN 'packaging' ELSE NULL END,
          'preserved_stages',coalesce(coalesce(d.apply_before_state,d.before_state)->'completed_steps','[]'::jsonb),
          'inferred_stages',CASE WHEN d.action='complete' AND d.result='externally_completed' THEN coalesce((
            SELECT jsonb_agg(step ORDER BY ord)
            FROM unnest(d.route_prefix) WITH ORDINALITY route(step,ord)
            WHERE coalesce(public.normalize_route_step_code(step),lower(btrim(step))) NOT IN ('packaging','shipping')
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
$function$;
REVOKE ALL ON FUNCTION private.external_packaging_history_v1(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.external_packaging_history_v1(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_external_packaging_history_v1(
  p_piece_id uuid DEFAULT NULL, p_lot_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
  SELECT private.external_packaging_history_v1(p_piece_id,p_lot_id);
$function$;
REVOKE ALL ON FUNCTION public.get_external_packaging_history_v1(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_external_packaging_history_v1(uuid,uuid) TO authenticated;
COMMENT ON FUNCTION public.get_external_packaging_history_v1(uuid,uuid) IS
  'Authorized external packaging and replacement decision history; separate from real collector readings.';

NOTIFY pgrst,'reload schema';
