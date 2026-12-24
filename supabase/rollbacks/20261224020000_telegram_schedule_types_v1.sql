BEGIN;
SET LOCAL lock_timeout='5s';
-- Volta às regras anteriores. Agendas dos tipos e frequências novos ficam pausadas e viram
-- fechamento diário, para as restrições antigas valerem; nada do histórico é apagado.
-- Sem os gatilhos: um destinatário que perdeu acesso não pode impedir a volta.
ALTER TABLE public.report_schedules DISABLE TRIGGER USER;
UPDATE public.report_schedules SET enabled=false,paused_reason='TELEGRAM_TYPES_ROLLBACK',
 report_type=CASE WHEN report_type IN('lot_progress','production_alerts') THEN 'daily_production' ELSE report_type END,
 report_types=CASE WHEN report_type IN('lot_progress','production_alerts') THEN ARRAY['daily_production'] ELSE report_types END,
 frequency=CASE WHEN frequency IN('weekly','once') THEN 'daily' ELSE frequency END
WHERE channel='telegram' AND (report_type IN('lot_progress','production_alerts') OR frequency IN('weekly','once'));
ALTER TABLE public.report_schedules ENABLE TRIGGER USER;

DO $patch$
DECLARE definition text; edits text[]:=ARRAY[
$a$      schedule.timezone,
      schedule.days_of_week
    from$a$,$b$      schedule.timezone
    from$b$,
$a$      and not private.telegram_waiting_production_v1(schedule.id, v_now)
$a$,$b$$b$,
$a$      begin
      if v_schedule.channel = 'telegram' and v_schedule.frequency = 'once' then
        if v_existing_status not in ('processing', 'queued', 'retry_wait') then
          update public.report_schedules schedule
          set enabled = false, updated_at = v_now
          where schedule.id = v_schedule.id;
        end if;
      elsif v_existing_status in ($a$,$b$      if v_existing_status in ($b$,
$a$case when v_schedule.channel = 'telegram' and v_schedule.frequency = 'weekly'
              then private.telegram_next_run_v1(v_schedule.frequency, v_schedule.time_local, v_schedule.days_of_week, null, v_now + interval '1 minute')
              else public.compute_report_next_run($a$,$b$public.compute_report_next_run($b$,
$a$              v_now + interval '1 minute'
            ) end,$a$,$b$              v_now + interval '1 minute'
            ),$b$,
$a$      end if;
      -- Uma agenda com destinatário inválido não pode segurar a fila das outras.
      exception when raise_exception or insufficient_privilege then null;
      end;
$a$,$b$      end if;
$b$];
BEGIN
 SELECT pg_get_functiondef('public.claim_due_report_schedules(text,interval)'::regprocedure) INTO definition;
 FOR i IN 1..array_length(edits,1) BY 2 LOOP
  IF length(definition)-length(replace(definition,edits[i],''))<>length(edits[i]) THEN RAISE EXCEPTION 'TELEGRAM_CLAIM_ROLLBACK_TARGET_%',(i+1)/2; END IF;
  definition:=replace(definition,edits[i],edits[i+1]);
 END LOOP;
 EXECUTE definition;
END $patch$;

CREATE OR REPLACE FUNCTION public.set_report_schedule_next_run()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT'
    OR NEW.next_run_at IS NULL
    OR NEW.time_local IS DISTINCT FROM OLD.time_local
    OR NEW.frequency IS DISTINCT FROM OLD.frequency
    OR NEW.timezone IS DISTINCT FROM OLD.timezone
  THEN
    NEW.next_run_at := public.compute_report_next_run(
      NEW.frequency,
      NEW.time_local,
      COALESCE(NULLIF(NEW.timezone, ''), 'America/Sao_Paulo'),
      now()
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP FUNCTION private.telegram_waiting_production_v1(uuid,timestamptz);
DROP FUNCTION private.telegram_next_run_v1(text,time,smallint[],text,timestamptz);
ALTER TABLE public.report_schedules DROP CONSTRAINT telegram_schedule_format;
ALTER TABLE public.report_schedules ADD CONSTRAINT telegram_schedule_format CHECK(channel<>'telegram' OR
 (format='text' AND (telegram_destination_id IS NOT NULL OR cardinality(recipient_profile_ids)>0 OR cardinality(recipient_contact_ids)>0 OR cardinality(recipient_group_ids)>0)
 AND report_type IN('daily_production','shift_closure') AND frequency IN('daily','workdays') AND timezone='America/Sao_Paulo'
 AND period_mode IN('current_day','previous_day','last_productive_day','closed_shift')));
ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_report_type_check;
ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_report_type_check CHECK(
 report_type IN('daily_production','shift_closure','oee','traceability_pending','lots_delayed','packaging_pending','shipping_pending','executive_summary'));
ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_frequency_check;
ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_frequency_check CHECK(frequency IN('daily','workdays','weekly','monthly'));
NOTIFY pgrst,'reload schema';
COMMIT;
