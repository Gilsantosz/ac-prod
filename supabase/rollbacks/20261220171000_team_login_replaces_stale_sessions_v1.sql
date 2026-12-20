-- Desfaz 20261220171000_team_login_replaces_stale_sessions_v1: o login volta a recusar a equipe
-- e o integrante enquanto a sessão antiga não vencer (o P-13 volta), com as mensagens antigas,
-- e a função de liberação é removida. Só desfaz se encontrar exatamente o que a migração colocou.
DO $rollback$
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
  IF position(trava_nova IN fonte_guarda) = 0 OR position(aviso_guarda_novo IN fonte_guarda) = 0
     OR position(liberacao || verificacao IN fonte_login) = 0 OR position(aviso_login_novo IN fonte_login) = 0 THEN
    RAISE EXCEPTION 'TEAM_LOGIN_ROLLBACK_DRIFT: as funções não têm os trechos da migração 20261220171000; revise antes de desfazer.';
  END IF;
  EXECUTE replace(replace(fonte_guarda, trava_nova, trava), aviso_guarda_novo, aviso_guarda);
  EXECUTE replace(replace(fonte_login, liberacao || verificacao, verificacao), aviso_login_novo, aviso_login);
  DROP FUNCTION private.release_stale_collection_sessions_v1(uuid[], uuid);
END $rollback$;
