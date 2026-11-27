-- Reversão de 20261127163750_report_delivery_service_role_recovery.sql.
-- Restaura o claim anterior (sem canal na ocorrência). A permissão de
-- private.file_job_actor_v1 para service_role é mantida de propósito: removê-la
-- volta a bloquear todos os relatórios automáticos. Para retirá-la mesmo assim,
-- execute manualmente:
--   REVOKE EXECUTE ON FUNCTION private.file_job_actor_v1() FROM service_role;
-- As ocorrências encerradas como REPORT_SERVICE_PERMISSION_DENIED permanecem no
-- histórico; nenhuma delas tinha mensagem publicada.
BEGIN;
CREATE OR REPLACE FUNCTION public.claim_due_report_schedules(p_lock_token text, p_lock_duration interval DEFAULT '00:10:00'::interval)
 RETURNS TABLE(run_id uuid, schedule_id uuid, name text, report_types text[], format text, cell_filter text[], period_mode text, shift_filter text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := now();
  v_rounded_now timestamptz := date_trunc('minute', v_now);
  v_schedule record;
  v_idempotency_key text;
  v_run_id uuid;
  v_existing_status text;
begin
  perform private.telegram_service_guard();
  for v_schedule in
    select
      schedule.id,
      schedule.name,
      schedule.report_types,
      schedule.report_type,
      schedule.channel,
      schedule.format,
      schedule.cell_filter,
      schedule.period_mode,
      schedule.shift_filter,
      schedule.next_run_at,
      schedule.frequency,
      schedule.time_local,
      schedule.timezone
    from sector_workspace.report_schedules schedule
    where schedule.enabled = true
      and (schedule.next_run_at is null or schedule.next_run_at <= v_now)
    order by schedule.next_run_at nulls first, schedule.id
    limit 10
    for update skip locked
  loop
    v_run_id := null;
    v_existing_status := null;
    v_idempotency_key := 'scheduled:' || v_schedule.id || ':' ||
      to_char(coalesce(v_schedule.next_run_at, v_rounded_now), 'YYYY-MM-DD HH24:MI:SS"Z"');

    insert into public.report_schedule_runs (
      schedule_id,
      trigger_source,
      scheduled_for,
      period_start,
      period_end,
      status,
      idempotency_key,
      locked_at,
      lock_token,
      started_at,
      created_at,
      updated_at
    )
    values (
      v_schedule.id,
      'scheduled',
      coalesce(v_schedule.next_run_at, v_rounded_now),
      CASE WHEN v_schedule.channel='telegram' AND v_schedule.period_mode='last_productive_day' THEN NULL ELSE v_now - interval '1 day' END,
      CASE WHEN v_schedule.channel='telegram' AND v_schedule.period_mode='last_productive_day' THEN NULL ELSE v_now END,
      'processing',
      v_idempotency_key,
      v_now,
      p_lock_token,
      v_now,
      v_now,
      v_now
    )
    on conflict (idempotency_key) do nothing
    returning id into v_run_id;

    if v_run_id is null then
      select existing.status
        into v_existing_status
      from sector_workspace.report_schedule_runs existing
      where existing.idempotency_key = v_idempotency_key;

      if v_existing_status in ('sent', 'partial', 'failed', 'skipped', 'cancelled') then
        update public.report_schedules schedule
        set next_run_at = public.compute_report_next_run(
              v_schedule.frequency,
              v_schedule.time_local,
              coalesce(v_schedule.timezone, 'America/Sao_Paulo'),
              v_now + interval '1 minute'
            ),
            updated_at = v_now
        where schedule.id = v_schedule.id;
      end if;

      continue;
    end if;

    run_id := v_run_id;
    schedule_id := v_schedule.id;
    name := v_schedule.name;
    report_types := coalesce(v_schedule.report_types, array[v_schedule.report_type]);
    format := v_schedule.format;
    cell_filter := v_schedule.cell_filter;
    period_mode := coalesce(v_schedule.period_mode, 'current_day');
    shift_filter := v_schedule.shift_filter;
    return next;
  end loop;
end;
$function$;

REVOKE ALL ON FUNCTION public.claim_due_report_schedules(text,interval) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_report_schedules(text,interval) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
