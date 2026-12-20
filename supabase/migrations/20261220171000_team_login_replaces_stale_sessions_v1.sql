-- Equipe presa depois que o tablet trava (teste de usabilidade de 20/12/2026, P-13).
--
-- Sintoma: se o aparelho do posto trava, descarrega ou fecha sem "Trocar operador / equipe",
-- a sessão do posto fica aberta no servidor até o fim do turno + 30 min. Nesse tempo:
--   * a nova equipe é recusada: "Um integrante já tem sessão ativa. Encerre a sessão anterior
--     antes de formar a equipe." (operator_team_login_v1, TEAM_MEMBER_BUSY);
--   * quem era integrante não entra nem sozinho nem como líder: "Este operador já participa de
--     outra equipe ativa. Encerre a sessão anterior." (gatilho guard_collection_team_session_v1);
--   * a tela não oferece como encerrar a sessão anterior (só desativando o colaborador).
--
-- Correção: uma sessão SEM SINAL há mais de 15 minutos é encerrada (motivo
-- 'replaced_stale_session') quando um dos seus operadores entra de novo com a própria matrícula.
-- O posto envia sinal a cada 5 minutos (heartbeat), então 15 minutos são três sinais perdidos:
-- o aparelho travou, desligou ou fechou. Ao encerrar a sessão do líder, o gatilho
-- sync_collection_team_session_v1 encerra a equipe dela.
--   * no login individual (e no do líder), o gatilho libera, depois da matrícula conferida, as
--     sessões sem sinal desse operador e as equipes sem sinal de que ele faz parte;
--   * no login de equipe, depois da matrícula de CADA integrante conferida, o mesmo vale para
--     todos os integrantes.
--
-- A regra de 20260928035150_collection_work_teams continua valendo para quem está em uso: se a
-- outra sessão deu sinal nos últimos 15 minutos, o integrante não entra numa segunda equipe.
-- Só as mensagens desse caso passam a explicar o que fazer.
--
-- As leituras que ficaram na fila do aparelho antigo continuam aceitas: a ingestão em modo
-- offline_replay aceita capturas anteriores ao ended_at até o sync_grace_until da sessão.
--
-- Só os trechos abaixo mudam nas duas funções; o restante é preservado. Se alguma função
-- instalada não tiver exatamente os trechos esperados, nada é alterado.

DO $migracao$
DECLARE
  guarda constant regprocedure := 'private.guard_collection_team_session_v1()'::regprocedure;
  login constant regprocedure := 'public.operator_team_login_v1(text,text,text,jsonb)'::regprocedure;
  fonte_guarda text := pg_get_functiondef(guarda);
  fonte_login text := pg_get_functiondef(login);

  trava constant text := E' PERFORM pg_advisory_xact_lock(hashtextextended(''acprod:collection-team-login:v1'',0));\n'
    || E' IF EXISTS(SELECT 1 FROM sector_workspace.collection_work_teams t\n'
    || E'    WHERE t.operator_session_id<>NEW.id AND NEW.operator_id=ANY(t.member_ids)';
  trava_nova constant text := E' PERFORM pg_advisory_xact_lock(hashtextextended(''acprod:collection-team-login:v1'',0));\n'
    || E' -- Nova sessão (matrícula já conferida): libera as sessões e equipes deste operador sem sinal há\n'
    || E' -- mais de 15 min (aparelho que travou, desligou ou fechou sem "Trocar operador").\n'
    || E' IF TG_OP=''INSERT'' THEN PERFORM private.release_stale_collection_sessions_v1(ARRAY[NEW.operator_id],NEW.id); END IF;\n'
    || E' IF EXISTS(SELECT 1 FROM sector_workspace.collection_work_teams t\n'
    || E'    WHERE t.operator_session_id<>NEW.id AND NEW.operator_id=ANY(t.member_ids)';
  aviso_guarda constant text := E'''Este operador já participa de outra equipe ativa. Encerre a sessão anterior.''';
  aviso_guarda_novo constant text := E'''Este operador está numa equipe em uso em outro posto. Se aquele aparelho travou ou desligou, '
    || E'tente de novo em até 15 minutos: a sessão sem sinal é liberada sozinha.''';

  verificacao constant text := E'   IF EXISTS(SELECT 1 FROM sector_workspace.operator_sessions other WHERE other.id<>s.id AND other.operator_id=ANY(ids)\n'
    || E'      AND other.ended_at IS NULL AND other.revoked_at IS NULL AND other.expires_at>clock_timestamp())\n'
    || E'      OR EXISTS(SELECT 1 FROM sector_workspace.collection_work_teams t WHERE t.operator_session_id<>s.id AND t.member_ids&&ids\n'
    || E'        AND t.ended_at IS NULL AND t.expires_at>clock_timestamp()) THEN\n'
    || E'     RAISE EXCEPTION ''TEAM_MEMBER_BUSY'' USING ERRCODE=''P0001'';\n'
    || E'   END IF;';
  liberacao constant text := E'   -- Matrículas já conferidas: libera sessões e equipes destes integrantes sem sinal há mais de\n'
    || E'   -- 15 min. Quem deu sinal há menos tempo continua bloqueando (TEAM_MEMBER_BUSY).\n'
    || E'   PERFORM private.release_stale_collection_sessions_v1(ids,s.id);\n';
  aviso_login constant text := E'''Um integrante já tem sessão ativa. Encerre a sessão anterior antes de formar a equipe.''';
  aviso_login_novo constant text := E'''Um integrante está em outro posto em uso agora. Se aquele aparelho travou ou desligou, '
    || E'tente de novo em até 15 minutos: a sessão sem sinal é liberada sozinha.''';
