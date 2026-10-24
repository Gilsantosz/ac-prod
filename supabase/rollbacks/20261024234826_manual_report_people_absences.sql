BEGIN;
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.hr_workspace_snapshot(date,date)'::regprocedure)<>'1c7273a89c8e3f765c68aece3f1590a1' THEN RAISE EXCEPTION 'MANUAL_ABSENCES_ROLLBACK_SOURCE_DRIFT'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION private.hr_workspace_snapshot(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); perms jsonb; hr boolean; result jsonb; ids uuid[]; cfg jsonb; BEGIN
 perms:=private.hr_permissions(s); hr:=(perms->>'manage_hr_records')::boolean;
 IF NOT (perms->>'view_capacity')::boolean AND NOT (perms->>'manage_configuration')::boolean THEN RAISE EXCEPTION 'HR_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>730 THEN RAISE EXCEPTION 'HR_INVALID_DATE_RANGE'; END IF;
 SELECT to_jsonb(r) INTO cfg FROM public.hr_workspace_settings r WHERE sector_id=s;
 cfg:=coalesce(cfg,jsonb_build_object('sector_id',s,'pilot_enabled',true,'official_approvals_enabled',false,'rules_homologated',false,'calendar_homologated',false,'balances_homologated',false,'revision',0));
 cfg:=cfg||jsonb_build_object('planning_controls_enabled',private.hr_planning_controls_ready());
 IF NOT (perms->>'view_capacity')::boolean THEN RETURN jsonb_build_object('sector_id',s,'revision',(cfg->>'revision')::integer,'updated_at',cfg->'updated_at','config',cfg,'permissions',perms,
  'employees','[]'::jsonb,'employers','[]'::jsonb,'calendars','[]'::jsonb,'employments','[]'::jsonb,'allocations','[]'::jsonb,'schedules','[]'::jsonb,'skills','[]'::jsonb,'employee_skills','[]'::jsonb,'vacation_periods','[]'::jsonb,'vacations','[]'::jsonb,'absences','[]'::jsonb,'capacity_models','[]'::jsonb,'scenarios','[]'::jsonb,'import_batches','[]'::jsonb,'operators','[]'::jsonb,'profiles','[]'::jsonb); END IF;
 SELECT coalesce(array_agg(e.id),'{}') INTO ids FROM public.hr_employees e WHERE private.hr_employee_in_sector(e.id,s)
  AND (hr OR EXISTS(SELECT 1 FROM public.operators current_operator JOIN public.sector_operators current_sector ON current_sector.operator_id=current_operator.id AND current_sector.sector_id=s WHERE current_operator.id=e.operator_id AND private.hr_cell_visible(s,current_operator.primary_cell_id)) OR EXISTS(SELECT 1 FROM public.hr_schedules a WHERE a.employee_id=e.id AND a.sector_id=s AND a.work_date BETWEEN p_from-1 AND p_to AND private.hr_cell_visible(s,a.cell_id))
   OR EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.employee_id=e.id AND a.sector_id=s AND a.valid_from<=p_to AND coalesce(a.valid_until,'infinity'::date)>=p_from AND private.hr_cell_visible(s,a.cell_id)));
 result:=jsonb_build_object('sector_id',s,'revision',(cfg->>'revision')::integer,'updated_at',cfg->'updated_at','config',cfg,'permissions',perms,'from',p_from,'to',p_to,
  'operators',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name)),'[]') FROM public.operators o JOIN public.sector_operators so ON so.operator_id=o.id WHERE so.sector_id=s AND o.active) ELSE '[]'::jsonb END,
  'profiles',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name)),'[]') FROM public.profiles p WHERE p.active AND (EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=s) OR p.id=auth.uid())) ELSE '[]'::jsonb END,
  'employees',(SELECT coalesce(jsonb_agg(CASE WHEN hr THEN to_jsonb(e) ELSE jsonb_build_object('id',e.id,'name',e.name,'active',e.active,'revision',e.revision,'operator_id',e.operator_id,'source_details',coalesce((SELECT jsonb_build_object('cell_name',cc.name,'shift',oo.shift) FROM public.operators oo JOIN public.sector_operators so ON so.operator_id=oo.id AND so.sector_id=s JOIN public.cells cc ON cc.id=oo.primary_cell_id WHERE oo.id=e.operator_id AND private.hr_cell_visible(s,cc.id)),'{}'::jsonb)) END ORDER BY e.name),'[]') FROM public.hr_employees e WHERE e.id=ANY(ids)),
  'employers',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_employers r WHERE sector_id=s) ELSE '[]'::jsonb END,
  'calendars',CASE WHEN hr OR (perms->>'manage_schedules')::boolean THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_calendars r WHERE sector_id=s) ELSE '[]'::jsonb END,
  'employments',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_employments r WHERE employee_id=ANY(ids)) WHEN (perms->>'manage_schedules')::boolean THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'employee_id',r.employee_id)),'[]') FROM public.hr_employments r WHERE employee_id=ANY(ids)) ELSE '[]'::jsonb END,
  'allocations',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_allocations r WHERE sector_id=s AND employee_id=ANY(ids) AND valid_from<=p_to AND coalesce(valid_until,'infinity'::date)>=p_from AND (hr OR private.hr_cell_visible(s,cell_id))),
  'schedules',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_schedules r WHERE sector_id=s AND employee_id=ANY(ids) AND work_date BETWEEN p_from-1 AND p_to AND (hr OR private.hr_cell_visible(s,cell_id))),
  'skills',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_skills r WHERE sector_id=s),
  'employee_skills',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_employee_skills r WHERE sector_id=s AND employee_id=ANY(ids) AND valid_from<=p_to AND coalesce(valid_until,'infinity'::date)>=p_from),
  'vacation_periods',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object(
    'available_days',CASE WHEN entitlement_days IS NULL OR validation_status<>'validated' THEN NULL ELSE coalesce(l.credit,0)-coalesce(l.reserve,0)-coalesce(l.consumed,0)-coalesce(l.abono,0) END,
    'reserved_days',coalesce(l.reserve,0),'consumed_days',coalesce(l.consumed,0),'abono_days',coalesce(l.abono,0),
    'legal_context_complete',NOT EXISTS(SELECT 1 FROM public.hr_vacation_requests v WHERE v.period_id=r.id AND v.sector_id<>s AND (v.status IN('approved','in_progress','completed') OR EXISTS(SELECT 1 FROM public.hr_vacation_ledger e WHERE e.request_id=v.id AND e.movement='consume'))))),'[]')
   FROM public.hr_vacation_periods r LEFT JOIN LATERAL(SELECT
    sum(days) FILTER(WHERE movement IN('credit','adjustment')) credit,
    sum(CASE WHEN movement='reserve' THEN days WHEN movement IN('release','consume') THEN -days ELSE 0 END) reserve,
    sum(days) FILTER(WHERE movement='consume') consumed,sum(days) FILTER(WHERE movement='abono') abono
    FROM public.hr_vacation_ledger WHERE period_id=r.id) l ON true WHERE r.employee_id=ANY(ids)) ELSE '[]'::jsonb END,
  'vacations',(SELECT coalesce(jsonb_agg(CASE WHEN hr AND r.sector_id=s THEN to_jsonb(r)||jsonb_build_object('timezone',coalesce(er.timezone,'America/Sao_Paulo')) ELSE jsonb_build_object('id',r.id,'employee_id',r.employee_id,'employment_id',r.employment_id,'start_date',r.start_date,'end_date',r.end_date,'status',r.status,'revision',r.revision,'control_confirmed',r.control_confirmed,'timezone',coalesce(er.timezone,'America/Sao_Paulo')) END),'[]') FROM public.hr_vacation_requests r JOIN public.hr_employments em ON em.id=r.employment_id LEFT JOIN public.hr_employers er ON er.id=em.employer_id WHERE r.employee_id=ANY(ids) AND (hr AND r.sector_id=s OR (r.status IN('approved','in_progress','completed') OR r.control_confirmed AND r.status NOT IN('cancelled','rejected')) AND r.start_date<=p_to AND r.end_date>=p_from)),
  'absences',(SELECT coalesce(jsonb_agg(CASE WHEN hr AND r.sector_id=s THEN to_jsonb(r) ELSE jsonb_build_object('id',r.id,'employee_id',r.employee_id,'employment_id',r.employment_id,'starts_at',r.starts_at,'ends_at',r.ends_at,'type','ausencia','status',r.status,'revision',r.revision) END),'[]') FROM public.hr_absences r JOIN public.hr_employments em ON em.id=r.employment_id LEFT JOIN public.hr_employers er ON er.id=em.employer_id
    WHERE r.employee_id=ANY(ids) AND r.starts_at<((p_to+2)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo')) AND coalesce(r.ends_at,'infinity'::timestamptz)>((p_from-1)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo')) AND (hr AND r.sector_id=s OR r.status IN('confirmed','closed'))),
  'capacity_models',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_capacity_models r WHERE sector_id=s AND valid_from<=p_to AND coalesce(valid_until,'infinity'::date)>=p_from AND (hr OR private.hr_cell_visible(s,cell_id))),
  'scenarios',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_capacity_scenarios r WHERE sector_id=s AND (hr OR created_by=auth.uid())),
  'import_batches',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_import_batches r WHERE sector_id=s) ELSE '[]'::jsonb END);
 RETURN result;
END $function$;
DROP FUNCTION private.manual_report_people_absences(uuid,date,date,uuid[],boolean);
NOTIFY pgrst,'reload schema';
COMMIT;
