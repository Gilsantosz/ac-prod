-- Reparo de dados: peças originais que ficaram "em reposição" depois que o
-- relatório oficial (CSV de faltantes) concluiu a reposição delas.
--
-- Até a migração 20261211003000_replacement_single_piece_accounting_v1, o CSV
-- encerrava a peça de reposição e a ordem, mas deixava a original em
-- "replacement_requested". Levantamento em 11/12/2026: 98 peças em 8 lotes
-- gerais (16080, 16097, 16101, 16102, 16106, 16111, 16115 e 16121).
--
-- O que este roteiro faz, em uma única transação:
--   * escolhe só a original (não é reposição) cuja ordem está concluída, cuja
--     peça de reposição está concluída e marcada como "replaced", sem outra
--     ordem aberta e em lote geral não encerrado administrativamente;
--   * guarda o estado anterior em private.replacement_closed_originals_repair_v1;
--   * marca a original como substituída (status e replacement_status =
--     'replaced'), o mesmo estado final do Posto de Reposição. O gatilho de
--     roteiro preenche o roteiro e a deixa "Concluída";
--   * recalcula o progresso oficial de cada lote e confere que o total de
--     peças não mudou e que nenhuma peça concluída deixou de ser contada.
-- Qualquer conferência que falhe desfaz tudo. Pode ser executado de novo: sem
-- peças a corrigir, não altera nada.
--
-- Executar depois da migração (para o CSV não criar casos novos).
-- Desfazer: supabase/maintenance/rollback_replacement_closed_originals_repair_v1.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
-- O recálculo do progresso do lote exige contexto de serviço.
SELECT set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

