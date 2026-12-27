-- Reprovar uma peça sem pedir reposição falhava no banco (defeito latente achado no
-- teste de usabilidade de 20/12/2026).
--
-- Sintoma: public.register_quality_rejection com "requires_replacement": false devolvia
-- 23502 (null value in column "replacement_status" violates not-null constraint) e nada
-- era gravado: nem a NC, nem a ocorrência, nem a leitura de reprovação.
--
-- Causa: a função interna gravava replacement_status = NULL quando a reprovação não pedia
-- reposição, mas a coluna public.production_pieces.replacement_status é NOT NULL
-- (padrão 'none'; valores aceitos: none, requested, in_production, replaced).
--
-- Correção: sem pedido de reposição, a peça mantém o replacement_status que já tinha
-- ('none' quando nunca houve reposição; o estado da ordem em andamento, se houver uma).
-- Com pedido de reposição nada muda. A tela de Coleta hoje sempre pede reposição, então
-- o comportamento visível continua igual; a correção vale para qualquer chamada que
-- reprove sem reposição (retrabalho, bloqueio, integrações).
--
-- A troca é feita sobre a definição que está no banco e só se o trecho esperado existir
-- exatamente uma vez. Dono, permissões e parâmetros da função ficam como estão.

DO $$
DECLARE
  v_def text := pg_get_functiondef('public.register_quality_rejection_impl(jsonb)'::regprocedure);
  v_old CONSTANT text := 'replacement_status = CASE WHEN v_requires_replacement THEN ''requested'' ELSE NULL END';
  v_new CONSTANT text := 'replacement_status = CASE WHEN v_requires_replacement THEN ''requested'' ELSE replacement_status END';
BEGIN
  IF position(v_new IN v_def) > 0 AND position(v_old IN v_def) = 0 THEN
    RAISE NOTICE 'register_quality_rejection_impl já está corrigida; nada a fazer.';
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'QUALITY_REJECTION_IMPL_DRIFT: a definição atual difere da esperada; revise antes de aplicar.';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END $$;
