-- Desfaz 20261221100000_quality_rejection_without_replacement_v1.sql: a função interna
-- volta a gravar replacement_status = NULL quando a reprovação não pede reposição
-- (o que falha por NOT NULL, como antes). Dono, permissões e parâmetros ficam como estão.

DO $$
DECLARE
  v_def text := pg_get_functiondef('public.register_quality_rejection_impl(jsonb)'::regprocedure);
  v_new CONSTANT text := 'replacement_status = CASE WHEN v_requires_replacement THEN ''requested'' ELSE replacement_status END';
  v_old CONSTANT text := 'replacement_status = CASE WHEN v_requires_replacement THEN ''requested'' ELSE NULL END';
BEGIN
  IF position(v_old IN v_def) > 0 AND position(v_new IN v_def) = 0 THEN
    RAISE NOTICE 'register_quality_rejection_impl já está na versão anterior; nada a fazer.';
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_new, ''))) / length(v_new) <> 1 THEN
    RAISE EXCEPTION 'QUALITY_REJECTION_IMPL_DRIFT: a definição atual difere da esperada; revise antes de desfazer.';
  END IF;
  EXECUTE replace(v_def, v_new, v_old);
END $$;