BEGIN
  IF position(trava IN fonte_guarda) = 0 OR position(aviso_guarda IN fonte_guarda) = 0 THEN
    RAISE EXCEPTION 'TEAM_LOGIN_DRIFT: guard_collection_team_session_v1 não tem os trechos esperados; revise antes de aplicar.';
  END IF;
  IF position(verificacao IN fonte_login) = 0 OR position(aviso_login IN fonte_login) = 0 THEN
    RAISE EXCEPTION 'TEAM_LOGIN_DRIFT: operator_team_login_v1 não tem os trechos TEAM_MEMBER_BUSY esperados; revise antes de aplicar.';
  END IF;
  -- Tudo abaixo só roda depois das duas conferências: ou muda tudo, ou nada.
  EXECUTE $helper$CREATE OR REPLACE FUNCTION private.release_stale_collection_sessions_v1(p_operator_ids uuid[], p_keep_session_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE released integer;
BEGIN
  UPDATE public.operator_sessions o SET ended_at=clock_timestamp(), end_reason='replaced_stale_session'
   WHERE o.id IN (SELECT x.id FROM sector_workspace.operator_sessions x
     WHERE x.id IS DISTINCT FROM p_keep_session_id
       AND x.ended_at IS NULL AND x.revoked_at IS NULL AND x.expires_at>clock_timestamp()
       AND coalesce(x.last_seen_at,x.started_at)<clock_timestamp()-interval '15 minutes'
       AND (x.operator_id=ANY(p_operator_ids) OR EXISTS(SELECT 1 FROM sector_workspace.collection_work_teams w
         WHERE w.operator_session_id=x.id AND w.member_ids&&p_operator_ids AND w.ended_at IS NULL)));
  GET DIAGNOSTICS released=ROW_COUNT;
  RETURN released;
END;
$function$$helper$;
  REVOKE ALL ON FUNCTION private.release_stale_collection_sessions_v1(uuid[], uuid) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION private.release_stale_collection_sessions_v1(uuid[], uuid) TO service_role;
  COMMENT ON FUNCTION private.release_stale_collection_sessions_v1(uuid[], uuid) IS
    'Encerra sessões operacionais (e as equipes delas) sem sinal há mais de 15 min dos operadores informados. Chamada pelo login (gatilho) e pelo login de equipe, depois da matrícula conferida.';
  EXECUTE replace(replace(fonte_guarda, trava, trava_nova), aviso_guarda, aviso_guarda_novo);
  EXECUTE replace(replace(fonte_login, verificacao, liberacao || verificacao), aviso_login, aviso_login_novo);
END $migracao$;
