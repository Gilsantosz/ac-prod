-- Reverte supabase/migrations/20261229180000_pcp_rework_batches_and_stage_release_v1.sql.
--   * As cinco funções da coleta/embalagem voltam ao texto de antes (o md5 de cada uma é conferido;
--     se alguma tiver sido alterada depois, nada é revertido).
--   * Os lotes de assistência/complemento já importados CONTINUAM no sistema como lotes comuns, com
--     o código "...-AT1"/"...-CP1". A etiqueta volta a apontar para a peça original e a trava de
--     etapas volta a valer para eles.
--   * A baixa automática já feita permanece em completed_steps até a próxima atualização da peça;
--     como a evidência some, ela é recalculada quando a peça mudar.
--   * Reverta antes a 20261229181000 (o relatório de carregamento consulta o vínculo do lote).
BEGIN;
SET LOCAL lock_timeout='8s';
DO $rollback$
DECLARE body text; old_processor text; audit_hash text; changed integer; before_ready boolean; a text; b text;
BEGIN
 IF to_regclass('private.packaging_load_shipments_v1') IS NOT NULL THEN RAISE EXCEPTION 'Reverta antes a 20261229181000.'; END IF;
 -- 5) coleta
 body:=pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure);
 IF position('pcp_rework_piece_for_scan_v1' IN body)>0 THEN
  old_processor:=md5(body);
  before_ready:=coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false);
  body:=replace(body,$old$  ) base_resolution ON true
  -- Assistência/complemento repete o código original na etiqueta: a ordem nova responde por ele.
  LEFT JOIN LATERAL (
    SELECT CASE WHEN rework.piece_id IS NULL THEN base_resolution.match_count ELSE 1 END AS match_count,
      coalesce(rework.piece_id, base_resolution.piece_id) AS piece_id
    FROM (SELECT private.pcp_rework_piece_for_scan_v1(receipt.tag_lida) AS piece_id OFFSET 0) rework
  ) resolution ON true
$old$,'  ) resolution ON true'||E'\n');
  EXECUTE body;
  IF md5(pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure))<>'6c9dd231cf9c763e119de95d6760050e' THEN RAISE EXCEPTION 'ROLLBACK_PROCESSOR'; END IF;
  body:=pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure);
  audit_hash:=md5(body);
  EXECUTE replace(body,old_processor,'6c9dd231cf9c763e119de95d6760050e');
  UPDATE private.collection_immediate_release_snapshot_v1
  SET expected_audit_function_hash=md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure))
  WHERE singleton AND expected_audit_function_hash=audit_hash;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 OR coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) IS DISTINCT FROM before_ready THEN RAISE EXCEPTION 'ROLLBACK_AUDIT'; END IF;
 END IF;
 -- 4) CSV de faltantes
 body:=pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure);
 EXECUTE replace(body,' perform private.pcp_rework_rewrite_csv_v1(p_batch_id,p_mapping);'||E'\n','');
 IF md5(pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure))<>'c88ed5c50eeab46a79c215045bad22ab' THEN RAISE EXCEPTION 'ROLLBACK_CSV'; END IF;
 -- 3) identificador
 body:=pg_get_functiondef('public.resolve_piece_by_identifier(text)'::regprocedure);
 EXECUTE replace(body,$old$  -- Assistência/complemento: a etiqueta repete o código original e aponta para a ordem nova.
  v_piece.id := private.pcp_rework_piece_for_scan_v1(v_normalized);
  IF v_piece.id IS NOT NULL THEN
    SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = v_piece.id;
    IF v_piece.id IS NOT NULL THEN RETURN v_piece; END IF;
  END IF;

$old$,'');
 IF md5(pg_get_functiondef('public.resolve_piece_by_identifier(text)'::regprocedure))<>'f91387810fe1b4ccc191f25c4d00b4d0' THEN RAISE EXCEPTION 'ROLLBACK_RESOLVER'; END IF;
 -- 2) roteiro
 body:=pg_get_functiondef('public.enforce_piece_route_state()'::regprocedure);
 body:=replace(body,'v_special_status boolean; v_released text[];','v_special_status boolean;');
 body:=replace(body,'  v_released:=private.sync_auto_release_evidence_v1(NEW.id,NEW.pcp_import_batch_id,NEW.route_steps);'||E'\n','');
 EXECUTE replace(body,' OR route_step=ANY(v_released);',';');
 IF md5(pg_get_functiondef('public.enforce_piece_route_state()'::regprocedure))<>'9dce01638590c228f847d84fabf18782' THEN RAISE EXCEPTION 'ROLLBACK_ROUTE'; END IF;
 -- 1) validação
 body:=pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure);
 a:='    IF private.lot_flow_released_v1(v_piece.pcp_import_batch_id) THEN'||E'\n'; b:='      );'||E'\n'||'    END IF;'||E'\n';
 IF position(a IN body)>0 THEN
  body:=left(body,position(a IN body)-1)||substr(body,position(a IN body)+position(b IN substr(body,position(a IN body)))-1+length(b));
  body:=replace(body,$old$        WHEN private.piece_step_auto_released_v1(v_piece.id,p_target_stage)
        THEN 'ATENÇÃO — Etapa já baixada automaticamente pela coleta da Embalagem.'
$old$,'');
  EXECUTE body;
 END IF;
 IF md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure))<>'0450bea58098aa1eed426560200bd7c0' THEN RAISE EXCEPTION 'ROLLBACK_VALIDATOR'; END IF;
