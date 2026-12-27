-- Religa as duas provas de escopo por setor que ficaram desatualizadas e jogaram a
-- Consulta, o Kanban e a leitura de status da coleta para o caminho lento
-- (checagem de setor peça por peça), sem mudar nenhuma regra de acesso.
--
-- Diagnóstico em produção (29/11/2026, sessão de administrador, lote 16065 com
-- 3.197 peças, transação somente leitura):
--   * private.consultation_piece_workspace_proven_v2() = false
--   * private.collection_piece_status_contract_valid_v1() = false
-- As consultas continuavam corretas, porém com ws_matches_in_sector(to_jsonb(linha))
-- por peça: as características do lote levavam ~920 ms; sem a checagem repetida, ~720 ms
-- só na leitura externa (a política da tabela de características também a repete).
--
-- Itens que divergem das impressões gravadas, todos revisados um a um:
--   1. private.file_job_actor_v1(): EXECUTE para service_role, concedido por
--      20261127170000_report_delivery_service_role_recovery (envios automáticos).
--   2. private.ws_authorized_ownership_v2 / ws_authorized_unowned_v2: o texto
--      devolvido por pg_get_viewdef mudou sem migração depois de 14/11 (a última foi
--      workspace_indexed_read_lot_items_replacements_v1, que atualizou só a prova da
--      Consulta). A definição atual foi lida e mantém a mesma regra: setor pedido,
--      ator ativo, admin ou setor legível, tabelas de posse indexadas.
--   3. private.sector_can_read(uuid): reescrita em PL/pgSQL por
--      20261106230000_sector_can_read_plpgsql_v1 (mesma regra); só a prova da
--      Consulta foi atualizada naquela migração, não o contrato da coleta.
--   4. public.current_profile_readable_{lot,order,recorded_piece}_ids(): o contrato
--      ainda listava EXECUTE para anon, já revogado (estado atual é mais restrito).
--   5. public.production_pieces: o contrato ainda listava privilégios para anon, já
--      revogados; RLS continua ativa e o dono é o mesmo (estado atual mais restrito).
--
-- Guardas: recusa se qualquer valor diferir do revisado; só troca as constantes
-- citadas; exige que o contrato da coleta volte a validar.
SET LOCAL lock_timeout = '3s';

DO $migration$
DECLARE
  proof regprocedure := 'private.consultation_piece_workspace_proven_v2()'::regprocedure;
  definition text;
  updated text;
  old_actor text := $t$('private.file_job_actor_v1()','bb4248067dcbb8b214271be717658214','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres}','plpgsql')$t$;
  new_actor text := $t$('private.file_job_actor_v1()','bb4248067dcbb8b214271be717658214','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql')$t$;
  pairs text[] := ARRAY[
    'a405b4322ea849c19644037548419fe6', '90a212f0075af5554642811bc6fc8f20',  -- ws_authorized_ownership_v2 (pg_get_viewdef)
    '923c41076b1f5871fc771674076b1524', 'acdce25a7a0824a9e1225920dc5f2fba']; -- ws_authorized_unowned_v2
  i integer;
  contract_before jsonb;
  contract_after jsonb;
