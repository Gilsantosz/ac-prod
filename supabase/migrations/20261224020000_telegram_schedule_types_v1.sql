BEGIN;
SET LOCAL lock_timeout='5s';

-- Envio pelo Telegram: dois tipos novos de relatório (andamento dos lotes e refugo, paradas e
-- metas), dias da semana escolhidos, envio único e espera pelo lançamento da produção.
-- Só acrescenta: nenhuma agenda existente muda de comportamento. A espera só vale para quem
-- ligar filter_snapshot.wait_for_production.
ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_report_type_check;
ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_report_type_check CHECK(
 report_type IN('daily_production','shift_closure','oee','traceability_pending','lots_delayed','packaging_pending','shipping_pending','executive_summary')
 OR channel='telegram' AND report_type IN('lot_progress','production_alerts'));
ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_frequency_check;
ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_frequency_check CHECK(
 frequency IN('daily','workdays','weekly','monthly') OR channel='telegram' AND frequency='once');
ALTER TABLE public.report_schedules DROP CONSTRAINT telegram_schedule_format;
ALTER TABLE public.report_schedules ADD CONSTRAINT telegram_schedule_format CHECK(channel<>'telegram' OR
 (format='text' AND (telegram_destination_id IS NOT NULL OR cardinality(recipient_profile_ids)>0 OR cardinality(recipient_contact_ids)>0 OR cardinality(recipient_group_ids)>0)
 AND report_type IN('daily_production','shift_closure','lot_progress','production_alerts') AND frequency IN('daily','workdays','weekly','once') AND timezone='America/Sao_Paulo'
 AND period_mode IN('current_day','previous_day','last_productive_day','closed_shift')
 AND (frequency<>'weekly' OR coalesce(cardinality(days_of_week) BETWEEN 1 AND 7 AND days_of_week<@ARRAY[0,1,2,3,4,5,6]::smallint[],false))
 AND (frequency<>'once' OR coalesce(filter_snapshot->>'run_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false))));

-- Próximo horário das frequências que só o Telegram tem. No envio único o horário é sempre o
-- mesmo, mesmo já passado: quem impede repetir é a desativação depois da execução.
CREATE FUNCTION private.telegram_next_run_v1(p_frequency text,p_time time,p_days smallint[],p_run_date text,p_after timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE day date:=(p_after AT TIME ZONE 'America/Sao_Paulo')::date; candidate timestamptz;
BEGIN
 IF p_frequency='once' THEN RETURN (p_run_date::date+p_time) AT TIME ZONE 'America/Sao_Paulo'; END IF;
 IF p_frequency<>'weekly' OR coalesce(cardinality(p_days),0)=0 THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 FOR i IN 0..7 LOOP
  candidate:=(day+i+p_time) AT TIME ZONE 'America/Sao_Paulo';
  IF candidate>p_after AND extract(dow FROM day+i)::smallint=ANY(p_days) THEN RETURN candidate; END IF;
 END LOOP;
 RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID';
END $$;
REVOKE ALL ON FUNCTION private.telegram_next_run_v1(text,time,smallint[],text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.telegram_next_run_v1(text,time,smallint[],text,timestamptz) TO service_role;

-- O gatilho recalcula o próximo horário ao criar ou mudar hora e frequência. As frequências
-- novas passam pela função acima; as demais seguem exatamente como antes.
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
    IF NEW.channel = 'telegram' AND NEW.frequency IN ('weekly', 'once') THEN
      NEW.next_run_at := private.telegram_next_run_v1(NEW.frequency, NEW.time_local, NEW.days_of_week, NEW.filter_snapshot->>'run_date', now());
    ELSE
      NEW.next_run_at := public.compute_report_next_run(
        NEW.frequency,
        NEW.time_local,
        COALESCE(NULLIF(NEW.timezone, ''), 'America/Sao_Paulo'),
        now()
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Verdadeiro enquanto a agenda venceu e a produção do dia ainda não foi lançada. A agenda fica
-- vencida, sem criar execução, e o horário original continua valendo: quando o lançamento chega
-- (mesmo depois da meia-noite) o relatório sai com a data produtiva certa. Limite de 20 horas,
-- antes do próximo horário diário; depois dele a execução segue e registra que não havia dados.
CREATE FUNCTION private.telegram_waiting_production_v1(p_schedule uuid,p_now timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.report_schedules; selected uuid; productive date;
BEGIN
 SELECT * INTO s FROM public.report_schedules WHERE id=p_schedule;
 IF s.id IS NULL OR s.channel<>'telegram' OR (s.filter_snapshot->>'wait_for_production') IS DISTINCT FROM 'true'
  OR s.report_type NOT IN('daily_production','shift_closure','production_alerts') OR s.period_mode NOT IN('current_day','previous_day')
  OR coalesce(s.send_when_empty,false) OR s.next_run_at IS NULL OR p_now>=s.next_run_at+interval '20 hours' THEN RETURN false; END IF;
 SELECT sector_id INTO selected FROM private.ws_ownership WHERE relation_name='report_schedules' AND resource_id=s.id::text;
 IF selected IS NULL THEN RETURN false; END IF;
 productive:=(s.next_run_at AT TIME ZONE 'America/Sao_Paulo')::date-CASE WHEN s.period_mode='previous_day' THEN 1 ELSE 0 END;
 RETURN NOT EXISTS(SELECT 1 FROM public.production_entries e WHERE e.date=productive
  AND coalesce(nullif(e.approval_status,''),'valid')='valid'
  AND (coalesce(cardinality(s.shift_filter),0)=0 OR e.shift=ANY(s.shift_filter))
  AND (coalesce(cardinality(s.cell_filter),0)=0 OR e.cell=ANY(s.cell_filter))
  AND greatest(coalesce(e.produced,0),coalesce(e.pieces_quantity,0),coalesce(e.edge_meters,0),coalesce(e.sheet_count,0),coalesce(e.covers_quantity,0))>0
  AND private.ws_matches_in_sector(selected,'production_entries',to_jsonb(e)));
END $$;
REVOKE ALL ON FUNCTION private.telegram_waiting_production_v1(uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.telegram_waiting_production_v1(uuid,timestamptz) TO service_role;

-- Reserva de agendas: altera a definição em uso, sem trocar o resto dela. Quatro diferenças: ignora
-- quem está esperando o lançamento, usa o próximo horário certo dos dias escolhidos, encerra o
-- envio único já feito e não deixa uma agenda com destinatário inválido parar as demais. Se algum
-- trecho não for encontrado, nada é aplicado.
DO $patch$
DECLARE definition text; edits text[]:=ARRAY[
$a$      schedule.timezone
    from sector_workspace.report_schedules schedule$a$,
$b$      schedule.timezone,
      schedule.days_of_week
    from sector_workspace.report_schedules schedule$b$,
$a$      and (schedule.next_run_at is null or schedule.next_run_at <= v_now)
$a$,
$b$      and (schedule.next_run_at is null or schedule.next_run_at <= v_now)
      and not private.telegram_waiting_production_v1(schedule.id, v_now)
$b$,
$a$      if v_existing_status in ($a$,
$b$      begin
      if v_schedule.channel = 'telegram' and v_schedule.frequency = 'once' then
        if v_existing_status not in ('processing', 'queued', 'retry_wait') then
          update public.report_schedules schedule
          set enabled = false, updated_at = v_now
          where schedule.id = v_schedule.id;
        end if;
      elsif v_existing_status in ($b$,
$a$        set next_run_at = public.compute_report_next_run(
              v_schedule.frequency,
              v_schedule.time_local,
              coalesce(v_schedule.timezone, 'America/Sao_Paulo'),
              v_now + interval '1 minute'
            ),$a$,
$b$        set next_run_at = case when v_schedule.channel = 'telegram' and v_schedule.frequency = 'weekly'
              then private.telegram_next_run_v1(v_schedule.frequency, v_schedule.time_local, v_schedule.days_of_week, null, v_now + interval '1 minute')
              else public.compute_report_next_run(
              v_schedule.frequency,
              v_schedule.time_local,
              coalesce(v_schedule.timezone, 'America/Sao_Paulo'),
              v_now + interval '1 minute'
            ) end,$b$,
$a$        where schedule.id = v_schedule.id;
      end if;

      continue;$a$,
$b$        where schedule.id = v_schedule.id;
      end if;
      -- Uma agenda com destinatário inválido não pode segurar a fila das outras.
      exception when raise_exception or insufficient_privilege then null;
      end;

      continue;$b$];
BEGIN
 SELECT pg_get_functiondef('public.claim_due_report_schedules(text,interval)'::regprocedure) INTO definition;
 FOR i IN 1..array_length(edits,1) BY 2 LOOP
  IF length(definition)-length(replace(definition,edits[i],''))<>length(edits[i]) THEN RAISE EXCEPTION 'TELEGRAM_CLAIM_PATCH_TARGET_%',(i+1)/2; END IF;
  definition:=replace(definition,edits[i],edits[i+1]);
 END LOOP;
 EXECUTE definition;
END $patch$;
REVOKE ALL ON FUNCTION public.claim_due_report_schedules(text,interval) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_report_schedules(text,interval) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
