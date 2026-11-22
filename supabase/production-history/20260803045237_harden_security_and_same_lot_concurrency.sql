-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260803045237 / nome harden_security_and_same_lot_concurrency. Registro histórico: NÃO reaplicar.

-- AC.Prod — P0 de segurança e concorrência no mesmo lote.
--
-- Estratégia:
--   * menor privilégio para tabelas/RPCs expostas pela Data API;
--   * autorização explícita antes de funções SECURITY DEFINER administrativas;
--   * segredos de pg_cron retirados do texto dos jobs e guardados no Vault;
--   * atualização incremental do lote, mantendo o lock da linha somente no
--     UPDATE atômico final (peças distintas do mesmo lote não são serializadas
--     durante as consultas de projeção).

begin;

-- Funções novas não devem nascer como endpoints públicos por acidente.
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Helpers de autorização (avaliados uma vez por statement nas policies).
-- ---------------------------------------------------------------------------

create or replace function public.can_manage_quality()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.profiles profile
    where profile.id = (select auth.uid())
      and coalesce(profile.active, true)
      and (
        profile.role in ('admin', 'manager', 'supervisor', 'quality_manager')
        or coalesce((profile.permissions ->> 'manage_quality')::boolean, false)
      )
  );
$$;

create or replace function public.can_manage_occurrences()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.profiles profile
    where profile.id = (select auth.uid())
      and coalesce(profile.active, true)
      and (
        profile.role in ('admin', 'manager', 'supervisor')
        or coalesce((profile.permissions ->> 'manage_occurrences')::boolean, false)
      )
  );
$$;

create or replace function public.can_register_production()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.profiles profile
    where profile.id = (select auth.uid())
      and coalesce(profile.active, true)
      and (
        profile.role in ('admin', 'manager', 'supervisor', 'operator')
        or coalesce((profile.permissions ->> 'register_production')::boolean, false)
        or coalesce((profile.permissions ->> 'manage_quality')::boolean, false)
      )
  );
$$;

revoke execute on function public.can_manage_quality() from public, anon;
revoke execute on function public.can_manage_occurrences() from public, anon;
revoke execute on function public.can_register_production() from public, anon;
grant execute on function public.can_manage_quality() to authenticated, service_role;
grant execute on function public.can_manage_occurrences() to authenticated, service_role;
grant execute on function public.can_register_production() to authenticated, service_role;

alter function public.can_manage_operators()
  set search_path = pg_catalog, public;

-- ---------------------------------------------------------------------------
-- 2. RLS comprovadamente ausente/permissiva.
-- ---------------------------------------------------------------------------

alter table public.workstation_operator_authorizations enable row level security;
revoke all on table public.workstation_operator_authorizations from anon;
grant select, insert, update, delete
  on table public.workstation_operator_authorizations to authenticated;

drop policy if exists workstation_operator_authorizations_read
  on public.workstation_operator_authorizations;
drop policy if exists workstation_operator_authorizations_manage
  on public.workstation_operator_authorizations;

create policy workstation_operator_authorizations_read
  on public.workstation_operator_authorizations
  for select to authenticated
  using ((select public.can_manage_operators()));

create policy workstation_operator_authorizations_manage
  on public.workstation_operator_authorizations
  for all to authenticated
  using ((select public.can_manage_operators()))
  with check ((select public.can_manage_operators()));

drop policy if exists quality_defect_catalog_manage
  on public.quality_defect_catalog;

create policy quality_defect_catalog_manage
  on public.quality_defect_catalog
  for all to authenticated
  using ((select public.can_manage_quality()))
  with check ((select public.can_manage_quality()));

-- Corrige os search_path mutáveis apontados pelo advisor.
alter function public.canonical_stage_label(text)
  set search_path = pg_catalog, public;

