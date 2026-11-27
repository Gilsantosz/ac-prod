-- Reativa os envios automáticos de relatórios (Telegram e leituras de setor do WhatsApp).
--
-- Causa: as views de setor (sector_workspace.production_entries, production_pieces,
-- production_lots, production_stage_readings, production_collection_events e
-- alert_logs) passaram a chamar private.file_job_actor_v1() por meio de
-- private.ws_authorized_ownership_v2. A função só tinha EXECUTE para
-- authenticated. O executor do cron usa service_role com o cabeçalho do setor e
-- recebia "permission denied for function file_job_actor_v1" ao resolver o
-- último dia produtivo. Desde 02/11/2026 nenhum relatório Telegram foi enviado.
--
-- Agravante: claim_due_report_schedules gravava a ocorrência sem o canal do
-- agendamento (padrão 'email'). A falha ficava em "processing" sem erro e a
-- recuperação, que só procura canal 'telegram', nunca a encontrava.
BEGIN;

-- 1. O service_role já ignora RLS; esta permissão só devolve às views de setor
-- o mesmo comportamento de antes das file jobs. file_job_actor_v1 retorna
-- auth.uid() (nulo para service_role) ou o criador de uma file job ativa na
-- própria transação.
GRANT EXECUTE ON FUNCTION private.file_job_actor_v1() TO service_role;

-- 2. A ocorrência agendada nasce com o canal do agendamento.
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
      channel,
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
      CASE WHEN v_schedule.channel = 'telegram' THEN 'telegram' ELSE 'email' END,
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

      if v_existing_status in ('sent', 'partial', 'failed', 'skipped', 'cancelled', 'blocked') then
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

-- 3. Encerra as ocorrências Telegram antigas que ficaram presas. Nenhuma tinha
-- snapshot, distribuição ou entrega, portanto nenhuma mensagem foi publicada.
-- Não são reenviadas: relatórios atrasados seriam enviados fora de contexto.
-- O guard de histórico do Telegram exige service_role apenas nesta transação.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true),
       set_config('request.jwt.claim.role', 'service_role', true);
UPDATE public.report_schedule_runs run
SET channel = 'telegram',
    status = 'skipped',
    last_error = 'REPORT_SERVICE_PERMISSION_DENIED',
    finished_at = coalesce(run.finished_at, now()),
    locked_at = NULL,
    lock_token = NULL,
    updated_at = now()
FROM public.report_schedules schedule
WHERE schedule.id = run.schedule_id
  AND schedule.channel = 'telegram'
  AND run.channel = 'email'
  AND run.trigger_source = 'scheduled'
  AND run.status = 'processing'
  AND run.parent_run_id IS NULL
  AND run.report_snapshot IS NULL
  AND run.distribution_snapshot IS NULL
  AND run.locked_at < now() - interval '30 minutes'
  AND NOT EXISTS (SELECT 1 FROM public.report_deliveries delivery WHERE delivery.run_id = run.id);
SELECT set_config('request.jwt.claims', '{}', true),
       set_config('request.jwt.claim.role', '', true);

NOTIFY pgrst, 'reload schema';
COMMIT;
