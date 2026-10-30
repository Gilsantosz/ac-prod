CREATE OR REPLACE FUNCTION private.validate_replacement_operator_session_v2(p_session_token text, p_device_id text, p_require_context boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_session public.operator_sessions%rowtype;
  v_operator public.operators%rowtype;
  v_cell public.cells%rowtype;
  v_machine public.production_machines%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'reason_code', 'AUTH_REQUIRED', 'message', 'Autenticacao do sistema expirada.');
  end if;

  select session_row.*
  into v_session
  from sector_workspace.operator_sessions session_row
  where session_row.token_hash = encode(extensions.digest(coalesce(p_session_token, ''), 'sha256'), 'hex')
    and session_row.auth_user_id = auth.uid()
    and session_row.device_id = btrim(coalesce(p_device_id, ''))
  order by session_row.started_at desc
  limit 1;

  if v_session.id is null then
    return jsonb_build_object('success', false, 'reason_code', 'SESSION_INVALID', 'message', 'Sessao operacional nao localizada para este dispositivo.');
  end if;

  select operator_row.*
  into v_operator
  from sector_workspace.operators operator_row
  where operator_row.id = v_session.operator_id;

  if v_operator.id is null
     or v_operator.active is not true
     or coalesce(v_operator.login_enabled, true) is not true
     or v_operator.replacement_enabled is not true then
    return jsonb_build_object(
      'success', false,
      'reason_code', 'REPLACEMENT_ACCESS_DENIED',
      'message', 'Colaborador sem liberacao para realizar baixas de reposicao.'
    );
  end if;

  if p_require_context is not true then
    return jsonb_build_object('success', true, 'operator_id', v_operator.id);
  end if;

  if v_session.cell_id is null then
    return jsonb_build_object('success', false, 'reason_code', 'CONTEXT_REQUIRED', 'message', 'Selecione a celula e o posto de reposicao.');
  end if;

  select cell.* into v_cell
  from sector_workspace.cells cell
  where cell.id = v_session.cell_id and cell.active is true;

  if v_cell.id is null or not exists (
    select 1
    from sector_workspace.operator_cell_assignments assignment
    where assignment.operator_id = v_operator.id
      and assignment.cell_id = v_session.cell_id
      and assignment.active is true
      and assignment.valid_from <= v_now
      and (assignment.valid_until is null or assignment.valid_until > v_now)
  ) then
    return jsonb_build_object('success', false, 'reason_code', 'OPERATOR_UNAUTHORIZED', 'message', 'Colaborador nao autorizado para esta celula.');
  end if;

  if v_session.machine_id is not null then
    select machine.* into v_machine
    from sector_workspace.production_machines machine
    where machine.id = v_session.machine_id;

    if v_machine.id is null
       or v_machine.active is not true
       or v_machine.allows_replacement is not true
       or lower(btrim(v_machine.cell_name)) <> lower(btrim(v_cell.name)) then
      return jsonb_build_object('success', false, 'reason_code', 'MACHINE_UNAUTHORIZED', 'message', 'Posto inativo ou nao habilitado para reposicao nesta celula.');
    end if;

    if exists (
      select 1
      from sector_workspace.operator_machine_assignments assignment
      where assignment.operator_id = v_operator.id
        and assignment.active is true
        and assignment.valid_from <= v_now
        and (assignment.valid_until is null or assignment.valid_until > v_now)
    ) and not exists (
      select 1
      from sector_workspace.operator_machine_assignments assignment
      where assignment.operator_id = v_operator.id
        and assignment.machine_id = v_session.machine_id
        and assignment.active is true
        and assignment.valid_from <= v_now
        and (assignment.valid_until is null or assignment.valid_until > v_now)
    ) then
      return jsonb_build_object('success', false, 'reason_code', 'OPERATOR_UNAUTHORIZED', 'message', 'Colaborador nao autorizado para este posto.');
    end if;
  end if;

  return jsonb_build_object(
    'success', true,
    'operator_id', v_operator.id,
    'cell_id', v_session.cell_id,
    'machine_id', v_session.machine_id
  );
end;
$function$

