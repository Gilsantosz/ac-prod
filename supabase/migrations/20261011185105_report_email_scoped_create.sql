-- Keep the existing INSERT/SELECT RLS and workspace write guard. INSERT RETURNING
-- uses the pre-command snapshot in the STABLE ownership predicate, so it cannot
-- see the sidecar written by the BEFORE trigger. A second command can see it.
CREATE FUNCTION public.create_email_report_schedule_v1(p_schedule jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE draft public.report_schedules; result jsonb; BEGIN
 IF auth.uid() IS NULL OR private.ws_requested_sector() IS NULL THEN RAISE EXCEPTION 'WORKSPACE_CONTEXT_REQUIRED' USING errcode='42501'; END IF;
 IF jsonb_typeof(p_schedule) IS DISTINCT FROM 'object' OR coalesce(p_schedule->>'channel','email')<>'email' THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 draft:=jsonb_populate_record(NULL::public.report_schedules,
  jsonb_build_object('enabled',true,'report_type','daily_production','report_types',jsonb_build_array('daily_production'),
   'time_local','07:00:00','frequency','daily','timezone','America/Sao_Paulo','format','email_html',
   'cell_filter','[]'::jsonb,'stage_filter','[]'::jsonb,'recipient_profile_ids','[]'::jsonb,'recipient_contact_ids','[]'::jsonb,
   'recipient_group_ids','[]'::jsonb,'period_mode','current_day','filter_snapshot','{}'::jsonb,'send_when_empty',false,'grace_minutes',5)
   ||p_schedule||jsonb_build_object('id',gen_random_uuid(),'created_by',auth.uid(),'updated_by',auth.uid(),'channel','email','extra_emails','[]'::jsonb));
 INSERT INTO public.report_schedules(id,name,enabled,report_type,report_types,time_local,frequency,timezone,format,cell_filter,stage_filter,
  recipient_profile_ids,recipient_contact_ids,recipient_group_ids,extra_emails,created_by,updated_by,source_page,period_mode,shift_filter,
  days_of_week,month_day,grace_minutes,send_when_empty,report_date,report_start_date,report_end_date,filter_snapshot)
 VALUES(draft.id,draft.name,draft.enabled,draft.report_type,draft.report_types,draft.time_local,draft.frequency,draft.timezone,draft.format,draft.cell_filter,draft.stage_filter,
  draft.recipient_profile_ids,draft.recipient_contact_ids,draft.recipient_group_ids,draft.extra_emails,draft.created_by,draft.updated_by,draft.source_page,draft.period_mode,draft.shift_filter,
  draft.days_of_week,draft.month_day,draft.grace_minutes,draft.send_when_empty,draft.report_date,draft.report_start_date,draft.report_end_date,draft.filter_snapshot);
 SELECT to_jsonb(s) INTO result FROM public.report_schedules s WHERE id=draft.id;
 IF result IS NULL THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND' USING errcode='42501'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_email_report_schedule_v1(jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.create_email_report_schedule_v1(jsonb) TO authenticated;
