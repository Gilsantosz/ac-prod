-- Additive release: no new cron, no production data cleanup, email remains the default.
CREATE TABLE public.telegram_destinations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
 chat_id text NOT NULL CHECK(chat_id ~ '^(-?[0-9]+|@[A-Za-z0-9_]+)$'),
 thread_id bigint CHECK(thread_id > 0), active boolean NOT NULL DEFAULT false,
 verified_at timestamptz, tested_at timestamptz, bot_id text, bot_username text, chat_title text,
 token_version integer, created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.telegram_destinations ENABLE ROW LEVEL SECURITY;
CREATE INDEX telegram_destinations_creator ON public.telegram_destinations(created_by);
REVOKE ALL ON public.telegram_destinations FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.telegram_destinations TO authenticated;
GRANT ALL ON public.telegram_destinations TO service_role;
INSERT INTO private.ws_relations VALUES('telegram_destinations','r');
INSERT INTO private.ws_edges VALUES('report_schedules','telegram_destination_id','telegram_destinations');
CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.telegram_destinations
 FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();

CREATE TABLE private.telegram_report_config (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), token_version integer NOT NULL DEFAULT 1,
 capacity_confirmed_at timestamptz, capacity_confirmed_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private.telegram_report_config(id) VALUES(true);
ALTER TABLE private.telegram_report_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.telegram_report_config FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE public.report_schedules
 ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK(channel IN('email','telegram')),
 ADD COLUMN telegram_destination_id uuid REFERENCES public.telegram_destinations(id) ON DELETE RESTRICT;
CREATE INDEX report_schedules_telegram_destination ON public.report_schedules(telegram_destination_id);
ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_format_check;
ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_format_check CHECK(format IN('pdf','xlsx','csv','email_html','text'));
ALTER TABLE public.report_schedules ADD CONSTRAINT telegram_schedule_format CHECK(channel<>'telegram' OR
 (format='text' AND telegram_destination_id IS NOT NULL AND report_type IN('daily_production','shift_closure') AND frequency IN('daily','workdays') AND timezone='America/Sao_Paulo' AND period_mode IN('current_day','previous_day','closed_shift')));
ALTER TABLE public.report_schedule_runs ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK(channel IN('email','telegram')),
 ADD COLUMN telegram_business_key text, ADD COLUMN next_retry_at timestamptz;
CREATE UNIQUE INDEX telegram_run_business_key ON public.report_schedule_runs(telegram_business_key) WHERE telegram_business_key IS NOT NULL;
CREATE INDEX telegram_runs_recovery ON public.report_schedule_runs(status,next_retry_at,locked_at) WHERE channel='telegram';
ALTER TABLE public.report_deliveries ALTER COLUMN recipient_email_snapshot DROP NOT NULL,
 ALTER COLUMN recipient_email_normalized DROP NOT NULL;
ALTER TABLE public.report_deliveries ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK(channel IN('email','telegram')),
 ADD COLUMN destination_snapshot jsonb, ADD COLUMN telegram_parts jsonb;
ALTER TABLE public.report_deliveries ADD CONSTRAINT delivery_recipient_channel CHECK(
 channel='email' AND recipient_email_snapshot IS NOT NULL AND recipient_email_normalized IS NOT NULL OR
 channel='telegram' AND recipient_email_snapshot IS NULL AND recipient_email_normalized IS NULL AND destination_snapshot->>'chat_id' IS NOT NULL);
CREATE UNIQUE INDEX telegram_one_delivery_per_run ON public.report_deliveries(run_id) WHERE channel='telegram';

CREATE FUNCTION private.telegram_cells_allowed(p_actor uuid,p_cells text[]) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=p_actor AND p.active AND
 (p.role IN('admin','manager') OR coalesce(cardinality(p.managed_cells),0)=0 OR
 cardinality(p_cells)>0 AND p_cells<@p.managed_cells))
$$;

