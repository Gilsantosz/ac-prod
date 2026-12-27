-- Corrige 20261130010000_workspace_proofs_refresh_v1 na prova da Consulta.
--
-- A prova private.consultation_piece_workspace_proven_v2() roda com
-- search_path=pg_catalog, e pg_get_viewdef qualifica os nomes conforme o
-- search_path. Medidas nesse contexto, as visões de posse continuam com os md5
-- originais (a405b432... e 923c4107...): elas nunca mudaram. A migração anterior
-- mediu com o search_path padrão e trocou essas duas constantes por valores
-- errados, mantendo a prova desligada (caminho lento, sem afrouxar acesso).
-- A única divergência real da prova era a permissão de file_job_actor_v1, que
-- continua corrigida. O contrato da coleta (validador com search_path padrão)
-- já valida e não é tocado aqui.
SET LOCAL lock_timeout = '3s';

DO $migration$
DECLARE
  proof regprocedure := 'private.consultation_piece_workspace_proven_v2()'::regprocedure;
  updated text;
  pairs text[] := ARRAY[
    '90a212f0075af5554642811bc6fc8f20', 'a405b4322ea849c19644037548419fe6',  -- ws_authorized_ownership_v2
    'acdce25a7a0824a9e1225920dc5f2fba', '923c41076b1f5871fc771674076b1524']; -- ws_authorized_unowned_v2
  i integer;
  own_md5 text; unown_md5 text; old_path text;
BEGIN
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = proof), 'a405b4322ea849c19644037548419fe6') > 0 THEN
    RETURN; -- já aplicada
  END IF;

  -- Mede as visões no mesmo contexto da prova e volta ao search_path anterior
  -- (o validador do contrato da coleta mede no search_path padrão).
  old_path := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog', true);
  own_md5 := md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass));
  unown_md5 := md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass));
  PERFORM set_config('search_path', old_path, true);
  IF own_md5 <> 'a405b4322ea849c19644037548419fe6' OR unown_md5 <> '923c41076b1f5871fc771674076b1524' THEN
    RAISE EXCEPTION 'WORKSPACE_VIEW_DEFINITION_CHANGED % %', own_md5, unown_md5;
  END IF;

  updated := pg_get_functiondef(proof);
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    IF (length(updated) - length(replace(updated, pairs[i*2-1], ''))) / 32 <> 1 THEN
      RAISE EXCEPTION 'WORKSPACE_PROOF_VIEW_MD5_NOT_UNIQUE %', pairs[i*2-1];
    END IF;
    updated := replace(updated, pairs[i*2-1], pairs[i*2]);
  END LOOP;
  EXECUTE updated;

  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = proof), '90a212f0075af5554642811bc6fc8f20') > 0
     OR strpos((SELECT prosrc FROM pg_proc WHERE oid = proof), 'service_role=X/postgres}'',''plpgsql'')') = 0 THEN
    RAISE EXCEPTION 'WORKSPACE_PROOF_NOT_RESTORED';
  END IF;
  IF NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1()
     OR NOT private.file_job_context_trusted_v1() THEN
    RAISE EXCEPTION 'OTHER_WORKSPACE_CONTRACTS_BROKEN';
  END IF;
END
$migration$;
