-- Retorno do afastamento lançado pelo relatório manual, direto na página Ausências.
--
-- O afastamento que nasce no relatório manual aparecia na página Ausências só com o
-- atalho "Abrir relatório de origem". Para informar ou corrigir a data de retorno era
-- preciso abrir o relatório de um dia, mexer no cartão e salvar o relatório inteiro; se
-- isso não fosse salvo, o cadastro seguia sem data.
--
-- public.manual_report_leave_return_v1 grava a data de retorno no próprio registro do
-- afastamento (private.manual_daily_report_absences), com a permissão de RH do setor
-- (manage_hr_records), conferência de revisão e trilha de auditoria. Não mexe em
-- relatório salvo: as mensagens automáticas e os relatórios novos já leem o cadastro.
-- p_ended_on nulo tira a data (afastamento volta a ficar sem retorno informado).
-- Revertível por supabase/rollbacks/20261223050000_manual_leave_return_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.manual_report_leave_return_v1(p_id uuid,p_ended_on date,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); permissions jsonb; leave private.manual_daily_report_absences;
BEGIN
 IF actor IS NULL OR s IS NULL THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 permissions:=private.hr_permissions(s);
 IF NOT coalesce((permissions->>'manage_hr_records')::boolean,false) THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 SELECT a.* INTO leave FROM private.manual_daily_report_absences a WHERE a.id=p_id AND a.sector_id=s FOR UPDATE;
 IF NOT FOUND OR leave.body->>'type' IS DISTINCT FROM 'afastamento' OR leave.body->>'cancelled'='true' THEN
  RAISE EXCEPTION 'MANUAL_LEAVE_NOT_FOUND' USING ERRCODE='P0002';
 END IF;
 IF p_revision IS DISTINCT FROM leave.revision THEN RAISE EXCEPTION 'MANUAL_REPORT_STALE' USING ERRCODE='40001'; END IF;
 IF p_ended_on IS NOT NULL AND p_ended_on<leave.started_on THEN RAISE EXCEPTION 'MANUAL_LEAVE_RETURN_INVALID' USING ERRCODE='22023'; END IF;
 IF p_ended_on IS NOT DISTINCT FROM leave.ended_on THEN
  RETURN jsonb_build_object('id',leave.id,'ended_on',leave.ended_on,'revision',leave.revision,'changed',false);
 END IF;
 UPDATE private.manual_daily_report_absences a
  SET ended_on=p_ended_on,body=a.body||jsonb_build_object('ended_on',p_ended_on,'revision',a.revision+1),revision=a.revision+1
  WHERE a.id=p_id RETURNING a.* INTO leave;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(actor,'manual_report.leave_return_set','manual_daily_report_absences',leave.id::text,
  jsonb_build_object('sector_id',s,'ended_on',p_ended_on,'revision',leave.revision),true);
 RETURN jsonb_build_object('id',leave.id,'ended_on',leave.ended_on,'revision',leave.revision,'changed',true);
END $$;
REVOKE ALL ON FUNCTION public.manual_report_leave_return_v1(uuid,date,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.manual_report_leave_return_v1(uuid,date,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
