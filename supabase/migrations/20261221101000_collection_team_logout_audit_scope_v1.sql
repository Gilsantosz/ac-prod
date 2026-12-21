-- Sair de uma sessão de EQUIPE falhava no servidor e deixava a equipe "em uso"
-- (teste de usabilidade de 20/12/2026: o erro 403 esporádico da observação O-02).
--
-- Sintoma: no posto, "Trocar operador / equipe" limpava a tela, mas a chamada
-- logout_operator_session voltava 403 (42501 WORKSPACE_WRITE_DENIED) e nada era gravado:
-- a sessão e a equipe continuavam abertas. Quem era da equipe não conseguia entrar em outro
-- posto ("está numa equipe em uso em outro posto") até outro login no mesmo aparelho, o fim
-- da sessão ou, depois de 20261220171000, 15 minutos sem sinal. No banco de teste, nenhuma
-- das 57 equipes já abertas terminou por "user_logout". Sessão individual não era afetada.
--
-- Causa: a tela manda logout_operator_session sem o setor selecionado, de propósito (é uma
-- chamada de controle, precisa funcionar durante a troca de setor). Ao encerrar a sessão, o
-- gatilho abaixo grava uma linha em system_audit_logs; sem setor no pedido e sem como deduzir
-- o setor dessa linha, a trava de setor (private.ws_guard_write) recusa o INSERT para quem não
-- é administrador, e a recusa desfaz a saída inteira.
--
-- Correção: quando o pedido chega sem setor, o registro de auditoria herda o setor da própria
-- equipe (ou da sessão, ou da célula do posto) antes de ser gravado; a trava continua
-- conferindo se quem pede enxerga esse setor. Se mesmo assim a auditoria for recusada, o fim
-- da equipe é mantido (ele já está em collection_work_teams) e a recusa vai para o log do
-- servidor: a falta de um registro de auditoria não pode prender a equipe.
-- Com setor no pedido nada muda.

DO $$
DECLARE source text := pg_get_functiondef('private.sync_collection_team_session_v1()'::regprocedure);
BEGIN
  IF position('collection_team_audit_skipped' IN source) > 0 THEN
    RAISE NOTICE 'sync_collection_team_session_v1 já está corrigida; a definição será regravada igual.';
  ELSIF md5(source) <> '3105346df758e416b5835ee09f55338e' THEN
    RAISE EXCEPTION 'COLLECTION_TEAM_SYNC_DRIFT: a definição atual difere da esperada; revise antes de aplicar.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.sync_collection_team_session_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 v_team record;
 v_audit_id uuid;
 v_sector uuid;
BEGIN
 UPDATE public.collection_work_teams SET
  cell_id=NEW.cell_id,machine_id=NEW.machine_id,cell_name=NEW.cell_name_snapshot,machine_name=NEW.machine_name_snapshot,
  expires_at=NEW.expires_at,ended_at=coalesce(NEW.revoked_at,NEW.ended_at),
  end_reason=CASE WHEN NEW.revoked_at IS NOT NULL THEN 'revoked' ELSE NEW.end_reason END
 WHERE operator_session_id=NEW.id;
 IF FOUND AND (OLD.cell_id IS DISTINCT FROM NEW.cell_id OR OLD.machine_id IS DISTINCT FROM NEW.machine_id
    OR OLD.ended_at IS DISTINCT FROM NEW.ended_at OR OLD.revoked_at IS DISTINCT FROM NEW.revoked_at) THEN
   FOR v_team IN SELECT t.id,t.member_ids,t.ended_at,t.end_reason
       FROM sector_workspace.collection_work_teams t WHERE t.operator_session_id=NEW.id LOOP
     v_audit_id:=gen_random_uuid();
     BEGIN
       -- Pedido sem setor (sair da sessão é chamada de controle): o registro herda o setor da equipe.
       IF private.ws_requested_sector() IS NULL THEN
         v_sector:=coalesce(
           (SELECT o.sector_id FROM private.ws_ownership o WHERE o.relation_name='collection_work_teams' AND o.resource_id=v_team.id::text),
           (SELECT o.sector_id FROM private.ws_ownership o WHERE o.relation_name='operator_sessions' AND o.resource_id=NEW.id::text),
           (SELECT min(sc.sector_id::text)::uuid FROM public.sector_cells sc WHERE sc.cell_id=NEW.cell_id HAVING count(DISTINCT sc.sector_id)=1));
         IF v_sector IS NOT NULL THEN
           INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
           VALUES('system_audit_logs',v_audit_id::text,v_sector,'lineage') ON CONFLICT DO NOTHING;
         END IF;
       END IF;
       INSERT INTO public.system_audit_logs(id,user_id,action,entity,entity_id,session_id,success,metadata)
       VALUES(v_audit_id,NEW.auth_user_id,'collection_team_context_or_end','collection_work_teams',v_team.id::text,NEW.id::text,true,
         jsonb_build_object('member_ids',v_team.member_ids,'cell_id',NEW.cell_id,'machine_id',NEW.machine_id,'ended_at',v_team.ended_at,'end_reason',v_team.end_reason));
     EXCEPTION WHEN insufficient_privilege THEN
       -- O fim da equipe já está gravado em collection_work_teams; a auditoria recusada não prende a equipe.
       RAISE LOG 'collection_team_audit_skipped session=% team=% (%)', NEW.id, v_team.id, SQLERRM;
     END;
   END LOOP;
 END IF;
 RETURN NEW;
END;
$function$;