END $rollback$;
CREATE OR REPLACE FUNCTION public.normalize_collection_scan_code(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='pg_catalog','public','pg_temp' AS $function$
  WITH normalized AS (
    SELECT
      upper(regexp_replace(p_value, '[[:space:][:cntrl:]]', '', 'g')) AS label,
      regexp_replace(p_value, '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN label ~ '^(MARCENARIA|PCP-SEM-ETIQUETA)-' THEN
      CASE
        WHEN length(label) <= 64
         AND label ~ '^(MARCENARIA|PCP-SEM-ETIQUETA)(-[A-Z0-9]+){3,}$'
          THEN label
        ELSE NULL
      END
    WHEN digits ~ '^[0-9]{8}$' THEN digits
    ELSE NULL
  END
  FROM normalized;
$function$;
DO $check$ BEGIN
 IF md5(pg_get_functiondef('public.normalize_collection_scan_code(text)'::regprocedure))<>'ea660fefe748cc117765ff6c3d716b4a' THEN RAISE EXCEPTION 'ROLLBACK_NORMALIZE'; END IF;
END $check$;
DROP FUNCTION IF EXISTS public.set_lot_flow_mode_v1(uuid,text,text);
DROP FUNCTION IF EXISTS public.get_lot_flow_modes_v1(text,text,integer);
DROP FUNCTION IF EXISTS private.lot_flow_authorize_v1();
DROP FUNCTION IF EXISTS public.register_pcp_rework_batch_v1(uuid,text,text,text,text);
DROP FUNCTION IF EXISTS public.prepare_pcp_rework_v1(text,text,text[],text[]);
DROP FUNCTION IF EXISTS private.pcp_rework_authorize_v1();
DROP FUNCTION IF EXISTS private.pcp_rework_rewrite_csv_v1(uuid,jsonb);
DROP FUNCTION IF EXISTS private.sync_auto_release_evidence_v1(uuid,uuid,text[]);
DROP FUNCTION IF EXISTS private.piece_step_auto_released_v1(uuid,text);
DROP FUNCTION IF EXISTS private.lot_flow_released_v1(uuid);
DROP FUNCTION IF EXISTS private.pcp_rework_piece_for_scan_v1(text);
DROP INDEX IF EXISTS public.production_pieces_rework_code_v1;
DROP TABLE IF EXISTS private.production_auto_release_evidence_v1;
DROP TABLE IF EXISTS private.production_lot_flow_modes_v1;
DROP TABLE IF EXISTS private.pcp_rework_batches_v1;
COMMIT;