-- ---------------------------------------------------------------------------
-- 3. Fachadas autorizadas para operações administrativas.
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('public.request_piece_replacement_impl(jsonb)') is null
     and to_regprocedure('public.request_piece_replacement(jsonb)') is not null then
    alter function public.request_piece_replacement(jsonb)
      rename to request_piece_replacement_impl;
  end if;
  if to_regprocedure('public.complete_piece_replacement_impl(uuid,jsonb)') is null
     and to_regprocedure('public.complete_piece_replacement(uuid,jsonb)') is not null then
    alter function public.complete_piece_replacement(uuid, jsonb)
      rename to complete_piece_replacement_impl;
  end if;
  if to_regprocedure('public.cancel_piece_replacement_impl(uuid,jsonb)') is null
     and to_regprocedure('public.cancel_piece_replacement(uuid,jsonb)') is not null then
    alter function public.cancel_piece_replacement(uuid, jsonb)
      rename to cancel_piece_replacement_impl;
  end if;
  if to_regprocedure('public.force_complete_piece_replacement_impl(uuid,text,jsonb)') is null
     and to_regprocedure('public.force_complete_piece_replacement(uuid,text,jsonb)') is not null then
    alter function public.force_complete_piece_replacement(uuid, text, jsonb)
      rename to force_complete_piece_replacement_impl;
  end if;
  if to_regprocedure('public.start_production_downtime_impl(jsonb)') is null
     and to_regprocedure('public.start_production_downtime(jsonb)') is not null then
    alter function public.start_production_downtime(jsonb)
      rename to start_production_downtime_impl;
  end if;
  if to_regprocedure('public.register_production_downtime_impl(jsonb)') is null
     and to_regprocedure('public.register_production_downtime(jsonb)') is not null then
    alter function public.register_production_downtime(jsonb)
      rename to register_production_downtime_impl;
  end if;
  if to_regprocedure('public.finish_production_downtime_impl(uuid,jsonb)') is null
     and to_regprocedure('public.finish_production_downtime(uuid,jsonb)') is not null then
    alter function public.finish_production_downtime(uuid, jsonb)
      rename to finish_production_downtime_impl;
  end if;
  if to_regprocedure('public.correct_production_downtime_impl(uuid,jsonb)') is null
     and to_regprocedure('public.correct_production_downtime(uuid,jsonb)') is not null then
    alter function public.correct_production_downtime(uuid, jsonb)
      rename to correct_production_downtime_impl;
  end if;
end
$$;

create or replace function public.request_piece_replacement(p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not ((select public.can_register_production()) or (select public.can_manage_quality())) then
    raise exception 'PRODUCTION_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.request_piece_replacement_impl(p_payload);
end;
$$;

create or replace function public.complete_piece_replacement(p_order_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_quality()) then
    raise exception 'QUALITY_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.complete_piece_replacement_impl(p_order_id, p_payload);
end;
$$;

create or replace function public.cancel_piece_replacement(p_order_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_quality()) then
    raise exception 'QUALITY_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.cancel_piece_replacement_impl(p_order_id, p_payload);
end;
$$;

create or replace function public.force_complete_piece_replacement(
  p_order_id uuid,
  p_reason text,
  p_payload jsonb
)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_quality()) then
    raise exception 'QUALITY_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.force_complete_piece_replacement_impl(p_order_id, p_reason, p_payload);
end;
$$;

create or replace function public.start_production_downtime(p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_occurrences()) then
    raise exception 'OCCURRENCE_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.start_production_downtime_impl(p_payload);
end;
$$;

create or replace function public.register_production_downtime(p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_occurrences()) then
    raise exception 'OCCURRENCE_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.register_production_downtime_impl(p_payload);
end;
$$;

create or replace function public.finish_production_downtime(p_occurrence_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_occurrences()) then
    raise exception 'OCCURRENCE_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.finish_production_downtime_impl(p_occurrence_id, p_payload);
end;
$$;

