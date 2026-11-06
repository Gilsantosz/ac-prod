-- Isolamento por setor: private.sector_can_read(uuid) era uma função SQL
-- SECURITY DEFINER (não é "inlinada" e é replanejada a cada chamada): 0,6–0,8 ms
-- por chamada, executada por setor em toda consulta às views sector_workspace.*.
-- Uma leitura do coletor faz ~36 dessas consultas. A mesma regra em PL/pgSQL usa
-- plano em cache: 0,04 ms por chamada. Medido em produção (transação revertida):
-- leitura do coletor ~120 ms -> ~80 ms no servidor.
--
-- Regra idêntica (conferida em produção para todos os perfis x setores, setor nulo,
-- setor inexistente, ator nulo e ator inexistente): admin ativo => true; senão, perfil
-- ativo com vínculo em setor ativo igual ao pedido.
--
-- A prova private.consultation_piece_workspace_proven_v2() fixa o md5 do código e a
-- linguagem desta função; ela é atualizada aqui para a nova definição. Sem isso as
-- consultas continuariam corretas, porém no caminho lento (checagem por linha).
-- private.ws_requested_sector() fixa o md5 da definição antiga e, ao não reconhecê-la,
-- usa o ramo equivalente já existente (ator ativo + sector_can_read do setor pedido).
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  fn regprocedure := 'private.sector_can_read(uuid)'::regprocedure;
  proof regprocedure := 'private.consultation_piece_workspace_proven_v2()'::regprocedure;
  old_src_md5 text;
  new_src_md5 text;
  before_acl text;
  d text;
  old_tuple text;
  new_tuple text;
BEGIN
  IF (SELECT l.lanname FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=fn)='plpgsql' THEN
    RETURN; -- já aplicada
  END IF;
  SELECT md5(prosrc), proacl::text INTO old_src_md5, before_acl FROM pg_proc WHERE oid=fn;
  IF old_src_md5 <> 'c7d62a202e7d73cb408fe3380ceb2699' THEN
    RAISE EXCEPTION 'SECTOR_CAN_READ_SOURCE_CHANGED';
  END IF;
  old_tuple := '(''private.sector_can_read(uuid)'',''c7d62a202e7d73cb408fe3380ceb2699'',''postgres'',true,''s'',ARRAY[''search_path=pg_catalog'']::text[],''{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'',''sql'')';
  d := pg_get_functiondef(proof);
  IF (length(d) - length(replace(d, old_tuple, ''))) / length(old_tuple) <> 1 THEN
    RAISE EXCEPTION 'CONSULTATION_PROOF_SOURCE_CHANGED';
  END IF;

  CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid)
   RETURNS boolean
   LANGUAGE plpgsql
   STABLE SECURITY DEFINER
   SET search_path TO 'pg_catalog'
  AS $body$
DECLARE actor_id uuid; actor_active boolean; actor_role text;
BEGIN
  -- Mesma regra da versão SQL anterior; em PL/pgSQL o plano fica em cache na sessão.
  SELECT p.id,p.active,p.role INTO actor_id,actor_active,actor_role
  FROM public.profiles p WHERE p.id=private.file_job_actor_v1();
  IF actor_id IS NULL THEN RETURN false; END IF;
  IF actor_active IS TRUE AND actor_role='admin' THEN RETURN true; END IF;
  IF actor_active IS NOT TRUE THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.sector_profiles grant_row
    JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
    WHERE grant_row.profile_id=actor_id AND s.id=p_sector_id
  );
END;
$body$;

  IF (SELECT proacl::text FROM pg_proc WHERE oid=fn) IS DISTINCT FROM before_acl THEN
    RAISE EXCEPTION 'SECTOR_CAN_READ_ACL_CHANGED';
  END IF;
  SELECT md5(prosrc) INTO new_src_md5 FROM pg_proc WHERE oid=fn;
  new_tuple := replace(replace(old_tuple, 'c7d62a202e7d73cb408fe3380ceb2699', new_src_md5), '''sql'')', '''plpgsql'')');
  EXECUTE replace(d, old_tuple, new_tuple);
END
$migration$;
