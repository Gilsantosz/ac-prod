-- Desfaz supabase/maintenance/replacement_closed_originals_repair_v1.sql: as
-- peças originais registradas na tabela de auditoria voltam ao estado anterior
-- ("em reposição"). O gatilho de roteiro recalcula as etapas concluídas a
-- partir das leituras, como antes do reparo. Só altera a peça que continua
-- exatamente como o reparo a deixou; as demais ficam registradas na tabela.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
-- O recálculo do progresso do lote exige contexto de serviço.
SELECT set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

DO $rollback$
DECLARE
  v_restored integer := 0;
  v_batch record;
BEGIN
  IF to_regclass('private.replacement_closed_originals_repair_v1') IS NULL THEN
    RAISE NOTICE 'rollback_replacement_closed_originals_repair_v1: nada a desfazer';
    RETURN;
  END IF;

  PERFORM 1 FROM public.production_pieces piece
  WHERE piece.id IN (SELECT audit.piece_id FROM private.replacement_closed_originals_repair_v1 audit)
  ORDER BY piece.id FOR UPDATE;

  CREATE TEMP TABLE replacement_repair_restored ON COMMIT DROP AS
  SELECT audit.piece_id, audit.batch_id
  FROM private.replacement_closed_originals_repair_v1 audit
  JOIN public.production_pieces piece ON piece.id = audit.piece_id
  WHERE piece.status = 'replaced' AND piece.replacement_status = 'replaced';

  UPDATE public.production_pieces piece
  SET status = audit.previous_status,
      replacement_status = audit.previous_replacement_status,
      current_stage = audit.previous_current_stage,
      completed_steps = audit.previous_completed_steps,
      updated_at = now()
  FROM private.replacement_closed_originals_repair_v1 audit
  WHERE audit.piece_id = piece.id
    AND piece.id IN (SELECT restored.piece_id FROM replacement_repair_restored restored);
  GET DIAGNOSTICS v_restored = ROW_COUNT;

  FOR v_batch IN SELECT DISTINCT restored.batch_id FROM replacement_repair_restored restored WHERE restored.batch_id IS NOT NULL ORDER BY 1 LOOP
    PERFORM public.refresh_pcp_batch_progress(v_batch.batch_id);
  END LOOP;

  INSERT INTO public.system_audit_logs (user_id, action, entity, entity_id, metadata, success)
  SELECT NULL, 'replacement.closed_original_repair_reverted', 'promob_import_batches', restored.batch_id::text,
    jsonb_build_object('origin', 'rollback_replacement_closed_originals_repair_v1', 'pieces', count(*),
      'piece_ids', jsonb_agg(restored.piece_id ORDER BY restored.piece_id)), true
  FROM replacement_repair_restored restored
  GROUP BY restored.batch_id;

  DELETE FROM private.replacement_closed_originals_repair_v1 audit
  WHERE audit.piece_id IN (SELECT restored.piece_id FROM replacement_repair_restored restored);

  RAISE NOTICE 'rollback_replacement_closed_originals_repair_v1: % peças restauradas', v_restored;
END
$rollback$;
COMMIT;