create or replace function public.correct_production_downtime(p_occurrence_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if not (select public.can_manage_occurrences()) then
    raise exception 'OCCURRENCE_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.correct_production_downtime_impl(p_occurrence_id, p_payload);
end;
$$;

do $$
declare
  signature regprocedure;
begin
  foreach signature in array array[
    'public.request_piece_replacement_impl(jsonb)'::regprocedure,
    'public.complete_piece_replacement_impl(uuid,jsonb)'::regprocedure,
    'public.cancel_piece_replacement_impl(uuid,jsonb)'::regprocedure,
    'public.force_complete_piece_replacement_impl(uuid,text,jsonb)'::regprocedure,
    'public.start_production_downtime_impl(jsonb)'::regprocedure,
    'public.register_production_downtime_impl(jsonb)'::regprocedure,
    'public.finish_production_downtime_impl(uuid,jsonb)'::regprocedure,
    'public.correct_production_downtime_impl(uuid,jsonb)'::regprocedure
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', signature);
    execute format('grant execute on function %s to service_role', signature);
    execute format('alter function %s set search_path = pg_catalog, public, pg_temp', signature);
  end loop;
end
$$;

revoke execute on function public.request_piece_replacement(jsonb) from public, anon;
revoke execute on function public.complete_piece_replacement(uuid, jsonb) from public, anon;
revoke execute on function public.cancel_piece_replacement(uuid, jsonb) from public, anon;
revoke execute on function public.force_complete_piece_replacement(uuid, text, jsonb) from public, anon;
revoke execute on function public.start_production_downtime(jsonb) from public, anon;
revoke execute on function public.register_production_downtime(jsonb) from public, anon;
revoke execute on function public.finish_production_downtime(uuid, jsonb) from public, anon;
revoke execute on function public.correct_production_downtime(uuid, jsonb) from public, anon;

grant execute on function public.request_piece_replacement(jsonb) to authenticated, service_role;
grant execute on function public.complete_piece_replacement(uuid, jsonb) to authenticated, service_role;
grant execute on function public.cancel_piece_replacement(uuid, jsonb) to authenticated, service_role;
grant execute on function public.force_complete_piece_replacement(uuid, text, jsonb) to authenticated, service_role;
grant execute on function public.start_production_downtime(jsonb) to authenticated, service_role;
grant execute on function public.register_production_downtime(jsonb) to authenticated, service_role;
grant execute on function public.finish_production_downtime(uuid, jsonb) to authenticated, service_role;
grant execute on function public.correct_production_downtime(uuid, jsonb) to authenticated, service_role;

-- Remove o acesso anônimo herdado de todas as SECURITY DEFINER. Somente as
-- fachadas de sessão operacional continuam públicas e validam token/hash.
do $$
declare
  fn record;
  anonymous_operational_allowlist text[] := array[
    'operator_login',
    'operator_login_v2',
    'heartbeat_operator_session',
    'logout_operator_session',
    'set_operator_session_context',
    'process_production_reading'
  ];
begin
  for fn in
    select p.oid::regprocedure signature, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon', fn.signature);
    if fn.proname = any(anonymous_operational_allowlist) then
      execute format('grant execute on function %s to anon, authenticated, service_role', fn.signature);
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Hot path: delta atômico; nenhuma varredura ocorre segurando o lock do lote.
-- ---------------------------------------------------------------------------

create or replace function public.refresh_collection_lot_state(
  p_lot_id uuid,
  p_reading_id uuid
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_existing_version bigint;
  v_total_pieces bigint := 0;
  v_total_operations bigint := 0;
  v_reading_quantity bigint := 1;
  v_completed_delta bigint := 0;
  v_new_version bigint;
begin
  if p_lot_id is null or p_reading_id is null then
    return null;
  end if;

  -- Lock fino por leitura: retries do mesmo evento se serializam, peças/células
  -- diferentes do mesmo lote continuam em paralelo.
  select
    reading.lot_state_version,
    greatest(coalesce(reading.quantity, 1), 1),
    case
      when piece.status in ('completed', 'packed', 'inspected', 'ready_for_shipping', 'shipped')
        then 1
      else 0
    end
  into v_existing_version, v_reading_quantity, v_completed_delta
  from public.production_stage_readings reading
  left join public.production_pieces piece on piece.id = reading.piece_id
  where reading.id = p_reading_id
  for update of reading;

  if not found then return null; end if;
  if v_existing_version is not null then
    return public.get_collection_lot_snapshot(p_lot_id);
  end if;

  -- Estas leituras usam índice por lot_id e acontecem antes do único UPDATE
  -- que bloqueia a linha do lote.
  select
    count(*)::bigint,
    coalesce(sum(greatest(cardinality(coalesce(piece.route_steps, '{}'::text[])), 1)), 0)::bigint
  into v_total_pieces, v_total_operations
  from public.production_pieces piece
  where piece.lot_id = p_lot_id
    and piece.status not in ('cancelled', 'replaced');

  update public.production_lots lot
  set state_version = lot.state_version + 1,
      progress_percent = least(
        100,
        greatest(coalesce(lot.progress_percent, 0), 0)
          + case when v_total_operations > 0
              then (v_reading_quantity::numeric / v_total_operations::numeric) * 100
              else 0 end
      ),
      produced_quantity = least(
        v_total_pieces,
        greatest(coalesce(lot.produced_quantity, 0), 0) + v_completed_delta
      ),
      approved_quantity = least(
        v_total_pieces,
        greatest(coalesce(lot.approved_quantity, 0), 0) + v_completed_delta
      ),
      pending_quantity = greatest(
        v_total_pieces
          - least(v_total_pieces, greatest(coalesce(lot.produced_quantity, 0), 0) + v_completed_delta),
        0
      ),
      updated_at = clock_timestamp()
  where lot.id = p_lot_id
  returning lot.state_version into v_new_version;

  if not found then return null; end if;

  update public.production_stage_readings
  set lot_state_version = v_new_version
  where id = p_reading_id;

  return public.get_collection_lot_snapshot(p_lot_id);
end;
$$;

-- Telemetria real: now() é estável na transação e produzia duração zero.
create or replace function public.finish_collection_event(
  p_event_id uuid,
  p_ledger_status text,
  p_result_status text,
  p_result jsonb,
  p_reading_id uuid default null,
  p_entry_id uuid default null,
  p_error_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_valid_entry_id uuid := null;
  v_finished_at timestamptz := clock_timestamp();
begin
  if p_entry_id is not null then
    select id into v_valid_entry_id
    from public.production_entries
    where id = p_entry_id
    limit 1;
  end if;

  update public.production_collection_events
  set status = p_ledger_status,
      result_status = p_result_status,
      result_payload = coalesce(p_result, '{}'::jsonb),
      reading_id = coalesce(p_reading_id, reading_id),
      production_entry_id = coalesce(v_valid_entry_id, production_entry_id),
      error_message = p_error_message,
      processed_at = v_finished_at,
      sync_finished_at = v_finished_at,
      sync_duration_ms = case
        when sync_started_at is null then null
        else extract(epoch from (v_finished_at - sync_started_at)) * 1000
      end,
      updated_at = v_finished_at,
      last_attempt_at = v_finished_at
  where id = p_event_id;

  return p_result;
end;
$$;

revoke execute on function public.refresh_collection_lot_state(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.finish_collection_event(uuid, text, text, jsonb, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.refresh_collection_lot_state(uuid, uuid) to service_role;
grant execute on function public.finish_collection_event(uuid, text, text, jsonb, uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Segredos de cron: migração in-place para Vault, sem expor valores.
-- ---------------------------------------------------------------------------

do $$
declare
  v_job record;
  v_literals text[];
  v_url_name text;
  v_secret_name text;
  v_body text;
  v_secure_command text;
begin
  for v_job in
    select jobid, jobname, command
    from cron.job
    where jobname in ('run-send-scheduled-reports', 'run-archive-production-history')
  loop
    select array_agg(matches[1] order by ordinality)
    into v_literals
    from regexp_matches(v_job.command, $regex$'([^']*)'$regex$, 'g')
      with ordinality as literal(matches, ordinality);

    if coalesce(array_length(v_literals, 1), 0) < 6 then
      raise exception 'CRON_SECRET_MIGRATION_UNEXPECTED_FORMAT: %', v_job.jobname;
    end if;

    if v_job.jobname = 'run-send-scheduled-reports' then
      v_url_name := 'acprod_reports_cron_url';
      v_secret_name := 'acprod_reports_cron_secret';
    else
      v_url_name := 'acprod_archive_cron_url';
      v_secret_name := 'acprod_archive_cron_secret';
    end if;
    v_body := v_literals[6];

    if not exists (select 1 from vault.secrets where name = v_url_name) then
      perform vault.create_secret(v_literals[1], v_url_name, 'Endpoint protegido do cron AC.Prod');
    end if;
    if not exists (select 1 from vault.secrets where name = v_secret_name) then
      perform vault.create_secret(v_literals[5], v_secret_name, 'Credencial protegida do cron AC.Prod');
    end if;

    v_secure_command := format(
      $command$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = %L limit 1),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = %L limit 1)
        ),
        body := %L::jsonb
      );
      $command$,
      v_url_name,
      v_secret_name,
      v_body
    );

    perform cron.alter_job(v_job.jobid, command := v_secure_command);
  end loop;
end
$$;

commit;
