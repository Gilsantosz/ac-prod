-- Freeze the productive interval before immutable distribution history.
-- v1 remains untouched. Existing v2 is accepted only if this exact implementation
-- and permission contract match; unknown functions are never overwritten.
DO $install$
DECLARE identity regprocedure:=pg_catalog.to_regprocedure('public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)'); f pg_catalog.pg_proc;
 candidate text:=$candidate$CREATE FUNCTION public.prepare_telegram_distribution_v2(
 p_schedule uuid,p_period jsonb,p_actor uuid DEFAULT NULL,p_run uuid DEFAULT NULL,p_test boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE
 s public.report_schedules; parent public.report_schedule_runs; targets jsonb; target jsonb;
 child uuid; children jsonb:='[]'; productive_date date; v_period_start timestamptz; v_period_end timestamptz;
 expected_start timestamptz; expected_end timestamptz; shifts text[]; cells text[]; mode text;
 start_time time; end_time time; reference timestamptz;
BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO s FROM sector_workspace.report_schedules WHERE id=p_schedule AND channel='telegram';
 IF s.id IS NULL THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND'; END IF;
 PERFORM private.telegram_actor_guard(coalesce(p_actor,s.created_by),private.ws_requested_sector());
 IF p_run IS NOT NULL THEN
  SELECT * INTO parent FROM sector_workspace.report_schedule_runs WHERE id=p_run AND schedule_id=s.id FOR UPDATE;
  IF parent.id IS NULL THEN RAISE EXCEPTION 'REPORT_RUN_NOT_FOUND'; END IF;
 END IF;
 -- A replay preserves the chosen period and recipients; never rewrite sent history.
 IF parent.distribution_snapshot IS NOT NULL THEN RETURN to_jsonb(parent); END IF;
 reference:=coalesce(parent.scheduled_for,now());
 IF jsonb_typeof(p_period) IS DISTINCT FROM 'object' OR p_period->>'timezone' IS DISTINCT FROM 'America/Sao_Paulo'
 OR jsonb_typeof(p_period->'shifts') IS DISTINCT FROM 'array' OR jsonb_typeof(p_period->'cells') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'REPORT_PERIOD_INVALID'; END IF;
 productive_date:=(p_period->>'date')::date;
 v_period_start:=(p_period->>'start')::timestamptz;v_period_end:=(p_period->>'end')::timestamptz;
 IF productive_date IS NULL OR v_period_start IS NULL OR v_period_end IS NULL OR NOT isfinite(v_period_start) OR NOT isfinite(v_period_end)
 OR v_period_end<=v_period_start OR p_period->>'from' IS DISTINCT FROM productive_date::text OR p_period->>'to' IS DISTINCT FROM productive_date::text
 THEN RAISE EXCEPTION 'REPORT_PERIOD_INVALID'; END IF;
 mode:=CASE WHEN p_test THEN 'previous_day' ELSE coalesce(s.period_mode,'current_day') END;
 IF p_period->>'mode' IS DISTINCT FROM mode THEN RAISE EXCEPTION 'REPORT_PERIOD_INVALID'; END IF;
 shifts:=ARRAY(SELECT jsonb_array_elements_text(p_period->'shifts'));
 cells:=ARRAY(SELECT jsonb_array_elements_text(p_period->'cells'));
 IF cardinality(shifts)=0 OR NOT shifts<@ARRAY['1º Turno','2º Turno','3º Turno']::text[]
 OR (cardinality(s.shift_filter)>0 AND NOT shifts<@s.shift_filter)
 OR (cardinality(s.cell_filter)>0 AND NOT cells<@s.cell_filter)
 OR EXISTS(SELECT 1 FROM unnest(cells) cell WHERE cell IS NULL OR nullif(btrim(cell),'') IS NULL)
 THEN RAISE EXCEPTION 'REPORT_PERIOD_SCOPE_INVALID'; END IF;
 IF mode='closed_shift' THEN
  IF cardinality(shifts)<>1 OR s.filter_snapshot#>>'{shift_window,start}' IS NULL OR s.filter_snapshot#>>'{shift_window,end}' IS NULL
  THEN RAISE EXCEPTION 'REPORT_SHIFT_WINDOW_REQUIRED'; END IF;
  start_time:=(s.filter_snapshot#>>'{shift_window,start}')::time;end_time:=(s.filter_snapshot#>>'{shift_window,end}')::time;
  expected_start:=(productive_date+start_time) AT TIME ZONE 'America/Sao_Paulo';
  expected_end:=(productive_date+CASE WHEN start_time>=end_time THEN 1 ELSE 0 END+end_time) AT TIME ZONE 'America/Sao_Paulo';
  IF expected_end>reference THEN RAISE EXCEPTION 'REPORT_PERIOD_NOT_CLOSED'; END IF;
 ELSE
  expected_start:=productive_date::timestamp AT TIME ZONE 'America/Sao_Paulo';
  expected_end:=(productive_date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
 END IF;
 IF v_period_start<>expected_start OR v_period_end<>expected_end THEN RAISE EXCEPTION 'REPORT_PERIOD_INVALID'; END IF;
 targets:=public.report_distribution_targets_v1(p_schedule);
 IF jsonb_array_length(targets)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENTS_EMPTY'; END IF;
 IF jsonb_array_length(targets)>50 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_LIMIT'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(targets) t WHERE t->>'destination_id' IS NULL OR jsonb_array_length(t->'cells')=0)
 THEN RAISE EXCEPTION 'TELEGRAM_RECIPIENT_NOT_READY'; END IF;
 IF p_run IS NULL THEN
  INSERT INTO public.report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,requested_by,scheduled_for,period_start,period_end)
  VALUES(s.id,'telegram',CASE WHEN p_test THEN 'test' ELSE 'manual' END,'preview','distribution:'||gen_random_uuid(),p_actor,reference,v_period_start,v_period_end)
  RETURNING * INTO parent;
 ELSE
  UPDATE public.report_schedule_runs SET period_start=expected_start,period_end=expected_end WHERE id=parent.id RETURNING * INTO parent;
 END IF;
 FOR target IN SELECT * FROM jsonb_array_elements(targets) LOOP
  INSERT INTO public.report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,requested_by,scheduled_for,parent_run_id,period_start,period_end)
  VALUES(s.id,'telegram',parent.trigger_source,'processing','distribution-child:'||parent.id||':'||coalesce(target->>'profile_id','contact:'||(target->>'contact_id')),p_actor,parent.scheduled_for,parent.id,expected_start,expected_end)
  RETURNING id INTO child;
  children:=children||jsonb_build_array(target||jsonb_build_object('run_id',child));
 END LOOP;
 UPDATE public.report_schedule_runs SET channel='telegram',status=CASE WHEN parent.trigger_source='scheduled' THEN 'queued' ELSE 'preview' END,
 distribution_snapshot=jsonb_build_object('targets',children,'test',p_test,'period',p_period),locked_at=NULL,lock_token=NULL WHERE id=parent.id RETURNING * INTO parent;
 RETURN to_jsonb(parent);
END;$function$;$candidate$;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)',0));
 IF identity IS NOT NULL THEN
  SELECT * INTO f FROM pg_catalog.pg_proc WHERE oid=identity;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(identity)) IS DISTINCT FROM '8ac95f6303cc97212925bb563fd8a432'
     OR pg_catalog.pg_get_userbyid(f.proowner) IS DISTINCT FROM 'postgres'
     OR f.prosecdef IS DISTINCT FROM true OR f.provolatile IS DISTINCT FROM 'v'::"char"
     OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
     OR f.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
  THEN RAISE EXCEPTION 'REPORT_PERIOD_V2_FUNCTION_DRIFT'; END IF;
  RETURN;
 END IF;
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'REPORT_PERIOD_V2_INSTALL_OWNER_REQUIRED'; END IF;
 EXECUTE candidate;
 EXECUTE 'REVOKE ALL ON FUNCTION public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated';
 EXECUTE 'GRANT EXECUTE ON FUNCTION public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean) TO service_role';
 identity:=pg_catalog.to_regprocedure('public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)');
  SELECT * INTO f FROM pg_catalog.pg_proc WHERE oid=identity;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(identity)) IS DISTINCT FROM '8ac95f6303cc97212925bb563fd8a432'
     OR pg_catalog.pg_get_userbyid(f.proowner) IS DISTINCT FROM 'postgres'
     OR f.prosecdef IS DISTINCT FROM true OR f.provolatile IS DISTINCT FROM 'v'::"char"
     OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
     OR f.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
  THEN RAISE EXCEPTION 'REPORT_PERIOD_V2_FUNCTION_DRIFT'; END IF;
END;$install$;