CREATE FUNCTION private.telegram_row_access(p_relation text,p_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
 SELECT 1 FROM private.ws_ownership w JOIN public.profiles p ON p.id=auth.uid() AND p.active IS TRUE
 JOIN public.sectors s ON s.id=w.sector_id AND s.active IS TRUE
 WHERE w.relation_name=p_relation AND w.resource_id=p_id::text AND w.sector_id=private.ws_requested_sector() AND private.sector_can_read(w.sector_id)
 AND (p.role IN('admin','manager') OR coalesce((p.permissions->>'schedule_reports')::boolean,false) OR coalesce((p.permissions->>'send_reports')::boolean,false) OR coalesce((p.permissions->>'manage_automations')::boolean,false))
 AND (p_relation='telegram_destinations' OR private.telegram_cells_allowed(p.id,
 (SELECT ARRAY(SELECT jsonb_array_elements_text(r.report_snapshot->'filters'->'cells')) FROM public.report_schedule_runs r
 WHERE r.id=CASE WHEN p_relation='report_schedule_runs' THEN p_id ELSE (SELECT d.run_id FROM public.report_deliveries d WHERE d.id=p_id) END))))
$$;
CREATE POLICY telegram_destinations_read ON public.telegram_destinations FOR SELECT TO authenticated USING(private.telegram_row_access('telegram_destinations',id));
CREATE POLICY telegram_schedule_server_write ON public.report_schedules AS RESTRICTIVE FOR ALL TO authenticated USING(channel<>'telegram') WITH CHECK(channel<>'telegram');
CREATE POLICY telegram_run_access ON public.report_schedule_runs AS RESTRICTIVE FOR SELECT TO authenticated USING(channel<>'telegram' OR private.telegram_row_access('report_schedule_runs',id));
CREATE POLICY telegram_delivery_access ON public.report_deliveries AS RESTRICTIVE FOR SELECT TO authenticated USING(channel<>'telegram' OR private.telegram_row_access('report_deliveries',id));

-- Refresh additive columns in the existing protected views. No second sector registry.
DO $views$ DECLARE relation text; BEGIN
 FOREACH relation IN ARRAY ARRAY['telegram_destinations','report_schedules','report_schedule_runs','report_deliveries'] LOOP
  EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS SELECT r.* FROM public.%I r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),%L,to_jsonb(r))',relation,relation,relation);
  EXECUTE format('GRANT SELECT ON sector_workspace.%I TO authenticated,service_role',relation);
  EXECUTE format('CREATE OR REPLACE VIEW public.ws_data_%I WITH(security_invoker=true,security_barrier=true) AS SELECT * FROM sector_workspace.%I',relation,relation);
  EXECUTE format('REVOKE ALL ON public.ws_data_%I FROM PUBLIC,anon,authenticated',relation);
  EXECUTE format('GRANT SELECT ON public.ws_data_%I TO service_role',relation);
 END LOOP;
END $views$;

CREATE FUNCTION private.telegram_service_guard() RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED' USING ERRCODE='42501'; END IF; END $$;
CREATE FUNCTION private.telegram_actor_guard(p_actor uuid,p_sector uuid,p_admin boolean DEFAULT false) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM private.telegram_service_guard();
 IF NOT EXISTS(SELECT 1 FROM public.profiles p JOIN public.sectors s ON s.id=p_sector AND s.active
 WHERE p.id=p_actor AND p.active IS TRUE AND (p.role='admin' OR NOT p_admin AND
 (p.role='manager' OR coalesce((p.permissions->>'schedule_reports')::boolean,false) OR coalesce((p.permissions->>'send_reports')::boolean,false) OR coalesce((p.permissions->>'manage_automations')::boolean,false)))
 AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector))) THEN
 RAISE EXCEPTION 'REPORT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
END $$;

