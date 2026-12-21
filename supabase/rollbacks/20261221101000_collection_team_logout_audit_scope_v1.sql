-- Desfaz 20261221101000_collection_team_logout_audit_scope_v1.sql: o gatilho volta a gravar a
-- auditoria do fim da equipe sem herdar o setor (sair de uma sessão de equipe volta a falhar
-- com 403 para quem não é administrador).
CREATE OR REPLACE FUNCTION private.sync_collection_team_session_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 UPDATE public.collection_work_teams SET
  cell_id=NEW.cell_id,machine_id=NEW.machine_id,cell_name=NEW.cell_name_snapshot,machine_name=NEW.machine_name_snapshot,
  expires_at=NEW.expires_at,ended_at=coalesce(NEW.revoked_at,NEW.ended_at),
  end_reason=CASE WHEN NEW.revoked_at IS NOT NULL THEN 'revoked' ELSE NEW.end_reason END
 WHERE operator_session_id=NEW.id;
 IF FOUND AND (OLD.cell_id IS DISTINCT FROM NEW.cell_id OR OLD.machine_id IS DISTINCT FROM NEW.machine_id
    OR OLD.ended_at IS DISTINCT FROM NEW.ended_at OR OLD.revoked_at IS DISTINCT FROM NEW.revoked_at) THEN
   INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,session_id,success,metadata)
   SELECT NEW.auth_user_id,'collection_team_context_or_end','collection_work_teams',t.id::text,NEW.id::text,true,
     jsonb_build_object('member_ids',t.member_ids,'cell_id',NEW.cell_id,'machine_id',NEW.machine_id,'ended_at',t.ended_at,'end_reason',t.end_reason)
   FROM sector_workspace.collection_work_teams t WHERE t.operator_session_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$function$;
