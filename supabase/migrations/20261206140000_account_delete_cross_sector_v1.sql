-- Excluir contas quando o administrador precisar.
--
-- 1) O site sempre envia o setor ativo (x-client-info). A limpeza do histórico
--    da conta (execuções e entregas de relatórios sem setor dono) caía na trava
--    de escrita por setor e a exclusão voltava 403 WORKSPACE_WRITE_DENIED. A
--    limpeza e a exclusão agora rodam sem o setor do pedido; as verificações de
--    administrador continuam iguais e o cabeçalho é restaurado no fim.
-- 2) Conta com histórico (fotos de peças, RH, leituras, lotes encerrados) era
--    barrada, e apagar esse histórico em massa estourava o tempo limite (ensaio
--    no banco real: 115 s para uma conta com 23 mil fotos). Como já acontece com
--    operadores (20261108030000), essa conta agora é arquivada: o acesso acaba,
--    o e-mail fica livre para um novo cadastro, ela some da lista de Contas e o
--    histórico continua com o nome dela. Conta sem histórico é apagada de vez.
-- Continuam proibidos: excluir a própria conta e o último administrador ativo.
BEGIN;
SET LOCAL lock_timeout='5s';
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

-- Marca da conta arquivada: a lista de Contas esconde; o histórico continua lendo o nome.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
COMMENT ON COLUMN public.profiles.deleted_at IS 'Conta excluída pelo administrador e mantida só para o histórico (sem acesso; e-mail liberado).';

CREATE OR REPLACE FUNCTION public.delete_user_from_auth(target_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_admin uuid := auth.uid();
  v_target_role text;
  v_target_active boolean;
  v_target_name text;
  v_headers text;
  v_fk record;
  v_found boolean;
  v_history boolean := false;
  v_archive_email text;
  v_has_phone boolean := false;
  v_role text;
begin
  if v_admin is null or public.get_my_role() <> 'admin' then
    raise exception 'Apenas administradores ativos podem excluir usuários do sistema.'
      using errcode = '42501';
  end if;

  if target_user_id = v_admin then
    raise exception 'Não é permitido excluir a própria conta administrativa.'
      using errcode = '42501';
  end if;

  select role, active, name
    into v_target_role, v_target_active, v_target_name
    from public.profiles
   where id = target_user_id and deleted_at is null
   for update;

  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  if v_target_role = 'admin'
     and v_target_active is true
     and (
       select count(*)
         from public.profiles
        where role = 'admin' and active is true and deleted_at is null
     ) <= 1 then
    raise exception 'O sistema deve manter ao menos um administrador ativo.'
      using errcode = '42501';
  end if;

  -- A conta não pertence a um setor: o histórico dela é tratado sem o setor do pedido.
  v_headers := current_setting('request.headers', true);
  perform set_config('request.headers', '{}', true);

  -- Relatórios: a pessoa sai das listas de envio; o histórico de entregas continua igual.
  delete from public.report_schedule_recipients where profile_id = target_user_id;
  delete from public.email_recipient_group_members where profile_id = target_user_id;
  update public.report_schedules s
     set recipient_profile_ids = array_remove(s.recipient_profile_ids, target_user_id)
   where target_user_id = any(s.recipient_profile_ids)
     and (cardinality(array_remove(s.recipient_profile_ids, target_user_id)) > 0
       or cardinality(s.recipient_contact_ids) > 0
       or s.telegram_destination_id is not null
       or exists(select 1 from public.email_recipient_group_members m where m.group_id = any(s.recipient_group_ids)));
  -- Envio que era só para ela fica pausado.
  update public.report_schedules s set enabled = false
   where target_user_id = any(s.recipient_profile_ids) and s.enabled;
  -- Telegram pessoal: convites e a conexão da pessoa deixam de existir
  -- (envios agendados só apontam para grupos, nunca para a conexão de uma pessoa).
  delete from private.telegram_report_links where profile_id = target_user_id;
  with removed as (
    delete from public.telegram_destinations t
     where t.profile_id = target_user_id
       and not exists(select 1 from public.report_schedules s where s.telegram_destination_id = t.id)
    returning t.id)
  delete from private.ws_ownership w using removed r
   where w.relation_name = 'telegram_destinations' and w.resource_id = r.id::text;
  -- Envios de WhatsApp que ela criou continuam, agora em nome de quem excluiu.
  update private.whatsapp_report_schedules
     set actor_id = v_admin, version = version + 1, updated_at = now()
   where actor_id = target_user_id and deleted_at is null;

  -- Ainda há registros com a autoria dela? Então a conta é arquivada, não apagada.
  for v_fk in
    select c.conrelid::regclass::text as tbl, a.attname::text as col, c.conrelid = 'public.profiles'::regclass as self
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and cardinality(c.conkey) = 1
       and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
       and c.confdeltype <> 'c'
  loop
    execute format('select exists(select 1 from %s where %I = $1%s)', v_fk.tbl, v_fk.col,
                   case when v_fk.self then ' and id <> $1' else '' end)
      into v_found using target_user_id;
    if v_found then
      v_history := true;
      exit;
    end if;
  end loop;

  if not v_history then
    begin
      delete from auth.users where id = target_user_id;
    exception when others then
      -- Alguma trava do sistema impediu apagar: arquiva do mesmo jeito.
      v_history := true;
    end;
  end if;

  if v_history then
    -- Acesso encerrado e e-mail liberado para um novo cadastro; o nome fica no histórico.
    v_archive_email := 'conta-excluida+' || replace(target_user_id::text, '-', '') || '@leoflow.invalid';
    update public.profiles
       set active = false,
           deleted_at = clock_timestamp(),
           email = v_archive_email,
           report_email = null,
           report_delivery_enabled = false
     where id = target_user_id
    returning report_phone is not null into v_has_phone;
    -- O celular só muda pelo serviço de relatórios (a trava desfaz convites e
    -- conexões junto). Aqui, já conferido o administrador, só esta linha roda
    -- como serviço para o número também sair; o papel do pedido volta em seguida.
    if v_has_phone then
      v_role := current_setting('request.jwt.claim.role', true);
      perform set_config('request.jwt.claim.role', 'service_role', true);
      update public.profiles set report_phone = null where id = target_user_id;
      perform set_config('request.jwt.claim.role', coalesce(v_role, ''), true);
    end if;
    update auth.users
       set email = v_archive_email,
           phone = null,
           encrypted_password = '',
           banned_until = '2999-12-31 00:00:00+00',
           confirmation_token = '',
           recovery_token = '',
           raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'email',
           updated_at = now()
     where id = target_user_id;
    delete from auth.sessions where user_id = target_user_id;
    delete from auth.refresh_tokens where user_id = target_user_id::text;
    delete from auth.identities where user_id = target_user_id;
    delete from auth.mfa_factors where user_id = target_user_id;
  end if;

  insert into public.system_audit_logs(user_id, action, entity, entity_id, entity_label, metadata, success)
  values (v_admin, 'delete', 'user', target_user_id::text, v_target_name,
          jsonb_build_object('mode', case when v_history then 'archive' else 'delete' end, 'role', v_target_role), true);

  perform set_config('request.headers', coalesce(v_headers, '{}'), true);
end;
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