CREATE TABLE IF NOT EXISTS private.replacement_closed_originals_repair_v1 (
  piece_id uuid PRIMARY KEY,
  replacement_order_id uuid NOT NULL,
  replacement_piece_id uuid NOT NULL,
  batch_id uuid,
  previous_status text NOT NULL,
  previous_replacement_status text,
  previous_current_stage text,
  previous_completed_steps text[],
  repaired_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.replacement_closed_originals_repair_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.replacement_closed_originals_repair_v1 FROM PUBLIC;

DO $repair$
DECLARE
  v_found integer;
  v_updated integer;
  v_wrong integer;
  v_left integer;
  v_batch record;
  v_before jsonb := '{}'::jsonb;
  v_after record;
BEGIN
  INSERT INTO private.replacement_closed_originals_repair_v1 (
    piece_id, replacement_order_id, replacement_piece_id, batch_id,
    previous_status, previous_replacement_status, previous_current_stage, previous_completed_steps)
  SELECT DISTINCT ON (original.id)
    original.id, closing.id, successor.id, original.pcp_import_batch_id,
    original.status, original.replacement_status, original.current_stage, original.completed_steps
  FROM public.replacement_orders closing
  JOIN public.production_pieces successor ON successor.id = closing.replacement_piece_id
  JOIN public.production_pieces original ON original.id = closing.original_piece_id
  LEFT JOIN public.promob_import_batches batch ON batch.id = original.pcp_import_batch_id
  WHERE closing.status IN ('completed', 'Finalizada')
    AND successor.is_replacement IS TRUE
    AND successor.original_piece_id = original.id
    AND successor.id <> original.id
    AND successor.status = 'completed'
    AND successor.replacement_status = 'replaced'
    AND successor.pcp_import_batch_id IS NOT DISTINCT FROM original.pcp_import_batch_id
    AND COALESCE(original.is_replacement, false) IS FALSE
    AND original.status IN ('replacement_requested', 'replacement_in_production')
    AND batch.production_closed_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.replacement_orders pending
      WHERE pending.original_piece_id = original.id
        AND pending.status NOT IN ('completed', 'cancelled', 'Finalizada', 'Cancelada'))
  ORDER BY original.id, COALESCE(closing.updated_at, closing.created_at) DESC, closing.id DESC;
  GET DIAGNOSTICS v_found = ROW_COUNT;

  IF v_found = 0 THEN
    RAISE NOTICE 'replacement_closed_originals_repair_v1: nenhuma peça a corrigir';
    RETURN;
  END IF;
  IF v_found > 500 THEN
    RAISE EXCEPTION 'REPLACEMENT_REPAIR_UNEXPECTED_VOLUME: % peças', v_found;
  END IF;

  -- Mesma ordem de bloqueio para todas as peças, antes de qualquer alteração.
  PERFORM 1 FROM public.production_pieces piece
  WHERE piece.id IN (SELECT audit.piece_id FROM private.replacement_closed_originals_repair_v1 audit WHERE audit.repaired_at = now())
  ORDER BY piece.id FOR UPDATE;

  -- Linha de base do progresso oficial, recalculada agora.
  FOR v_batch IN
    SELECT DISTINCT audit.batch_id FROM private.replacement_closed_originals_repair_v1 audit
    WHERE audit.repaired_at = now() AND audit.batch_id IS NOT NULL ORDER BY 1
  LOOP
    PERFORM public.refresh_pcp_batch_progress(v_batch.batch_id);
    SELECT v_before || jsonb_build_object(b.id::text, jsonb_build_object('total', b.total_parts, 'completed', b.completed_parts, 'pending', b.pending_parts))
    INTO v_before FROM public.promob_import_batches b WHERE b.id = v_batch.batch_id;
  END LOOP;

  UPDATE public.production_pieces piece
  SET status = 'replaced', replacement_status = 'replaced', current_stage = 'completed', updated_at = now()
  FROM private.replacement_closed_originals_repair_v1 audit
  WHERE audit.piece_id = piece.id AND audit.repaired_at = now()
    AND piece.status IN ('replacement_requested', 'replacement_in_production');
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_found THEN
    RAISE EXCEPTION 'REPLACEMENT_REPAIR_ROW_MISMATCH: % selecionadas, % alteradas', v_found, v_updated;
  END IF;

  -- A original substituída fica com o roteiro completo e fora das etapas ativas.
  SELECT count(*) INTO v_wrong
  FROM private.replacement_closed_originals_repair_v1 audit
  JOIN public.production_pieces piece ON piece.id = audit.piece_id
  WHERE audit.repaired_at = now()
    AND (piece.status <> 'replaced' OR piece.replacement_status <> 'replaced'
      OR (cardinality(COALESCE(piece.route_steps, '{}'::text[])) > 0
        AND (piece.completed_steps IS DISTINCT FROM piece.route_steps OR piece.current_stage IS DISTINCT FROM 'Concluída')));
  IF v_wrong <> 0 THEN
    RAISE EXCEPTION 'REPLACEMENT_REPAIR_STATE_MISMATCH: % peças', v_wrong;
  END IF;

  FOR v_batch IN
    SELECT DISTINCT audit.batch_id FROM private.replacement_closed_originals_repair_v1 audit
    WHERE audit.repaired_at = now() AND audit.batch_id IS NOT NULL ORDER BY 1
  LOOP
    PERFORM public.refresh_pcp_batch_progress(v_batch.batch_id);
    SELECT b.general_lot_code, b.total_parts, b.completed_parts, b.pending_parts INTO v_after
    FROM public.promob_import_batches b WHERE b.id = v_batch.batch_id;
    -- A peça física continua contada uma vez, pela reposição: o total não muda
    -- e nenhuma concluída some. (Concluídas podem subir por leituras simultâneas.)
    IF v_after.total_parts IS DISTINCT FROM (v_before -> v_batch.batch_id::text ->> 'total')::integer
       OR v_after.completed_parts < (v_before -> v_batch.batch_id::text ->> 'completed')::integer THEN
      RAISE EXCEPTION 'REPLACEMENT_REPAIR_PROGRESS_CHANGED: lote % antes % depois %/%/%', v_after.general_lot_code,
        v_before -> v_batch.batch_id::text, v_after.total_parts, v_after.completed_parts, v_after.pending_parts;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_left
  FROM public.replacement_orders closing
  JOIN public.production_pieces successor ON successor.id = closing.replacement_piece_id
  JOIN public.production_pieces original ON original.id = closing.original_piece_id
  LEFT JOIN public.promob_import_batches batch ON batch.id = original.pcp_import_batch_id
  WHERE closing.status IN ('completed', 'Finalizada')
    AND successor.is_replacement IS TRUE AND successor.original_piece_id = original.id AND successor.id <> original.id
    AND successor.status = 'completed' AND successor.replacement_status = 'replaced'
    AND successor.pcp_import_batch_id IS NOT DISTINCT FROM original.pcp_import_batch_id
    AND COALESCE(original.is_replacement, false) IS FALSE
    AND original.status IN ('replacement_requested', 'replacement_in_production')
    AND batch.production_closed_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.replacement_orders pending
      WHERE pending.original_piece_id = original.id
        AND pending.status NOT IN ('completed', 'cancelled', 'Finalizada', 'Cancelada'));
  IF v_left <> 0 THEN
    RAISE EXCEPTION 'REPLACEMENT_REPAIR_INCOMPLETE: % peças restantes', v_left;
  END IF;

  INSERT INTO public.system_audit_logs (user_id, action, entity, entity_id, metadata, success)
  SELECT NULL, 'replacement.closed_original_repaired', 'promob_import_batches', audit.batch_id::text,
    jsonb_build_object('origin', 'replacement_closed_originals_repair_v1', 'pieces', count(*),
      'piece_ids', jsonb_agg(audit.piece_id ORDER BY audit.piece_id),
      'status_before', 'replacement_requested', 'status_after', 'replaced',
      'progress_before', v_before -> audit.batch_id::text), true
  FROM private.replacement_closed_originals_repair_v1 audit
  WHERE audit.repaired_at = now()
  GROUP BY audit.batch_id;

  RAISE NOTICE 'replacement_closed_originals_repair_v1: % peças corrigidas', v_updated;
END
$repair$;

-- Resultado desta execução, por lote geral.
SELECT batch.general_lot_code AS lote, count(*) AS pecas_corrigidas,
  batch.total_parts AS total, batch.completed_parts AS concluidas, batch.pending_parts AS faltantes
FROM private.replacement_closed_originals_repair_v1 audit
LEFT JOIN public.promob_import_batches batch ON batch.id = audit.batch_id
WHERE audit.repaired_at = now()
GROUP BY batch.general_lot_code, batch.total_parts, batch.completed_parts, batch.pending_parts
ORDER BY 1;
COMMIT;