BEGIN
  -- Já aplicada: as duas provas valem.
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = proof), '90a212f0075af5554642811bc6fc8f20') > 0
     AND private.collection_piece_status_contract_valid_v1() THEN
    RETURN;
  END IF;

  ---------------------------------------------------------------------------
  -- 1. Estado revisado em 29/11/2026: qualquer diferença cancela.
  ---------------------------------------------------------------------------
  IF md5((SELECT prosrc FROM pg_proc WHERE oid = proof)) <> '8796d88508ce7756a0ecc862fcddf8d1' THEN
    RAISE EXCEPTION 'WORKSPACE_PROOF_SOURCE_CHANGED';
  END IF;
  IF md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass)) <> '90a212f0075af5554642811bc6fc8f20'
     OR md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass)) <> 'acdce25a7a0824a9e1225920dc5f2fba'
     OR md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass, true)) <> '4fa63e2296c0f2e9905e7353a6935171'
     OR md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass, true)) <> 'c42c03a521752e7b95d0121525d984c2' THEN
    RAISE EXCEPTION 'WORKSPACE_VIEW_DEFINITION_CHANGED';
  END IF;
  IF md5(pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure)) <> '3ef1dcc845a3e1b0ab7e797ea6411af2' THEN
    RAISE EXCEPTION 'SECTOR_CAN_READ_DEFINITION_CHANGED';
  END IF;
  IF (SELECT to_jsonb(proacl) FROM pg_proc WHERE oid = 'private.file_job_actor_v1()'::regprocedure)
       <> '["postgres=X/postgres", "authenticated=X/postgres", "service_role=X/postgres"]'::jsonb
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['public.current_profile_readable_lot_ids()',
                                           'public.current_profile_readable_order_ids()',
                                           'public.current_profile_readable_recorded_piece_ids()']) s
                WHERE (SELECT to_jsonb(proacl) FROM pg_proc WHERE oid = to_regprocedure(s))
                      <> '["postgres=X/postgres", "service_role=X/postgres", "authenticated=X/postgres"]'::jsonb) THEN
    RAISE EXCEPTION 'WORKSPACE_FUNCTION_ACL_CHANGED';
  END IF;
  IF (SELECT jsonb_build_object('acl', relacl, 'rls', relrowsecurity, 'forced', relforcerowsecurity, 'owner', pg_get_userbyid(relowner))
      FROM pg_class WHERE oid = 'public.production_pieces'::regclass)
     <> '{"acl": ["postgres=arwdDxtm/postgres", "authenticated=arwdDxtm/postgres", "service_role=arwdDxtm/postgres"], "rls": true, "forced": false, "owner": "postgres"}'::jsonb THEN
    RAISE EXCEPTION 'PRODUCTION_PIECES_PRIVILEGES_CHANGED';
  END IF;
  SELECT contract INTO contract_before FROM private.collection_piece_status_scope_contract_v1 WHERE singleton;
  IF md5(contract_before::text) <> '39517b2e6828da764696cb0bf384cd36' THEN
    RAISE EXCEPTION 'COLLECTION_STATUS_CONTRACT_CHANGED';
  END IF;

  ---------------------------------------------------------------------------
  -- 2. Prova da Consulta: troca só as três constantes (cada uma aparece 1 vez).
  ---------------------------------------------------------------------------
  definition := pg_get_functiondef(proof);
  updated := definition;
  IF (length(updated) - length(replace(updated, old_actor, ''))) / length(old_actor) <> 1 THEN
    RAISE EXCEPTION 'WORKSPACE_PROOF_ACTOR_TUPLE_NOT_UNIQUE';
  END IF;
  updated := replace(updated, old_actor, new_actor);
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    IF (length(updated) - length(replace(updated, pairs[i*2-1], ''))) / 32 <> 1 THEN
      RAISE EXCEPTION 'WORKSPACE_PROOF_VIEW_MD5_NOT_UNIQUE %', pairs[i*2-1];
    END IF;
    updated := replace(updated, pairs[i*2-1], pairs[i*2]);
  END LOOP;
  EXECUTE updated;  -- CREATE OR REPLACE: dono, permissões e atributos são preservados.

  ---------------------------------------------------------------------------
  -- 3. Contrato da coleta: atualiza só os itens revisados.
  ---------------------------------------------------------------------------
  SELECT jsonb_set(contract_before, '{functions}', (
    SELECT jsonb_agg(CASE
      WHEN f->>'signature' = 'private.sector_can_read(uuid)'
        THEN jsonb_set(f, '{body_md5}', to_jsonb('3ef1dcc845a3e1b0ab7e797ea6411af2'::text))
      WHEN f->>'signature' IN ('private.file_job_actor_v1()', 'public.current_profile_readable_lot_ids()',
                                'public.current_profile_readable_order_ids()', 'public.current_profile_readable_recorded_piece_ids()')
        THEN jsonb_set(f, '{acl}', (SELECT to_jsonb(proacl) FROM pg_proc WHERE oid = to_regprocedure(f->>'signature')))
      ELSE f END ORDER BY ord)
    FROM jsonb_array_elements(contract_before->'functions') WITH ORDINALITY x(f, ord)))
  INTO contract_after;
  SELECT jsonb_set(contract_after, '{views}', (
    SELECT jsonb_agg(CASE
      WHEN v->>'name' = 'private.ws_authorized_ownership_v2' THEN jsonb_set(v, '{body_md5}', to_jsonb('4fa63e2296c0f2e9905e7353a6935171'::text))
      WHEN v->>'name' = 'private.ws_authorized_unowned_v2' THEN jsonb_set(v, '{body_md5}', to_jsonb('c42c03a521752e7b95d0121525d984c2'::text))
      ELSE v END ORDER BY ord)
    FROM jsonb_array_elements(contract_after->'views') WITH ORDINALITY x(v, ord)))
  INTO contract_after;
  contract_after := jsonb_set(contract_after, '{table,acl}',
    (SELECT to_jsonb(relacl) FROM pg_class WHERE oid = 'public.production_pieces'::regclass));
  UPDATE private.collection_piece_status_scope_contract_v1 SET contract = contract_after WHERE singleton;

  ---------------------------------------------------------------------------
  -- 4. Pós-condições.
  ---------------------------------------------------------------------------
  IF NOT private.collection_piece_status_contract_valid_v1() THEN
    RAISE EXCEPTION 'COLLECTION_STATUS_CONTRACT_STILL_INVALID';
  END IF;
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = proof), 'a405b4322ea849c19644037548419fe6') > 0
     OR strpos((SELECT prosrc FROM pg_proc WHERE oid = proof), 'acdce25a7a0824a9e1225920dc5f2fba') = 0 THEN
    RAISE EXCEPTION 'WORKSPACE_PROOF_NOT_UPDATED';
  END IF;
  IF NOT private.collection_piece_details_contract_valid_v1() OR NOT private.file_job_context_trusted_v1() THEN
    RAISE EXCEPTION 'OTHER_WORKSPACE_CONTRACTS_BROKEN';
  END IF;
END
$migration$;
