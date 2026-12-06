-- Excluir uma conta é uma operação global do administrador, não de um setor.
-- O site sempre envia o setor ativo (x-client-info); a limpeza do histórico
-- da conta (execuções e entregas de relatórios sem setor dono) caía na trava
-- de escrita por setor e a exclusão voltava 403 WORKSPACE_WRITE_DENIED.
-- As verificações de administrador continuam iguais e rodam com o setor do
-- pedido; só a limpeza e a exclusão rodam sem ele (mesmo padrão de
-- private.report_phone_write_guard), e o cabeçalho é restaurado no fim.
-- Quando a conta ainda tem registros que não podem ficar sem dono (ex.: fotos
-- de peças enviadas), a mensagem diz o motivo e sugere deixar a conta inativa.
BEGIN;
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.delete_user_from_auth(uuid)'::regprocedure)<>'122d95b55f548306568826cc297a5ffc'
 THEN RAISE EXCEPTION 'ACCOUNT_DELETE_SOURCE_DRIFT'; END IF;
END $guard$;

-- A definição anterior fica guardada para o rollback (que a recria igual).
CREATE TABLE IF NOT EXISTS private.account_delete_rollback_v1(
 identity text PRIMARY KEY,
 definition text NOT NULL,
 saved_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON private.account_delete_rollback_v1 FROM PUBLIC,anon,authenticated;
INSERT INTO private.account_delete_rollback_v1(identity,definition)
VALUES('public.delete_user_from_auth(uuid)',pg_get_functiondef('public.delete_user_from_auth(uuid)'::regprocedure))
ON CONFLICT(identity) DO NOTHING;

CREATE OR REPLACE FUNCTION public.delete_user_from_auth(target_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_target_role text;
  v_target_active boolean;
  v_headers text;
  v_constraint text;
  v_table text;
  v_label text;
  v_state text;
  v_message text;
begin
  if auth.uid() is null or public.get_my_role() <> 'admin' then
    raise exception 'Apenas administradores ativos podem excluir usuários do sistema.'
      using errcode = '42501';
  end if;

  if target_user_id = auth.uid() then
    raise exception 'Não é permitido excluir a própria conta administrativa.'
      using errcode = '42501';
  end if;

  select role, active
    into v_target_role, v_target_active
    from public.profiles
   where id = target_user_id
   for update;

  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  if v_target_role = 'admin'
     and v_target_active is true
     and (
       select count(*)
         from public.profiles
        where role = 'admin' and active is true
     ) <= 1 then
    raise exception 'O sistema deve manter ao menos um administrador ativo.'
      using errcode = '42501';
  end if;

  -- A conta não pertence a um setor: limpar o histórico dela sem o setor do pedido.
  v_headers := current_setting('request.headers', true);
  perform set_config('request.headers', '{}', true);

  delete from public.report_schedule_recipients where profile_id = target_user_id;
  delete from public.email_recipient_group_members where profile_id = target_user_id;
  update public.alert_logs set created_by = null where created_by = target_user_id;
  update public.alert_logs set resolved_by = null where resolved_by = target_user_id;
  update public.report_schedule_runs set requested_by = null where requested_by = target_user_id;
  update public.report_deliveries set profile_id = null where profile_id = target_user_id;

  begin
    delete from auth.users where id = target_user_id;
  exception when foreign_key_violation then
    get stacked diagnostics v_constraint = constraint_name;
    select c.conrelid::regclass::text into v_table
      from pg_constraint c
     where c.contype = 'f' and c.conname = v_constraint
       and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
     limit 1;
    v_label := case v_table
      when 'pcp_piece_images' then 'fotos de peças enviadas por ela'
      when 'hr_employees' then 'um cadastro de funcionário no RH'
      when 'private.hr_employee_supervisors' then 'funcionários que ela supervisiona no RH'
      when 'production_entries' then 'apontamentos de produção'
      when 'occurrences' then 'ocorrências registradas'
      when 'report_contacts' then 'contatos de relatório cadastrados por ela'
      when 'private.whatsapp_report_schedules' then 'agendamentos de WhatsApp criados por ela'
      when 'sectors' then 'setores criados por ela'
      when 'telegram_destinations' then 'uma conexão do Telegram'
      else 'registros do sistema (' || coalesce(v_table, v_constraint, 'desconhecido') || ')'
    end;
    raise exception 'Esta conta não pode ser excluída porque está ligada a %. Para tirar o acesso, edite a conta e deixe-a inativa.', v_label
      using errcode = 'P0001', detail = 'ACCOUNT_HAS_LINKED_RECORDS';
  when others then
    -- Outras travas do sistema (ex.: lote de produção encerrado) também impedem
    -- a exclusão; a mensagem original vai em hint para quem investigar.
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    v_label := case when v_state = '55000' then 'lotes de produção já encerrados'
                    else 'registros que o sistema protege' end;
    raise exception 'Esta conta não pode ser excluída porque está ligada a %. Para tirar o acesso, edite a conta e deixe-a inativa.', v_label
      using errcode = 'P0001', detail = 'ACCOUNT_HAS_PROTECTED_RECORDS', hint = left(v_state || ': ' || coalesce(v_message, ''), 300);
  end;

  perform set_config('request.headers', coalesce(v_headers, '{}'), true);
end;
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