CREATE FUNCTION private.telegram_secret(p_token text DEFAULT NULL,p_actor uuid DEFAULT NULL,p_sector uuid DEFAULT NULL,p_confirm_capacity boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE secret_id uuid; version integer; token text; previous_headers text; BEGIN
 PERFORM private.telegram_service_guard();
 IF p_token IS NOT NULL OR p_confirm_capacity THEN
  PERFORM private.telegram_actor_guard(p_actor,p_sector,true);
  IF p_token IS NOT NULL THEN
   IF p_token !~ '^[0-9]+:[A-Za-z0-9_-]{25,}$' OR length(p_token)>250 THEN RAISE EXCEPTION 'TELEGRAM_TOKEN_INVALID'; END IF;
   SELECT id INTO secret_id FROM vault.secrets WHERE name='leoflow_telegram_bot_token';
   IF secret_id IS NULL THEN PERFORM vault.create_secret(p_token,'leoflow_telegram_bot_token','LeoFlow production report bot');
   ELSE PERFORM vault.update_secret(secret_id,p_token); END IF;
   UPDATE private.telegram_report_config SET token_version=token_version+1,updated_at=now();
   previous_headers:=current_setting('request.headers',true);
   PERFORM set_config('request.headers','{}',true);
   UPDATE public.report_schedules SET enabled=false,paused_reason='TELEGRAM_TOKEN_CHANGED' WHERE channel='telegram';
   PERFORM set_config('request.headers',coalesce(previous_headers,'{}'),true);
  END IF;
  IF p_confirm_capacity THEN UPDATE private.telegram_report_config SET capacity_confirmed_at=now(),capacity_confirmed_by=p_actor; END IF;
  INSERT INTO public.system_audit_logs(user_id,action,entity,metadata,success)
  VALUES(p_actor,CASE WHEN p_token IS NOT NULL THEN 'telegram.token_configured' ELSE 'telegram.capacity_confirmed' END,'report_schedules',jsonb_build_object('sector_id',p_sector),true);
  RETURN jsonb_build_object('configured',true);
 END IF;
 SELECT decrypted_secret INTO token FROM vault.decrypted_secrets WHERE name='leoflow_telegram_bot_token';
 SELECT token_version INTO version FROM private.telegram_report_config;
 RETURN jsonb_build_object('token',token,'tokenVersion',version,'capacityConfirmed',(SELECT capacity_confirmed_at IS NOT NULL FROM private.telegram_report_config));
END $$;
CREATE FUNCTION public.telegram_transport_secret_v1(p_token text DEFAULT NULL,p_actor uuid DEFAULT NULL,p_sector uuid DEFAULT NULL,p_confirm_capacity boolean DEFAULT false)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.telegram_secret(p_token,p_actor,p_sector,p_confirm_capacity) $$;

-- Database activation gate also protects direct Data API writes.
CREATE FUNCTION private.telegram_schedule_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE selected uuid; dest_sector uuid; dest public.telegram_destinations; config private.telegram_report_config; BEGIN
 IF NEW.channel<>'telegram' THEN RETURN NEW; END IF;
 selected:=coalesce((SELECT sector_id FROM private.ws_ownership WHERE relation_name='report_schedules' AND resource_id=NEW.id::text),private.ws_requested_sector());
 SELECT sector_id INTO dest_sector FROM private.ws_ownership WHERE relation_name='telegram_destinations' AND resource_id=NEW.telegram_destination_id::text;
 IF selected IS NULL OR selected IS DISTINCT FROM dest_sector THEN RAISE EXCEPTION 'TELEGRAM_DESTINATION_SECTOR_MISMATCH' USING ERRCODE='42501'; END IF;
 SELECT * INTO dest FROM public.telegram_destinations WHERE id=NEW.telegram_destination_id;
 IF NEW.enabled THEN
  SELECT * INTO config FROM private.telegram_report_config;
  IF NOT dest.active OR dest.verified_at IS NULL OR dest.tested_at IS NULL OR dest.token_version IS DISTINCT FROM config.token_version THEN RAISE EXCEPTION 'TELEGRAM_DESTINATION_NOT_READY'; END IF;
  IF config.capacity_confirmed_at IS NULL THEN RAISE EXCEPTION 'TELEGRAM_CAPACITY_NOT_CONFIRMED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER telegram_schedule_guard BEFORE INSERT OR UPDATE ON public.report_schedules FOR EACH ROW EXECUTE FUNCTION private.telegram_schedule_guard();

CREATE FUNCTION private.telegram_history_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF coalesce(to_jsonb(NEW)->>'channel',to_jsonb(OLD)->>'channel')='telegram' OR to_jsonb(OLD)->>'channel'='telegram' THEN
  PERFORM private.telegram_service_guard();
  IF TG_TABLE_NAME='report_schedule_runs' AND TG_OP='UPDATE' THEN
   IF OLD.report_snapshot IS NOT NULL AND NEW.report_snapshot IS DISTINCT FROM OLD.report_snapshot THEN RAISE EXCEPTION 'REPORT_SNAPSHOT_IMMUTABLE'; END IF;
  END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER telegram_run_history_guard BEFORE INSERT OR UPDATE OR DELETE ON public.report_schedule_runs FOR EACH ROW EXECUTE FUNCTION private.telegram_history_guard();
CREATE TRIGGER telegram_delivery_history_guard BEFORE INSERT OR UPDATE OR DELETE ON public.report_deliveries FOR EACH ROW EXECUTE FUNCTION private.telegram_history_guard();

CREATE FUNCTION private.telegram_prepare_run(p_schedule uuid,p_key text,p_actor uuid,p_run uuid DEFAULT NULL,p_test boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE selected uuid; schedule public.report_schedules; result public.report_schedule_runs; BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO schedule FROM sector_workspace.report_schedules WHERE id=p_schedule AND channel='telegram';
 IF schedule.id IS NULL THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND'; END IF;
 selected:=private.ws_requested_sector();
 IF p_actor IS NOT NULL THEN PERFORM private.telegram_actor_guard(p_actor,selected); END IF;
 IF p_actor IS NULL THEN PERFORM private.telegram_actor_guard(schedule.created_by,selected); END IF;
 IF NOT private.telegram_cells_allowed(coalesce(p_actor,schedule.created_by),schedule.cell_filter) THEN RAISE EXCEPTION 'REPORT_CELL_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 SELECT * INTO result FROM sector_workspace.report_schedule_runs WHERE telegram_business_key=p_key;
 IF result.id IS NOT NULL THEN RETURN to_jsonb(result); END IF;
 IF p_run IS NULL THEN
  INSERT INTO public.report_schedule_runs(schedule_id,trigger_source,status,idempotency_key,telegram_business_key,channel,requested_by,scheduled_for)
  VALUES(p_schedule,CASE WHEN p_test THEN 'test' ELSE 'manual' END,'preview','telegram:'||p_key,p_key,'telegram',p_actor,now()) RETURNING * INTO result;
 ELSE
  UPDATE public.report_schedule_runs SET channel='telegram',telegram_business_key=p_key,status='preview',locked_at=NULL,lock_token=NULL
  WHERE id=p_run AND schedule_id=p_schedule AND status='processing' RETURNING * INTO result;
  IF result.id IS NULL THEN RAISE EXCEPTION 'REPORT_RUN_CONFLICT'; END IF;
 END IF;
 RETURN to_jsonb(result);
END $$;
CREATE FUNCTION public.prepare_telegram_report_run_v1(p_schedule uuid,p_key text,p_actor uuid,p_run uuid DEFAULT NULL,p_test boolean DEFAULT false)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.telegram_prepare_run(p_schedule,p_key,p_actor,p_run,p_test) $$;

CREATE FUNCTION private.telegram_claim_run(p_run uuid,p_lock text,p_actor uuid DEFAULT NULL,p_manual boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result public.report_schedule_runs; BEGIN
 PERFORM private.telegram_service_guard();
 IF p_actor IS NOT NULL THEN PERFORM private.telegram_actor_guard(p_actor,private.ws_requested_sector()); END IF;
 SELECT * INTO result FROM sector_workspace.report_schedule_runs WHERE id=p_run AND channel='telegram' FOR UPDATE;
 IF result.id IS NULL THEN RAISE EXCEPTION 'REPORT_RUN_NOT_FOUND'; END IF;
 IF NOT p_manual AND NOT EXISTS(SELECT 1 FROM sector_workspace.report_schedules WHERE id=result.schedule_id AND enabled) THEN RETURN NULL; END IF;
 IF result.status='processing' AND result.locked_at<now()-interval '10 minutes' THEN
  IF EXISTS(SELECT 1 FROM sector_workspace.report_deliveries d,jsonb_array_elements(d.telegram_parts) part WHERE d.run_id=p_run AND part->>'state'='inflight') THEN
   UPDATE public.report_schedule_runs SET status='uncertain',last_error='TELEGRAM_RESPONSE_UNKNOWN',finished_at=now(),locked_at=NULL WHERE id=p_run;
   UPDATE public.report_deliveries SET status='uncertain',delivery_state='uncertain',error_message='TELEGRAM_RESPONSE_UNKNOWN' WHERE run_id=p_run AND channel='telegram';
   RETURN NULL;
  END IF;
  UPDATE public.report_schedule_runs SET status='retry_wait',locked_at=NULL WHERE id=p_run;
 END IF;
 UPDATE public.report_schedule_runs SET status='processing',locked_at=now(),lock_token=p_lock,started_at=coalesce(started_at,now()),attempt_count=attempt_count+1
 WHERE id=p_run AND status IN('preview','queued','retry_wait') AND (next_retry_at IS NULL OR next_retry_at<=now()) RETURNING * INTO result;
 RETURN CASE WHEN result.id IS NULL THEN NULL ELSE to_jsonb(result) END;
END $$;
CREATE FUNCTION public.claim_telegram_report_run_v1(p_run uuid,p_lock text,p_actor uuid DEFAULT NULL,p_manual boolean DEFAULT false)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.telegram_claim_run(p_run,p_lock,p_actor,p_manual) $$;

CREATE FUNCTION private.telegram_part(p_run uuid,p_lock text,p_index integer,p_state text,p_message_id text DEFAULT NULL,p_error text DEFAULT NULL,p_retry_after integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE run public.report_schedule_runs; delivery public.report_deliveries; part jsonb; parts jsonb; new_status text; actor uuid; BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO run FROM sector_workspace.report_schedule_runs WHERE id=p_run AND channel='telegram' AND lock_token=p_lock AND status='processing' FOR UPDATE;
 IF run.id IS NULL THEN RAISE EXCEPTION 'REPORT_LEASE_LOST'; END IF;
 SELECT * INTO delivery FROM sector_workspace.report_deliveries WHERE run_id=p_run AND channel='telegram' FOR UPDATE;
 part:=delivery.telegram_parts->p_index;
 IF part IS NULL OR part->>'state' IN('sent','uncertain') OR p_state NOT IN('inflight','sent','retry_wait','failed','uncertain') THEN RAISE EXCEPTION 'REPORT_PART_CONFLICT'; END IF;
 IF p_state='inflight' AND part->>'state' NOT IN('pending','retry_wait') OR p_state<>'inflight' AND part->>'state'<>'inflight' THEN RAISE EXCEPTION 'REPORT_PART_CONFLICT'; END IF;
 IF p_state='sent' AND p_message_id IS NULL THEN RAISE EXCEPTION 'TELEGRAM_MESSAGE_ID_REQUIRED'; END IF;
 IF p_state='inflight' THEN
  actor:=coalesce(run.requested_by,(SELECT created_by FROM public.report_schedules WHERE id=run.schedule_id));
  PERFORM private.telegram_actor_guard(actor,private.ws_requested_sector());
  IF NOT private.telegram_cells_allowed(actor,ARRAY(SELECT jsonb_array_elements_text(run.report_snapshot->'filters'->'cells'))) THEN RAISE EXCEPTION 'REPORT_CELL_DENIED' USING ERRCODE='42501'; END IF;
  IF (part->>'attempts')::int>=3 THEN RAISE EXCEPTION 'TELEGRAM_RETRY_LIMIT'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.telegram_destinations d JOIN private.telegram_report_config c ON d.token_version=c.token_version
   WHERE d.id=(delivery.destination_snapshot->>'id')::uuid AND d.verified_at IS NOT NULL
   AND d.token_version=(delivery.destination_snapshot->>'token_version')::int
   AND (run.trigger_source='test' OR d.active AND d.tested_at IS NOT NULL AND c.capacity_confirmed_at IS NOT NULL)
   AND d.chat_id=delivery.destination_snapshot->>'chat_id' AND coalesce(d.thread_id,0)=coalesce((delivery.destination_snapshot->>'thread_id')::bigint,0))
   THEN RAISE EXCEPTION 'TELEGRAM_DESTINATION_NOT_READY'; END IF;
  IF run.trigger_source='scheduled' AND NOT EXISTS(SELECT 1 FROM public.report_schedules WHERE id=run.schedule_id AND enabled) THEN RAISE EXCEPTION 'REPORT_SCHEDULE_PAUSED'; END IF;
 END IF;
 part:=part||jsonb_build_object('state',p_state,'attempts',coalesce((part->>'attempts')::int,0)+CASE WHEN p_state='inflight' THEN 1 ELSE 0 END,'messageId',p_message_id,'error',p_error,'updatedAt',now());
 parts:=jsonb_set(delivery.telegram_parts,ARRAY[p_index::text],part);
 new_status:=CASE WHEN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(parts) p WHERE p->>'state'<>'sent') THEN 'sent' WHEN p_state='sent' THEN 'processing' ELSE p_state END;
 UPDATE public.report_deliveries SET telegram_parts=parts,status=CASE WHEN new_status='inflight' THEN 'processing' ELSE new_status END,
 delivery_state=CASE WHEN new_status='sent' THEN 'provider_accepted' ELSE new_status END,provider='telegram',provider_message_id=coalesce(p_message_id,provider_message_id),
 error_message=p_error,attempt_count=attempt_count+CASE WHEN p_state='inflight' THEN 1 ELSE 0 END,sent_at=CASE WHEN new_status='sent' THEN now() ELSE sent_at END,updated_at=now() WHERE id=delivery.id;
 IF new_status IN('sent','retry_wait','failed','uncertain') THEN
  UPDATE public.report_schedule_runs SET status=new_status,last_error=p_error,next_retry_at=CASE WHEN new_status='retry_wait' THEN now()+make_interval(secs=>greatest(1,least(coalesce(p_retry_after,60),86400))) END,
  finished_at=CASE WHEN new_status<>'retry_wait' THEN now() END,locked_at=NULL,lock_token=NULL WHERE id=p_run;
 END IF;
 RETURN jsonb_build_object('status',new_status,'parts',parts);
END $$;
CREATE FUNCTION public.update_telegram_report_part_v1(p_run uuid,p_lock text,p_index integer,p_state text,p_message_id text DEFAULT NULL,p_error text DEFAULT NULL,p_retry_after integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.telegram_part(p_run,p_lock,p_index,p_state,p_message_id,p_error,p_retry_after) $$;

-- Helpers are private and the public wrappers are service-only, never browser APIs.
DO $permissions$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='private' AND p.proname LIKE 'telegram_%' OR n.nspname='public' AND p.proname IN('telegram_transport_secret_v1','prepare_telegram_report_run_v1','claim_telegram_report_run_v1','update_telegram_report_part_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature);
 END LOOP;
END $permissions$;
GRANT EXECUTE ON FUNCTION private.telegram_row_access(text,uuid) TO authenticated;
-- Bound work within the existing ten-minute cron; no additional scheduler.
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
      v_now - interval '1 day',
      v_now,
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
