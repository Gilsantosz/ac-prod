-- Restore prior function bodies; preserve the additive correction audit and its records.
DO $rollback$ BEGIN IF EXISTS(SELECT 1 FROM private.manual_daily_report_absence_corrections) THEN RAISE EXCEPTION 'PEOPLE_ROLLBACK_REQUIRES_ABSENCE_RECONCILIATION'; END IF; END $rollback$;
CREATE OR REPLACE FUNCTION private.hr_permissions(p_sector uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE p record; allowed boolean; capacity boolean; BEGIN
 SELECT role,permissions,active INTO p FROM public.profiles WHERE id=auth.uid();
 IF auth.uid() IS NULL OR p.active IS DISTINCT FROM true OR p_sector IS NULL OR NOT private.sector_can_read(p_sector) THEN
  RAISE EXCEPTION 'HR_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 capacity:=CASE WHEN p.permissions ? 'view_people_capacity' THEN p.permissions->'view_people_capacity'='true'::jsonb
  ELSE p.role='admin' OR p.permissions->'view_dashboards'='true'::jsonb END;
 allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false);
 RETURN jsonb_build_object('view_capacity',coalesce(capacity,false) OR allowed OR coalesce(p.permissions->'manage_people_schedules'='true'::jsonb,false),
  'manage_hr_records',allowed,
  'manage_schedules',coalesce(p.permissions->'manage_people_schedules'='true'::jsonb,false),
  'approve_vacations',coalesce(p.permissions->'approve_vacations'='true'::jsonb,false),
  'manage_configuration',p.role='admin' AND coalesce(p.permissions->'manage_people_configuration'<>'false'::jsonb,true));
END $function$;
CREATE OR REPLACE FUNCTION private.hr_supervisor_can_view(p_employee uuid, p_sector uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active)
 AND p_sector IS NOT NULL AND private.sector_can_read(p_sector)
 AND (private.hr_can_manage_supervisors(p_sector) OR EXISTS(
  SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=auth.uid()));
$function$;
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
 SELECT coalesce(array_agg(e.id),'{}') INTO ids FROM public.hr_employees e WHERE private.hr_supervised_employee_in_sector(e.id,s)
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
 result:=jsonb_set(result,'{absences}',(result->'absences')||private.manual_report_people_absences(s,p_from,p_to,ids,hr));
 result:=result||jsonb_build_object(
  'permissions',perms||jsonb_build_object('manage_supervisors',private.hr_can_manage_supervisors(s)),
  'supervisors',CASE WHEN private.hr_can_manage_supervisors(s) THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) ORDER BY p.name,p.id),'[]') FROM public.profiles p JOIN public.sector_profiles sp ON sp.profile_id=p.id AND sp.sector_id=s WHERE p.active AND p.role IN('supervisor','manager')) ELSE '[]'::jsonb END,
  'employees',(SELECT coalesce(jsonb_agg(x||jsonb_build_object('supervisor_id',a.supervisor_id,'supervisor_name',p.name,'supervisor_revision',coalesce(a.revision,0)) ORDER BY x->>'name',x->>'id'),'[]') FROM jsonb_array_elements(result->'employees') x LEFT JOIN private.hr_employee_supervisors a ON a.employee_id=(x->>'id')::uuid AND a.sector_id=s LEFT JOIN public.profiles p ON p.id=a.supervisor_id));
 IF NOT private.hr_can_manage_supervisors(s) THEN
  result:=result||jsonb_build_object('profiles','[]'::jsonb,'import_batches','[]'::jsonb,'scenarios','[]'::jsonb,
   'operators',(SELECT coalesce(jsonb_agg(o),'[]') FROM jsonb_array_elements(result->'operators') o WHERE EXISTS(SELECT 1 FROM public.hr_employees e WHERE e.id=ANY(ids) AND e.operator_id::text=o->>'id')));
 END IF;
 RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION private.hr_command(p_request_id uuid, p_entity text, p_operation text, p_payload jsonb, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
#variable_conflict use_variable
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; spec jsonb; t text; allowed text[];
 body jsonb; old_body jsonb; result jsonb; payload_hash text; receipt record; id uuid; employee uuid; employment public.hr_employments%ROWTYPE;
parent record; cfg record; columns_sql text; n integer; row_revision integer; key text; calendar_day jsonb; total_break numeric; interval_row jsonb; employer_timezone text; has_receipt boolean:=false; receipt_body jsonb;
BEGIN
 perms:=private.hr_permissions(s); IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR length(p_payload::text)>(CASE WHEN p_entity='import_batch' AND p_operation='apply' THEN 524288 ELSE 131072 END) THEN RAISE EXCEPTION 'HR_INVALID_COMMAND'; END IF;
 IF p_entity='import_batch' AND p_operation='apply' THEN RETURN private.hr_import_apply(p_request_id,p_payload); END IF;
 IF p_entity='employee_sector' AND p_operation='save' THEN RETURN private.hr_link_employee_sector(p_request_id,p_payload,p_expected_revision); END IF;
 IF p_operation NOT IN('save','transition','cancel','close','archive') THEN RAISE EXCEPTION 'HR_INVALID_OPERATION'; END IF;
 IF p_operation='transition' AND p_entity<>'vacation' OR p_operation='cancel' AND p_entity NOT IN('vacation','absence') OR p_operation='close' AND p_entity<>'absence' OR p_operation='archive' AND p_entity<>'scenario' THEN RAISE EXCEPTION 'HR_INVALID_OPERATION'; END IF;
 payload_hash:=encode(sha256(convert_to(jsonb_build_array(s,p_entity,p_operation,p_payload,p_expected_revision)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||p_request_id::text,0));
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.payload_hash<>payload_hash OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF;
  has_receipt:=true;
 END IF;
 perms:=private.hr_permissions(s); IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF; -- Recheck revocation after request-key wait.
 spec:=CASE p_entity
  WHEN 'employee' THEN jsonb_build_object('table','hr_employees','permission','manage_hr_records','fields','id,name,corporate_id,employer_id,operator_id,profile_id,active,source,source_key','defaults',jsonb_build_object('active',true,'source','manual'))
  WHEN 'employer' THEN jsonb_build_object('table','hr_employers','permission','manage_hr_records','fields','id,name,establishment_name,corporate_registration,timezone,calendar_id,collective_agreement,validated','defaults',jsonb_build_object('timezone','America/Sao_Paulo','validated',false))
  WHEN 'calendar' THEN jsonb_build_object('table','hr_calendars','permission','manage_hr_records','fields','id,name,timezone,days,validation_status,source','defaults',jsonb_build_object('timezone','America/Sao_Paulo','days','[]'::jsonb,'validation_status','pending'))
  WHEN 'employment' THEN jsonb_build_object('table','hr_employments','permission','manage_hr_records','fields','id,employee_id,employer_id,admission_date,termination_date,status,regime,calendar_id,collective_agreement,rules_version,source,validation_status','defaults',jsonb_build_object('status','pending','regime','pending','source','manual','validation_status','pending'))
  WHEN 'allocation' THEN jsonb_build_object('table','hr_allocations','permission','manage_schedules','fields','id,employee_id,employment_id,cell_id,cell_name,shift,machine_id,valid_from,valid_until,allocation_fraction','defaults',jsonb_build_object('allocation_fraction',1))
  WHEN 'schedule' THEN jsonb_build_object('table','hr_schedules','permission','manage_schedules','fields','id,employee_id,employment_id,allocation_id,cell_id,cell_name,shift,work_date,starts_at,ends_at,break_minutes,break_intervals,source','defaults',jsonb_build_object('break_minutes',0,'break_intervals','[]'::jsonb,'source','declared'))
  WHEN 'skill' THEN jsonb_build_object('table','hr_skills','permission','manage_schedules','fields','id,name,critical','defaults',jsonb_build_object('critical',false))
  WHEN 'employee_skill' THEN jsonb_build_object('table','hr_employee_skills','permission','manage_schedules','fields','id,employee_id,skill_id,valid_from,valid_until,validated_by,validation_status,source','defaults',jsonb_build_object('validation_status','pending'))
  WHEN 'vacation_period' THEN jsonb_build_object('table','hr_vacation_periods','permission','manage_hr_records','fields','id,employment_id,employee_id,acquisition_start,acquisition_end,concession_end,entitlement_days,validation_status,source,rules_version','defaults',jsonb_build_object('validation_status','pending'))
 WHEN 'vacation' THEN jsonb_build_object('table','hr_vacation_requests','permission','manage_hr_records','fields','id,employee_id,employment_id,period_id,start_date,end_date,status,abono_days,abono_request_date,consent_split,notice_date,payment_date,expected_return_at,actual_return_at,change_reason,source,projected,historical_status,historical_fact,compliance_status','defaults',jsonb_build_object('status','draft','abono_days',0,'consent_split',false,'source','manual','projected',true,'financial_status','pending','legal_validation','{}'::jsonb,'decision_versions','{}'::jsonb,'historical_fact',false,'compliance_status','pending'))
  WHEN 'absence' THEN jsonb_build_object('table','hr_absences','permission','manage_schedules','fields','id,employee_id,employment_id,allocation_id,cell_id,cell_name,starts_at,ends_at,type,status,expected_return_at,actual_return_at,source','defaults',jsonb_build_object('status','confirmed','source','declared'))
 WHEN 'capacity_model' THEN jsonb_build_object('table','hr_capacity_models','permission','manage_schedules','fields','id,cell_id,cell_name,shift,machine_id,product_family,metric_unit,model_type,rate_per_labor_hour,nominal_capacity,resource_capacity,material_capacity,blocking_coverage,min_staff,required_skill_ids,team_curve,calibration_source,calibration_sample,calibration_date,valid_from,valid_until,validation_status,planning_active,goal_distribution','defaults',jsonb_build_object('min_staff',1,'required_skill_ids','[]'::jsonb,'team_curve','[]'::jsonb,'validation_status','pending','blocking_coverage',false,'planning_active',true,'goal_distribution','collective'))
  WHEN 'scenario' THEN jsonb_build_object('table','hr_capacity_scenarios','permission','manage_schedules','fields','id,name,assumptions,results,input_versions,justification,status,planning_active','defaults',jsonb_build_object('assumptions','{}'::jsonb,'results','{}'::jsonb,'input_versions','{}'::jsonb,'status','draft','planning_active',true))
 WHEN 'import_batch' THEN jsonb_build_object('table','hr_import_batches','permission','manage_hr_records','fields','id,file_hash,source,importer_version,mapping','defaults',jsonb_build_object('mapping','{}'::jsonb,'imported_count',0,'pending_count',0,'rejected_count',0,'status','preview'))
 WHEN 'config' THEN jsonb_build_object('table','hr_workspace_settings','permission','manage_configuration','fields','id,pilot_enabled,official_approvals_enabled,rules_homologated,calendar_homologated,balances_homologated','defaults',jsonb_build_object('pilot_enabled',true,'official_approvals_enabled',false,'rules_homologated',false,'calendar_homologated',false,'balances_homologated',false))
  ELSE NULL END;
 IF spec IS NULL THEN RAISE EXCEPTION 'HR_INVALID_ENTITY'; END IF;
 IF NOT coalesce((perms->>(spec->>'permission'))::boolean,false)
  AND NOT (p_entity IN('allocation','schedule','skill','employee_skill','absence','capacity_model','scenario') AND (perms->>'manage_hr_records')::boolean) THEN
  RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501';
 END IF;
 IF p_entity<>'config' AND EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 allowed:=string_to_array(spec->>'fields',',');
 IF p_entity='capacity_model' AND p_payload ? 'goal_distribution' THEN
  IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
  IF jsonb_typeof(p_payload->'goal_distribution')<>'string' OR p_payload->>'goal_distribution' NOT IN('collective','equal') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
 END IF;
 IF p_entity IN('capacity_model','scenario') AND p_payload ? 'planning_active' THEN
  IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
  IF jsonb_typeof(p_payload->'planning_active')<>'boolean' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) x WHERE NOT x=ANY(allowed)) THEN RAISE EXCEPTION 'HR_FORBIDDEN_FIELD'; END IF;
 IF has_receipt THEN
  -- Replay is idempotent only while the actor still has its current purpose and
  -- resource scope. A stored receipt must never restore revoked RH access.
  receipt_body:=receipt.result->'record';
  employee:=CASE WHEN p_entity='employee' THEN (receipt_body->>'id')::uuid ELSE (receipt_body->>'employee_id')::uuid END;
  IF employee IS NOT NULL AND NOT private.hr_supervised_employee_in_sector(employee,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
  IF receipt_body->>'sector_id'<>s::text AND NOT (p_entity IN('employee','employment','vacation_period') AND private.hr_supervised_employee_in_sector(employee,s)) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
  IF receipt_body->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(receipt_body->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF employee IS NOT NULL AND NOT (perms->>'manage_hr_records')::boolean AND p_entity IN('allocation','schedule','employee_skill','absence') AND NOT private.hr_operational_person_visible(employee,s,receipt_body) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_CELL_SCOPE' USING ERRCODE='42501'; END IF;
  IF p_entity='vacation' AND (receipt_body->>'status' IN('approved','in_progress','completed') OR coalesce(receipt_body->'legal_validation','{}'::jsonb)<>'{}'::jsonb) AND NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN receipt.result;
 END IF;
 t:=spec->>'table'; id:=coalesce(nullif(p_payload->>'id','')::uuid,gen_random_uuid());
 IF p_entity='config' THEN id:=s; END IF;
 EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE %I=$1',t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO old_body USING id;
 IF old_body IS NOT NULL AND old_body->>'sector_id'<>s::text AND NOT (p_entity IN('employee','employment','vacation_period') AND private.hr_supervised_employee_in_sector(coalesce((old_body->>'employee_id')::uuid,id),s)) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 employee:=coalesce(nullif(p_payload->>'employee_id','')::uuid,nullif(old_body->>'employee_id','')::uuid,CASE WHEN p_entity='employee' THEN id END);
 IF employee IS NULL AND p_payload->>'employment_id' IS NOT NULL THEN SELECT r.employee_id INTO employee FROM public.hr_employments r WHERE r.id=(p_payload->>'employment_id')::uuid; END IF;
 IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_entity NOT IN('employee','config') AND employee IS NOT NULL AND NOT private.hr_supervised_employee_in_sector(employee,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 -- Lock the same person across every sector before sector revision/coverage locks.
 IF employee IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||employee::text,0)); END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=employee UNION SELECT s) affected ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||key,0));
 END LOOP;
 -- Re-read after waiting: versions must be checked against canonical current data.
 EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE %I=$1 FOR UPDATE',t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO old_body USING id;
 perms:=private.hr_permissions(s); IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF; -- Person/workspace wait is another auth boundary.
 IF (p_entity IN('capacity_model','scenario') AND p_payload ? 'planning_active' OR p_entity='capacity_model' AND p_payload ? 'goal_distribution') AND NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF NOT coalesce((perms->>(spec->>'permission'))::boolean,false) AND NOT (p_entity IN('allocation','schedule','skill','employee_skill','absence','capacity_model','scenario') AND (perms->>'manage_hr_records')::boolean) THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_entity<>'config' AND EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF old_body IS NULL THEN
  IF coalesce(p_expected_revision,0)<>0 OR p_operation<>'save' THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
  body:=coalesce(spec->'defaults','{}')||jsonb_build_object('id',id,'sector_id',s,'revision',1,'created_at',now(),'updated_at',now(),'created_by',actor)||p_payload;
 ELSE
  IF p_expected_revision IS NULL OR p_expected_revision<>(old_body->>'revision')::integer THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
  IF p_entity='vacation' AND (old_body->>'status' IN('approved','in_progress','completed') OR coalesce(old_body->'legal_validation','{}'::jsonb)<>'{}'::jsonb) AND NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
  body:=old_body||p_payload||jsonb_build_object('revision',(old_body->>'revision')::integer+1,'updated_at',now());
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['employee_id','employment_id','period_id','operator_id','profile_id','employer_id']) x WHERE old_body->>x IS NOT NULL AND body->>x IS DISTINCT FROM old_body->>x) THEN RAISE EXCEPTION 'HR_IDENTITY_LOCKED'; END IF;
 END IF;
 body:=body||jsonb_build_object('id',id,'sector_id',coalesce(old_body->'sector_id',to_jsonb(s)));
 FOREACH key IN ARRAY ARRAY['corporate_id','employer_id','operator_id','profile_id','calendar_id','machine_id','allocation_id','period_id','notice_date','payment_date','abono_request_date','valid_until','ends_at','termination_date','admission_date','collective_agreement','rules_version'] LOOP
  IF body->>key='' THEN body:=body||jsonb_build_object(key,NULL); END IF;
 END LOOP;
 IF employee IS NOT NULL AND p_entity<>'employee' THEN body:=body||jsonb_build_object('employee_id',employee); END IF;
 IF body->>'shift' IN('1','2','3') THEN body:=body||jsonb_build_object('shift',(body->>'shift')||'º Turno'); END IF;
 IF p_entity='vacation' AND body->>'status'='under_review' THEN body:=body||jsonb_build_object('status','in_review'); END IF;
 IF p_entity='absence' AND body->>'status'='open' THEN body:=body||jsonb_build_object('status','confirmed'); END IF;
 IF p_entity='schedule' AND body ? 'break_intervals' THEN
  body:=body||jsonb_build_object('break_intervals',(SELECT coalesce(jsonb_agg(CASE WHEN b ? 'start' AND b ? 'end' THEN jsonb_build_object('starts_at',b->'start','ends_at',b->'end') ELSE b END),'[]'::jsonb) FROM jsonb_array_elements(body->'break_intervals') b));
 END IF;
 IF p_operation='cancel' THEN body:=body||jsonb_build_object('status','cancelled'); END IF;
 IF p_operation='archive' THEN body:=body||jsonb_build_object('status','archived'); END IF;
 IF p_operation='close' AND p_entity='absence' THEN body:=body||jsonb_build_object('status','closed'); END IF;
 IF body ? 'employee_id' AND old_body IS NULL AND (body->>'employee_id')::uuid<>employee THEN RAISE EXCEPTION 'HR_IDENTITY_LOCKED'; END IF;
 IF p_entity='config' THEN
  IF coalesce((body->>'official_approvals_enabled')::boolean,false) AND NOT ((perms->>'manage_hr_records')::boolean AND (perms->>'approve_vacations')::boolean AND coalesce((body->>'rules_homologated')::boolean,false) AND coalesce((body->>'calendar_homologated')::boolean,false) AND coalesce((body->>'balances_homologated')::boolean,false)) THEN RAISE EXCEPTION 'HR_OFFICIAL_APPROVAL_NOT_HOMOLOGATED'; END IF;
  IF NOT (perms->>'manage_hr_records')::boolean AND EXISTS(SELECT 1 FROM unnest(ARRAY['rules_homologated','calendar_homologated','balances_homologated']) x WHERE body->x='true'::jsonb AND old_body->x IS DISTINCT FROM body->x) THEN RAISE EXCEPTION 'HR_HOMOLOGATION_REQUIRES_RH'; END IF;
  body:=body-'id'||jsonb_build_object('updated_by',actor);
 END IF;
 IF p_entity='employee' THEN
  IF body->>'operator_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sector_operators WHERE sector_id=s AND operator_id=(body->>'operator_id')::uuid) THEN RAISE EXCEPTION 'HR_OPERATOR_OUTSIDE_SECTOR'; END IF;
  IF body->>'profile_id' IS NOT NULL AND (body->>'profile_id')::uuid<>actor AND NOT EXISTS(SELECT 1 FROM public.sector_profiles WHERE sector_id=s AND profile_id=(body->>'profile_id')::uuid) THEN RAISE EXCEPTION 'HR_PROFILE_OUTSIDE_SECTOR'; END IF;
 END IF;
 IF body->>'timezone' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=body->>'timezone') THEN RAISE EXCEPTION 'HR_INVALID_TIMEZONE'; END IF;
 IF body->>'employer_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_employers r WHERE r.id=(body->>'employer_id')::uuid AND r.sector_id=s) THEN RAISE EXCEPTION 'HR_EMPLOYER_OUTSIDE_SECTOR'; END IF;
 IF body->>'calendar_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_calendars r WHERE r.id=(body->>'calendar_id')::uuid AND r.sector_id=s) THEN RAISE EXCEPTION 'HR_CALENDAR_OUTSIDE_SECTOR'; END IF;
 IF body->>'employment_id' IS NOT NULL THEN
  SELECT r.* INTO employment FROM public.hr_employments r WHERE r.id=(body->>'employment_id')::uuid AND r.employee_id=employee;
  IF NOT FOUND OR NOT private.hr_supervised_employee_in_sector(employment.employee_id,s) THEN RAISE EXCEPTION 'HR_EMPLOYMENT_MISMATCH'; END IF;
  SELECT coalesce(e.timezone,'America/Sao_Paulo') INTO employer_timezone FROM public.hr_employers e WHERE e.id=employment.employer_id;
  employer_timezone:=coalesce(employer_timezone,'America/Sao_Paulo');
  IF p_entity IN('schedule','absence','vacation','allocation') AND employment.admission_date IS NOT NULL AND coalesce(nullif(body->>'work_date','')::date,nullif(body->>'start_date','')::date,(nullif(body->>'starts_at','')::timestamptz AT TIME ZONE employer_timezone)::date,nullif(body->>'valid_from','')::date)<employment.admission_date THEN RAISE EXCEPTION 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; END IF;
  IF p_entity IN('schedule','absence','vacation','allocation') AND employment.termination_date IS NOT NULL AND coalesce(nullif(body->>'end_date','')::date,(nullif(body->>'ends_at','')::timestamptz AT TIME ZONE employer_timezone)::date,nullif(body->>'valid_until','')::date,'infinity'::date)>employment.termination_date THEN RAISE EXCEPTION 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; END IF;
 END IF;
 IF employee IS NOT NULL AND NOT (perms->>'manage_hr_records')::boolean AND p_entity IN('allocation','schedule','employee_skill','absence') AND NOT private.hr_operational_person_visible(employee,s,body) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_CELL_SCOPE' USING ERRCODE='42501'; END IF;
 IF body->>'cell_id' IS NOT NULL THEN
  SELECT c.id,c.name INTO parent FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE c.id=(body->>'cell_id')::uuid AND sc.sector_id=s;
  IF NOT FOUND OR NOT private.hr_cell_visible(s,parent.id) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF body->>'cell_name' IS NOT NULL AND body->>'cell_name'<>parent.name THEN RAISE EXCEPTION 'HR_CELL_IDENTITY_MISMATCH'; END IF;
  body:=body||jsonb_build_object('cell_name',parent.name);
 END IF;
 IF body->>'machine_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.production_machines m WHERE m.id=(body->>'machine_id')::uuid AND m.cell_name=body->>'cell_name' AND private.ws_matches_in_sector(s,'production_machines',to_jsonb(m))) THEN RAISE EXCEPTION 'HR_MACHINE_OUTSIDE_SCOPE'; END IF;
 IF body->>'allocation_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.id=(body->>'allocation_id')::uuid AND a.employee_id=employee AND a.employment_id=employment.id AND a.sector_id=s AND (body->>'cell_id' IS NULL OR a.cell_id=(body->>'cell_id')::uuid)
  AND a.valid_from<=coalesce((body->>'work_date')::date,((body->>'starts_at')::timestamptz AT TIME ZONE coalesce((SELECT e.timezone FROM public.hr_employers e WHERE e.id=employment.employer_id),'America/Sao_Paulo'))::date)
  AND coalesce(a.valid_until,'infinity'::date)>=coalesce((body->>'work_date')::date,((body->>'starts_at')::timestamptz AT TIME ZONE coalesce((SELECT e.timezone FROM public.hr_employers e WHERE e.id=employment.employer_id),'America/Sao_Paulo'))::date)) THEN RAISE EXCEPTION 'HR_ALLOCATION_MISMATCH'; END IF;
 IF p_entity='calendar' THEN
  IF jsonb_typeof(body->'days')<>'array' OR jsonb_array_length(body->'days')>3660 THEN RAISE EXCEPTION 'HR_INVALID_CALENDAR'; END IF;
  FOR calendar_day IN SELECT * FROM jsonb_array_elements(body->'days') LOOP
   IF calendar_day->>'date' IS NULL OR EXISTS(SELECT 1 FROM jsonb_object_keys(calendar_day) x WHERE x NOT IN('date','is_workday','holiday','weekly_rest','compensatory_rest','label')) THEN RAISE EXCEPTION 'HR_INVALID_CALENDAR'; END IF;
   PERFORM (calendar_day->>'date')::date;
   IF EXISTS(SELECT 1 FROM unnest(ARRAY['is_workday','holiday','weekly_rest','compensatory_rest']) x WHERE calendar_day ? x AND jsonb_typeof(calendar_day->x)<>'boolean') THEN RAISE EXCEPTION 'HR_INVALID_CALENDAR'; END IF;
  END LOOP;
  IF (SELECT count(*)<>count(DISTINCT x->>'date') FROM jsonb_array_elements(body->'days') x) THEN RAISE EXCEPTION 'HR_DUPLICATE_CALENDAR_DATE'; END IF;
 END IF;
 IF p_entity='schedule' THEN
  IF ((body->>'starts_at')::timestamptz AT TIME ZONE employer_timezone)::date<>(body->>'work_date')::date THEN RAISE EXCEPTION 'HR_SCHEDULE_CIVIL_DATE_MISMATCH'; END IF;
  IF EXISTS(SELECT 1 FROM public.hr_schedules r WHERE r.employee_id=employee AND r.id<>id AND tstzrange(r.starts_at,r.ends_at,'[)')&&tstzrange((body->>'starts_at')::timestamptz,(body->>'ends_at')::timestamptz,'[)')) THEN RAISE EXCEPTION 'HR_PERSON_DOUBLE_BOOKED'; END IF;
  IF coalesce((body->>'break_minutes')::integer,0)>0 AND jsonb_array_length(body->'break_intervals')=0 THEN RAISE EXCEPTION 'HR_BREAK_INTERVALS_REQUIRED'; END IF;
  total_break:=0;
  FOR interval_row IN SELECT * FROM jsonb_array_elements(body->'break_intervals') LOOP
   IF interval_row->>'starts_at' IS NULL OR interval_row->>'ends_at' IS NULL OR (interval_row->>'starts_at')::timestamptz<(body->>'starts_at')::timestamptz OR (interval_row->>'ends_at')::timestamptz>(body->>'ends_at')::timestamptz OR (interval_row->>'ends_at')::timestamptz<=(interval_row->>'starts_at')::timestamptz THEN RAISE EXCEPTION 'HR_INVALID_BREAK_INTERVAL'; END IF;
   total_break:=total_break+extract(epoch FROM (interval_row->>'ends_at')::timestamptz-(interval_row->>'starts_at')::timestamptz)/60;
  END LOOP;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(body->'break_intervals') WITH ORDINALITY a(x,n) JOIN jsonb_array_elements(body->'break_intervals') WITH ORDINALITY b(x,n) ON a.n<b.n WHERE tstzrange((a.x->>'starts_at')::timestamptz,(a.x->>'ends_at')::timestamptz,'[)')&&tstzrange((b.x->>'starts_at')::timestamptz,(b.x->>'ends_at')::timestamptz,'[)')) OR total_break<>coalesce((body->>'break_minutes')::numeric,0) THEN RAISE EXCEPTION 'HR_BREAK_DURATION_MISMATCH'; END IF;
 END IF;
 IF p_entity='allocation' THEN
  IF EXISTS(WITH windows AS (
    SELECT r.valid_from,r.valid_until,r.allocation_fraction FROM public.hr_allocations r WHERE r.employee_id=employee AND r.id<>id AND r.shift=body->>'shift'
    UNION ALL SELECT (body->>'valid_from')::date,nullif(body->>'valid_until','')::date,(body->>'allocation_fraction')::numeric
   ), edges AS (SELECT valid_from d FROM windows UNION SELECT valid_until+1 FROM windows WHERE valid_until IS NOT NULL)
   SELECT 1 FROM edges e WHERE e.d>=(body->>'valid_from')::date AND e.d<=coalesce(nullif(body->>'valid_until','')::date,'infinity'::date)
    AND (SELECT sum(allocation_fraction) FROM windows w WHERE w.valid_from<=e.d AND coalesce(w.valid_until,'infinity'::date)>=e.d)>1) THEN RAISE EXCEPTION 'HR_PERSON_OVERALLOCATED'; END IF;
 END IF;
 IF p_entity='employee_skill' THEN
  IF NOT EXISTS(SELECT 1 FROM public.hr_skills r WHERE r.id=(body->>'skill_id')::uuid AND r.sector_id=s) THEN RAISE EXCEPTION 'HR_SKILL_OUTSIDE_SECTOR'; END IF;
  IF body->>'validation_status'='validated' THEN body:=body||jsonb_build_object('validated_by',actor); END IF;
 END IF;
 IF p_entity='capacity_model' THEN
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(body->'required_skill_ids') x WHERE NOT EXISTS(SELECT 1 FROM public.hr_skills r WHERE r.id=x::uuid AND r.sector_id=s)) THEN RAISE EXCEPTION 'HR_SKILL_OUTSIDE_SECTOR'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(body->'team_curve') x WHERE jsonb_typeof(x->'staff')<>'number' OR jsonb_typeof(x->'capacity')<>'number' OR (x->>'staff')::integer<0 OR (x->>'capacity')::numeric<0 OR EXISTS(SELECT 1 FROM jsonb_object_keys(x) k WHERE k NOT IN('staff','capacity'))) THEN RAISE EXCEPTION 'HR_INVALID_TEAM_CURVE'; END IF;
 END IF;
 IF p_entity='absence' THEN
  IF body->>'actual_return_at' IS NOT NULL AND (body->>'actual_return_at')::timestamptz>now() THEN RAISE EXCEPTION 'HR_RETURN_NOT_YET_CONFIRMED'; END IF;
  IF body->>'type'='afastamento' AND NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_RESTRICTED_ABSENCE_TYPE' USING ERRCODE='42501'; END IF;
  IF body->>'status' NOT IN('draft','cancelled') AND EXISTS(SELECT 1 FROM public.hr_absences r WHERE r.employee_id=employee AND r.id<>id AND r.status IN('confirmed','closed') AND tstzrange(r.starts_at,coalesce(r.ends_at,'infinity'::timestamptz),'[)')&&tstzrange((body->>'starts_at')::timestamptz,coalesce(nullif(body->>'ends_at','')::timestamptz,'infinity'::timestamptz),'[)')) THEN RAISE EXCEPTION 'HR_DUPLICATE_ABSENCE'; END IF;
 END IF;
 IF p_entity='vacation' THEN
  IF body->>'period_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_vacation_periods r WHERE r.id=(body->>'period_id')::uuid AND r.employment_id=employment.id AND r.employee_id=employee) THEN RAISE EXCEPTION 'HR_PERIOD_MISMATCH'; END IF;
  IF body->>'status' IN('approved','in_progress','completed') THEN
   IF NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
   body:=body||private.hr_validate_vacation(body,employee,s);
   IF old_body->>'status' NOT IN('approved','in_progress','completed') AND (body->>'start_date')::date<(now() AT TIME ZONE employer_timezone)::date THEN RAISE EXCEPTION 'HR_HISTORICAL_REVIEW_REQUIRED'; END IF;
   IF old_body->>'status' IN('approved','in_progress') AND (old_body->>'start_date')::date<=(now() AT TIME ZONE employer_timezone)::date AND body->>'start_date' IS DISTINCT FROM old_body->>'start_date' THEN RAISE EXCEPTION 'HR_CANNOT_RETURN_CONSUMED_DAYS'; END IF;
   IF body->>'status'='completed' AND ((body->>'end_date')::date>=(now() AT TIME ZONE employer_timezone)::date OR body->>'actual_return_at' IS NULL OR (body->>'actual_return_at')::timestamptz>now() OR ((body->>'actual_return_at')::timestamptz AT TIME ZONE employer_timezone)::date<=(body->>'end_date')::date) THEN RAISE EXCEPTION 'HR_RETURN_CONFIRMATION_REQUIRED'; END IF;
  END IF;
  IF old_body IS NULL AND body->>'status'<>'draft' THEN RAISE EXCEPTION 'HR_INVALID_VACATION_TRANSITION'; END IF;
  IF old_body IS NOT NULL AND body->>'status' IS DISTINCT FROM old_body->>'status' AND NOT (
   (old_body->>'status'='draft' AND body->>'status' IN('requested','cancelled')) OR
   (old_body->>'status'='requested' AND body->>'status' IN('in_review','approved','rejected','cancelled')) OR
   (old_body->>'status'='in_review' AND body->>'status' IN('approved','rejected','cancelled')) OR
   (old_body->>'status'='approved' AND body->>'status' IN('in_progress','completed','cancelled')) OR
   (old_body->>'status'='in_progress' AND body->>'status' IN('completed','cancelled'))) THEN RAISE EXCEPTION 'HR_INVALID_VACATION_TRANSITION'; END IF;
  IF old_body->>'status' IN('cancelled','rejected') AND body IS DISTINCT FROM old_body THEN RAISE EXCEPTION 'HR_TERMINAL_REQUEST'; END IF;

  IF old_body->>'status' IN('approved','in_progress','completed') THEN
   IF body->>'employment_id' IS DISTINCT FROM old_body->>'employment_id' OR body->>'period_id' IS DISTINCT FROM old_body->>'period_id' THEN
    RAISE EXCEPTION 'HR_OFFICIAL_PERIOD_LOCKED';
   END IF;
   IF body->>'start_date' IS DISTINCT FROM old_body->>'start_date' OR body->>'end_date' IS DISTINCT FROM old_body->>'end_date' OR body->>'status'='cancelled' THEN
    -- A new reason is required for each date correction/cancellation; an old
    -- saved reason cannot silently authorize another change via a tiny patch.
    IF length(btrim(coalesce(p_payload->>'change_reason',''))) < 10 OR length(p_payload->>'change_reason') > 2000 THEN
     RAISE EXCEPTION 'HR_VACATION_CHANGE_REASON_REQUIRED';
    END IF;
   END IF;
  END IF;
  IF old_body->>'payment_date' IS NOT NULL AND (body->>'abono_days')::numeric<(old_body->>'abono_days')::numeric THEN RAISE EXCEPTION 'HR_PAID_ABONO_LOCKED'; END IF;
 END IF;
 IF p_entity='scenario' AND NOT (old_body IS NOT NULL AND p_operation='save' AND p_payload ? 'planning_active' AND NOT EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) x WHERE x NOT IN('id','planning_active'))) THEN
  IF body->'input_versions'->>'workspace_revision' IS NOT NULL AND (body->'input_versions'->>'workspace_revision')::integer<>(SELECT revision FROM public.hr_workspace_settings WHERE sector_id=s) THEN RAISE EXCEPTION 'HR_SCENARIO_INPUT_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 IF old_body IS NULL THEN
  EXECUTE format('INSERT INTO public.%I SELECT * FROM jsonb_populate_record(NULL::public.%I,$1) RETURNING to_jsonb(%I)',t,t,t) INTO result USING body;
 ELSE
  SELECT string_agg(format('%I',attname),',' ORDER BY attnum) INTO columns_sql FROM pg_attribute WHERE attrelid=format('public.%I',t)::regclass AND attnum>0 AND NOT attisdropped;
  EXECUTE format('UPDATE public.%I r SET (%s)=(SELECT %s FROM jsonb_populate_record(NULL::public.%I,$1)) WHERE %I=$2 RETURNING to_jsonb(r)',t,columns_sql,columns_sql,t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO result USING body,id;
 END IF;
 IF p_entity='employee' AND old_body IS NULL THEN INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(id,s); END IF;
 IF p_entity='vacation' THEN
  PERFORM private.hr_reconcile_vacation_ledger(old_body,result,p_request_id);
  DELETE FROM public.hr_vacation_segments WHERE request_id=id;
  INSERT INTO public.hr_vacation_segments(request_id,period_id,start_date,end_date) VALUES(id,(body->>'period_id')::uuid,(body->>'start_date')::date,(body->>'end_date')::date);
 END IF;
 IF p_entity='vacation_period' AND body->>'entitlement_days' IS NOT NULL AND body->>'validation_status'='validated' THEN
  -- Credits are explicit imported/entered evidence, including legitimate zero.
  -- Plans never reserve or consume. Homologated official grants use the ledger.
  total_break:=(body->>'entitlement_days')::numeric-coalesce((SELECT sum(days) FROM public.hr_vacation_ledger WHERE period_id=id AND movement IN('credit','adjustment')),0);
  IF total_break<>0 THEN INSERT INTO public.hr_vacation_ledger(sector_id,period_id,operation_key,movement,days,created_by) VALUES(s,id,p_request_id::text||'/entitlement',CASE WHEN old_body IS NULL THEN 'credit' ELSE 'adjustment' END,total_break,actor); END IF;
  IF (SELECT coalesce(sum(CASE WHEN movement IN('credit','adjustment') THEN days WHEN movement IN('reserve','abono') THEN -days WHEN movement='release' THEN days ELSE 0 END),0) FROM public.hr_vacation_ledger WHERE period_id=id)<0 THEN RAISE EXCEPTION 'HR_BALANCE_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=employee UNION SELECT s) affected ORDER BY 1 LOOP
  IF p_entity='config' AND key=s::text THEN n:=(result->>'revision')::integer;
  ELSE INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(key::uuid,1,now(),actor) ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n; END IF;
  IF key=s::text THEN row_revision:=n; END IF;
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(key::uuid,n,p_entity,id,(result->>'revision')::integer);
 END LOOP;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,p_entity,id,(result->>'revision')::integer,actor,p_operation,old_body,result);
 result:=jsonb_build_object('entity',p_entity,'record',result,'revision',row_revision,'request_id',p_request_id);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,payload_hash,result,now());
 RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION private.hr_validate_vacation(p_body jsonb, p_employee uuid, p_sector uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE e public.hr_employments%ROWTYPE; p public.hr_vacation_periods%ROWTYPE; c public.hr_calendars%ROWTYPE;
 cfg public.hr_workspace_settings%ROWTYPE; employer public.hr_employers%ROWTYPE; d date; day_data jsonb;
 start_day date:=(p_body->>'start_date')::date; end_day date:=(p_body->>'end_date')::date;
 today date; duration integer; other_count integer; other_longest integer; other_abono numeric; cash numeric:=coalesce((p_body->>'abono_days')::numeric,0);
BEGIN
 SELECT * INTO cfg FROM public.hr_workspace_settings WHERE sector_id=p_sector;
 IF cfg.official_approvals_enabled IS DISTINCT FROM true OR cfg.rules_homologated IS DISTINCT FROM true OR cfg.calendar_homologated IS DISTINCT FROM true OR cfg.balances_homologated IS DISTINCT FROM true THEN RAISE EXCEPTION 'HR_OFFICIAL_APPROVAL_NOT_HOMOLOGATED'; END IF;
 SELECT * INTO e FROM public.hr_employments WHERE id=(p_body->>'employment_id')::uuid AND employee_id=p_employee;
 SELECT * INTO p FROM public.hr_vacation_periods WHERE id=(p_body->>'period_id')::uuid AND employment_id=e.id FOR UPDATE;
 SELECT * INTO employer FROM public.hr_employers WHERE id=e.employer_id;
 SELECT * INTO c FROM public.hr_calendars WHERE id=e.calendar_id;
 IF e.validation_status IS DISTINCT FROM 'validated' OR e.status<>'active' OR employer.validated IS DISTINCT FROM true OR c.validation_status IS DISTINCT FROM 'validated' OR c.timezone IS DISTINCT FROM employer.timezone OR nullif(btrim(e.collective_agreement),'') IS NULL THEN RAISE EXCEPTION 'HR_CONTRACT_OR_CALENDAR_PENDING'; END IF;
 IF upper(e.regime)<>'CLT' OR p.validation_status IS DISTINCT FROM 'validated' OR p.rules_version IS DISTINCT FROM e.rules_version OR p.entitlement_days NOT IN(0,12,18,24,30) THEN RAISE EXCEPTION 'HR_REGIME_OR_ENTITLEMENT_PENDING'; END IF;
 today:=(now() AT TIME ZONE c.timezone)::date;
 IF p_body->>'payment_date' IS NOT NULL AND (p_body->>'payment_date')::date>today THEN RAISE EXCEPTION 'HR_PAYMENT_NOT_YET_CONFIRMED'; END IF;
 IF p.acquisition_end>=today OR start_day<=p.acquisition_end OR end_day>p.concession_end THEN RAISE EXCEPTION 'HR_OUTSIDE_CONCESSION_WINDOW'; END IF;
 IF e.admission_date>start_day OR e.termination_date IS NOT NULL AND e.termination_date<end_day THEN RAISE EXCEPTION 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; END IF;
 IF p_body->>'notice_date' IS NULL OR (p_body->>'notice_date')::date>start_day-30 OR (p_body->>'notice_date')::date>today THEN RAISE EXCEPTION 'HR_NOTICE_TOO_SHORT'; END IF;
 IF cash<>trunc(cash) OR cash>floor(p.entitlement_days/3) OR cash>0 AND (p_body->>'abono_request_date' IS NULL OR (p_body->>'abono_request_date')::date>p.acquisition_end-15 OR (p_body->>'abono_request_date')::date>today) THEN RAISE EXCEPTION 'HR_ABONO_INVALID'; END IF;
 FOR d IN SELECT generate_series(start_day,start_day+2,interval '1 day')::date LOOP
  SELECT x INTO day_data FROM jsonb_array_elements(c.days) x WHERE x->>'date'=d::text;
  IF day_data IS NULL OR NOT (day_data ?& ARRAY['is_workday','holiday','weekly_rest','compensatory_rest']) THEN RAISE EXCEPTION 'HR_CALENDAR_DATE_PENDING'; END IF;
  IF day_data->'holiday'='true'::jsonb OR day_data->'weekly_rest'='true'::jsonb OR day_data->'compensatory_rest'='true'::jsonb OR d=start_day AND day_data->'is_workday'<>'true'::jsonb THEN RAISE EXCEPTION 'HR_VACATION_START_RESTRICTED'; END IF;
 END LOOP;
 duration:=end_day-start_day+1;
 SELECT count(*)::integer,max(CASE WHEN r.status='cancelled' THEN (SELECT coalesce(sum(days),0)::integer FROM public.hr_vacation_ledger WHERE request_id=r.id AND movement='consume') ELSE r.end_date-r.start_date+1 END),coalesce(sum(r.abono_days),0)
  INTO other_count,other_longest,other_abono FROM public.hr_vacation_requests r WHERE r.period_id=p.id AND r.id<>(p_body->>'id')::uuid
   AND (r.status IN('approved','in_progress','completed') OR EXISTS(SELECT 1 FROM public.hr_vacation_ledger WHERE request_id=r.id AND movement='consume'));
 IF cash+other_abono>floor(p.entitlement_days/3) THEN RAISE EXCEPTION 'HR_ABONO_INVALID'; END IF;
 IF other_count>=3 OR (other_count>0 OR duration<p.entitlement_days-cash-other_abono) AND (p_body->>'consent_split')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'HR_SPLIT_CONSENT_REQUIRED'; END IF;
 IF NOT (other_count=0 AND duration=p.entitlement_days-cash) AND (duration<5 OR greatest(duration,coalesce(other_longest,0))<14) THEN RAISE EXCEPTION 'HR_INVALID_SPLIT'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_vacation_requests r WHERE r.employee_id=p_employee AND r.id<>(p_body->>'id')::uuid AND r.status IN('approved','in_progress','completed') AND daterange(r.start_date,r.end_date+1,'[)')&&daterange(start_day,end_day+1,'[)')) THEN RAISE EXCEPTION 'HR_VACATION_OVERLAP'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_absences a WHERE a.employee_id=p_employee AND a.status IN('confirmed','closed') AND tstzrange(a.starts_at,coalesce(a.ends_at,'infinity'::timestamptz),'[)')&&tstzrange(start_day::timestamp AT TIME ZONE c.timezone,(end_day+1)::timestamp AT TIME ZONE c.timezone,'[)')) THEN RAISE EXCEPTION 'HR_VACATION_ABSENCE_OVERLAP'; END IF;
 PERFORM private.hr_check_vacation_coverage(p_body,p_employee,c.timezone);
 RETURN jsonb_build_object('legal_validation',jsonb_build_object('profile','CLT individual','rule_version',p.rules_version,'checked_at',now(),'calendar_id',c.id),
  'decision_versions',jsonb_build_object('employment',e.revision,'period',p.revision,'calendar',c.revision,'workspace',cfg.revision),
  'financial_status',CASE WHEN p_body->>'payment_date' IS NULL THEN CASE WHEN today>=start_day-2 THEN 'late' ELSE 'pending' END WHEN (p_body->>'payment_date')::date>start_day-2 THEN 'late' ELSE 'paid' END,
  'projected',false);
END $function$;
CREATE OR REPLACE FUNCTION private.manual_daily_report(p_date date, p_body jsonb, p_expected_revision integer, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
#variable_conflict use_variable
<<report_api>>
declare
 s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); profile record; can_write boolean; allowed boolean;
 rep private.manual_daily_reports%rowtype; receipt private.manual_daily_report_receipts%rowtype;
 row_body jsonb; canonical jsonb; absence jsonb; previous_absence private.manual_daily_report_absences%rowtype;
 row_key text; shift_name text; cell_name text; cell_id uuid; unit_name text; amount numeric; total_amount numeric;
 entry_id uuid; touched uuid[]:='{}'; seen text[]:='{}'; absence_key text; absence_id uuid; old_snapshot jsonb;
 start_day date; end_day date; normalized_rows jsonb:='[]'; normalized_absences jsonb:='[]'; result jsonb; h text;
 machine_id uuid; machines jsonb; employee_name text; employee_id uuid; operator_id uuid; preferences jsonb; persons jsonb; cells jsonb; leaves jsonb;
 begin
 select p.role,p.permissions,p.active into profile from public.profiles p where p.id=actor;
 allowed:=profile.role='admin' or case when profile.permissions ? 'view_daily_summary' then profile.permissions->'view_daily_summary'='true'::jsonb else profile.permissions->'view_dashboards'='true'::jsonb end;
 if actor is null or profile.active is distinct from true or s is null or not coalesce(allowed,false) or not private.sector_can_read(s) then raise exception 'MANUAL_REPORT_ACCESS_DENIED' using errcode='42501'; end if;
 can_write:=profile.role='admin' or profile.permissions->'register_production'='true'::jsonb or profile.permissions->'register_manual_production'='true'::jsonb;
 if p_date is null or p_date<'2000-01-01' or p_date>'2100-12-31' then raise exception 'MANUAL_REPORT_INVALID'; end if;
 if p_body is not null then
  if not coalesce(can_write,false) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
  if p_date>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'MANUAL_REPORT_FUTURE'; end if;
  if p_request_id is null or jsonb_typeof(p_body)<>'object' or length(p_body::text)>262144 or (p_body->>'date') is distinct from p_date::text or jsonb_typeof(p_body->'rows') is distinct from 'array' or jsonb_array_length(p_body->'rows')>100 or jsonb_typeof(p_body->'absences') is distinct from 'array' or jsonb_array_length(p_body->'absences')>200 or jsonb_typeof(p_body->'supervisors') is distinct from 'object' or coalesce(p_body->>'shift','') not in ('1º Turno','2º Turno','3º Turno') then raise exception 'MANUAL_REPORT_INVALID'; end if;
  -- Free text belongs only to the audited report body, never numeric production.
  if p_body ? 'customMessages' then
   if jsonb_typeof(p_body->'customMessages') is distinct from 'object' then raise exception 'MANUAL_REPORT_MESSAGE_INVALID'; end if;
   if exists(select 1 from jsonb_each(p_body->'customMessages') entry
    where entry.key not in ('1º Turno','2º Turno','3º Turno')
     or jsonb_typeof(entry.value) is distinct from 'string'
     or length(entry.value#>>'{}')>10000) then raise exception 'MANUAL_REPORT_MESSAGE_INVALID'; end if;
  end if;
  h:=encode(sha256(convert_to(jsonb_build_array(s,p_date,p_expected_revision,p_body)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('manual-report-request/'||actor::text||'/'||p_request_id::text,0));
  if private.ws_requested_sector() is distinct from s or not exists(select 1 from public.profiles p where p.id=actor and p.active and (p.role='admin' or ((case when p.permissions ? 'view_daily_summary' then p.permissions->'view_daily_summary'='true'::jsonb else p.permissions->'view_dashboards'='true'::jsonb end) and (p.permissions->'register_production'='true'::jsonb or p.permissions->'register_manual_production'='true'::jsonb)))) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
  select * into receipt from private.manual_daily_report_receipts where actor_id=actor and request_id=p_request_id;
  if found then
   if receipt.sector_id<>s or receipt.payload_hash<>h then raise exception 'MANUAL_REPORT_INVALID'; end if;
   return jsonb_set(receipt.result, '{people}', private.manual_daily_report_roster(s,p_date)) || private.manual_report_supervisor_defaults(s,p_date);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('manual-report-sector/'||s::text,0));
  if private.ws_requested_sector() is distinct from s or not exists(select 1 from public.profiles p where p.id=actor and p.active and (p.role='admin' or ((case when p.permissions ? 'view_daily_summary' then p.permissions->'view_daily_summary'='true'::jsonb else p.permissions->'view_dashboards'='true'::jsonb end) and (p.permissions->'register_production'='true'::jsonb or p.permissions->'register_manual_production'='true'::jsonb)))) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
 end if;
 select * into rep from private.manual_daily_reports r where r.sector_id=s and r.productive_date=p_date for update;
 if p_body is not null then
  if coalesce(rep.revision,0) is distinct from p_expected_revision then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
  -- Normalize all fields on the server. Built-in product and detail semantics cannot be changed by clients.
  for row_body in select value from jsonb_array_elements(p_body->'rows') loop
   row_key:=row_body->>'key';
   if row_key is null or row_key=any(seen) or length(row_key)>80 then raise exception 'MANUAL_REPORT_INVALID'; end if;
   seen:=array_append(seen,row_key);
   select c.definition into canonical from private.manual_daily_report_catalog c where c.row_key=report_api.row_key;
   if canonical is null then
    if row_key !~ '^custom-[0-9a-f-]{36}$' or nullif(btrim(row_body->>'label'),'') is null or length(row_body->>'label')>120 then raise exception 'MANUAL_REPORT_INVALID'; end if;
    canonical:=jsonb_build_object('key',row_key,'label',row_body->>'label','section',row_body->>'section','unit',row_body->>'unit','kind','production');
   end if;
   row_body:=row_body||canonical;
   unit_name:=row_body->>'unit';
   if coalesce(unit_name,'') not in ('sheets','meters','pieces','covers','units') or jsonb_typeof(row_body->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(row_body->'values') k where k not in ('1º Turno','2º Turno','3º Turno')) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   cell_id:=nullif(row_body->>'cell_id','')::uuid;
   if cell_id is not null then
    select c.name into cell_name from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.id=cell_id and c.active and public.profile_can_access_cell(c.name);
    if cell_name is null then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
    if row_body->>'kind' in ('production','product') and unit_name not in ('covers',public.production_metric_unit_for_cell(cell_name,null,null)) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   end if;
   machine_id:=nullif(row_body->>'machine_id','')::uuid;
   if machine_id is not null and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and m.cell_name=cell_name and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
   total_amount:=0;
   for shift_name in select jsonb_object_keys(row_body->'values') loop
    amount:=nullif(row_body->'values'->>shift_name,'')::numeric;
    if amount is not null and (amount<0 or amount>999999999 or amount='NaN'::numeric or unit_name<>'meters' and amount<>trunc(amount)) then raise exception 'MANUAL_REPORT_INVALID'; end if;
    total_amount:=total_amount+coalesce(amount,0);
   end loop;
   amount:=nullif(row_body->>'total','')::numeric;
   if amount is not null and (amount<0 or amount>999999999 or amount='NaN'::numeric or unit_name<>'meters' and amount<>trunc(amount) or exists(select 1 from jsonb_each_text(row_body->'values') where value is not null and value<>'') and abs(amount-total_amount)>.001) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   normalized_rows:=normalized_rows||jsonb_build_array(row_body);
  end loop;
  seen:='{}';
  for absence in select value from jsonb_array_elements(p_body->'absences') loop
   absence_id:=(absence->>'id')::uuid; employee_id:=nullif(absence->>'employee_id','')::uuid; operator_id:=nullif(absence->>'operator_id','')::uuid;
   if absence_id is null or coalesce(absence->>'type','') not in ('falta','parcial','afastamento') or coalesce(absence->>'shift','') not in ('1º Turno','2º Turno','3º Turno') or nullif(btrim(absence->>'name'),'') is null or nullif(btrim(absence->>'reason'),'') is null or length(absence->>'reason')>2000 or nullif(btrim(absence->>'cell_name'),'') is null then raise exception 'MANUAL_REPORT_INVALID'; end if;
   if employee_id is not null then
    select e.name into employee_name from public.hr_employees e where e.id=employee_id and e.active and (e.sector_id=s or private.hr_employee_in_sector(e.id,s));
    if employee_name is null then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
    absence:=absence||jsonb_build_object('name',employee_name);
   elsif operator_id is not null then
    select o.name into employee_name from public.operators o where o.id=operator_id and o.active and exists(select 1 from public.sector_operators so where so.operator_id=o.id and so.sector_id=s);
    if employee_name is null then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
    absence:=absence||jsonb_build_object('name',employee_name);
   end if;
   absence_key:=coalesce(employee_id::text,operator_id::text,lower(btrim(absence->>'name')))||'/'||(absence->>'shift');
   if absence_key=any(seen) or ('name/'||lower(btrim(absence->>'name'))||'/'||(absence->>'shift'))=any(seen) or absence_id::text=any(seen) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   seen:=seen||array[absence_key,absence_id::text,'name/'||lower(btrim(absence->>'name'))||'/'||(absence->>'shift')];
   start_day:=coalesce(nullif(absence->>'started_on','')::date,p_date); end_day:=nullif(absence->>'ended_on','')::date;
   if start_day>p_date or end_day<start_day or absence->>'type'='parcial' and not (coalesce(nullif(absence->>'hours','')::numeric,0)>0 and (absence->>'hours')::numeric<=24) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   select * into previous_absence from private.manual_daily_report_absences where id=absence_id;
   if found and previous_absence.sector_id<>s then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
   select value into old_snapshot from jsonb_array_elements(coalesce(rep.body->'absences','[]')) where value->>'id'=absence_id::text;
   if previous_absence.id is not null and ((absence-'revision') is not distinct from (previous_absence.body-'revision') or old_snapshot is not null and (absence-'revision') is not distinct from (old_snapshot-'revision')) then
    normalized_absences:=normalized_absences||jsonb_build_array(absence||jsonb_build_object('revision',previous_absence.revision));
    continue;
   end if;
   if previous_absence.id is not null and coalesce((absence->>'revision')::integer,0)<>previous_absence.revision then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
   -- Historical daily entries cannot silently reopen an already closed leave.
   if previous_absence.ended_on is not null and end_day is null then end_day:=previous_absence.ended_on; end if;
   if absence->>'type'<>'afastamento' then end_day:=p_date+1; start_day:=p_date; end if;
   absence:=absence||jsonb_build_object('started_on',start_day,'ended_on',end_day,'revision',coalesce(previous_absence.revision,0)+1);
   insert into private.manual_daily_report_absences(id,sector_id,started_on,ended_on,body,revision) values(absence_id,s,start_day,end_day,absence,coalesce(previous_absence.revision,0)+1)
   on conflict(id) do update set started_on=excluded.started_on,ended_on=excluded.ended_on,body=excluded.body,revision=excluded.revision;
   normalized_absences:=normalized_absences||jsonb_build_array(absence);
  end loop;
  p_body:=p_body||jsonb_build_object('date',p_date,'rows',normalized_rows,'absences',normalized_absences);
  insert into private.manual_daily_reports(sector_id,productive_date,body,updated_by) values(s,p_date,p_body,actor)
  on conflict(sector_id,productive_date) do update set body=excluded.body,revision=private.manual_daily_reports.revision+1,updated_by=actor,updated_at=now() returning * into rep;
  -- Save corrections to the same canonical production entries; retries never append volumes.
  for row_body in select value from jsonb_array_elements(normalized_rows) where value->>'kind' in ('production','product') and nullif(value->>'cell_id','') is not null loop
   cell_id:=(row_body->>'cell_id')::uuid; select c.name into cell_name from public.cells c where c.id=cell_id;
   row_key:=row_body->>'key'; unit_name:=row_body->>'unit'; machine_id:=nullif(row_body->>'machine_id','')::uuid;
   for shift_name in select jsonb_object_keys(row_body->'values') loop
    amount:=coalesce(nullif(row_body->'values'->>shift_name,'')::numeric,0);
    if amount<=0 then continue; end if;
    select e.entry_id into entry_id from private.manual_daily_report_entries e where e.report_id=rep.id and e.row_key=report_api.row_key and e.shift=shift_name;
    if entry_id is null then entry_id:=gen_random_uuid(); end if;
    insert into public.production_entries(id,date,shift,cell,hour,produced,operator,notes,created_by,source,entry_mode,is_manual,approval_status,traceability_status,metric_unit,realized_quantity,edge_meters,sheet_count,pieces_quantity,covers_quantity,machine_id,machine_name,product_name,client_event_id)
    values(entry_id,p_date,shift_name,cell_name,'23:59',case when unit_name='pieces' then amount::integer else 0 end,coalesce(p_body->'supervisors'->>shift_name,''),'Relatório diário manual · '||(row_body->>'label'),actor,'manual_daily_report','manual',true,'valid','limited',unit_name,amount,case when unit_name='meters' then amount else 0 end,case when unit_name='sheets' then amount else 0 end,case when unit_name='pieces' then amount else 0 end,case when unit_name='covers' then amount else 0 end,machine_id,case when row_body->>'kind'='production' and not (row_key like 'custom-%' and machine_id is null) then row_body->>'label' else null end,case when row_body->>'kind'='product' then row_body->>'label' else null end,'manual-daily-report/'||rep.id::text||'/'||row_key||'/'||left(shift_name,1))
    on conflict(id) do update set cell=excluded.cell,produced=excluded.produced,operator=excluded.operator,notes=excluded.notes,metric_unit=excluded.metric_unit,realized_quantity=excluded.realized_quantity,edge_meters=excluded.edge_meters,sheet_count=excluded.sheet_count,pieces_quantity=excluded.pieces_quantity,covers_quantity=excluded.covers_quantity,approval_status='valid',machine_id=excluded.machine_id,machine_name=excluded.machine_name,product_name=excluded.product_name,updated_at=now()
    where (production_entries.cell,production_entries.realized_quantity,production_entries.operator,production_entries.approval_status,production_entries.metric_unit,production_entries.machine_name,production_entries.product_name,production_entries.machine_id) is distinct from (excluded.cell,excluded.realized_quantity,excluded.operator,'valid',excluded.metric_unit,excluded.machine_name,excluded.product_name,excluded.machine_id);
    insert into private.manual_daily_report_entries(report_id,row_key,shift,entry_id) values(rep.id,row_key,shift_name,entry_id) on conflict on constraint manual_daily_report_entries_pkey do nothing;
    touched:=array_append(touched,entry_id);
   end loop;
  end loop;
  update public.production_entries pe set approval_status='cancelled',correction_reason='Correção no relatório diário manual',corrected_by=actor::text,corrected_at=now() from private.manual_daily_report_entries me where me.report_id=rep.id and me.entry_id=pe.id and not pe.id=any(touched) and pe.approval_status='valid';
  insert into private.manual_daily_report_revisions(report_id,revision,actor_id,body) values(rep.id,rep.revision,actor,p_body);
  insert into private.manual_daily_report_preferences(actor_id,sector_id,body) values(actor,s,jsonb_build_object('shift',p_body->>'shift','supervisors',p_body->'supervisors')) on conflict(actor_id,sector_id) do update set body=excluded.body;
 end if;
 select body into preferences from private.manual_daily_report_preferences where actor_id=actor and sector_id=s;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) order by c.name),'[]') into cells from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.active and public.profile_can_access_cell(c.name);
 select private.manual_daily_report_roster(s,p_date) into persons;
 select coalesce(jsonb_agg(a.body),'[]') into leaves from private.manual_daily_report_absences a where a.sector_id=s and a.body->>'type'='afastamento' and a.started_on<=p_date and (a.ended_on is null or a.ended_on>p_date);
 -- Use current leave revisions for editing; every previously saved body remains in the audit history.
 if rep.id is not null then
  select coalesce(jsonb_agg(old.value||jsonb_build_object('revision',coalesce(a.revision,(old.value->>'revision')::integer))),'[]') into normalized_absences from jsonb_array_elements(rep.body->'absences') old left join private.manual_daily_report_absences a on a.id=(old.value->>'id')::uuid and a.sector_id=s;
  select normalized_absences||coalesce(jsonb_agg(value),'[]') into normalized_absences from jsonb_array_elements(leaves) incoming(value) where not exists(select 1 from jsonb_array_elements(normalized_absences) existing where existing.value->>'id'=incoming.value->>'id');
  rep.body:=jsonb_set(rep.body,'{absences}',normalized_absences);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'cell_name',m.cell_name,'metric_unit',m.metric_unit) order by m.name),'[]') into machines from public.production_machines m where m.active and private.ws_matches('production_machines',to_jsonb(m)) and exists(select 1 from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.active and c.name=m.cell_name and public.profile_can_access_cell(c.name));
 result:=jsonb_build_object('sector_id',s,'date',p_date,'revision',coalesce(rep.revision,0),'report',rep.body,'updated_at',rep.updated_at,'can_write',coalesce(can_write,false),'preferences',coalesce(preferences,'{}'),'cells',cells,'people',persons,'leaves',leaves,'machines',machines);
 if p_body is not null then insert into private.manual_daily_report_receipts(actor_id,request_id,sector_id,payload_hash,result) values(actor,p_request_id,s,h,result); end if;
 return result || private.manual_report_supervisor_defaults(s,p_date);
end $function$;
CREATE OR REPLACE FUNCTION private.manual_report_people_absences(p_sector uuid, p_from date, p_to date, p_employee_ids uuid[], p_hr boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 WITH facts AS (
  SELECT a.*, refs.report_date, refs.edit_date,
   e.id employee_id, c.id cell_id
  FROM private.manual_daily_report_absences a
  JOIN LATERAL (
   SELECT min(r.productive_date) report_date,max(r.productive_date) edit_date
   FROM private.manual_daily_reports r
   WHERE r.sector_id=a.sector_id AND r.body->'absences' @> jsonb_build_array(jsonb_build_object('id',a.id))
  ) refs ON refs.report_date IS NOT NULL
  LEFT JOIN public.hr_employees e ON private.hr_employee_in_sector(e.id,p_sector)
   AND (e.id::text=nullif(a.body->>'employee_id','') OR
    nullif(a.body->>'employee_id','') IS NULL AND e.operator_id::text=nullif(a.body->>'operator_id',''))
  LEFT JOIN LATERAL (
   SELECT CASE WHEN count(*)=1 THEN min(candidate.id::text)::uuid END id
   FROM public.cells candidate JOIN public.sector_cells sc ON sc.cell_id=candidate.id AND sc.sector_id=p_sector
   WHERE (nullif(a.body->>'cell_id','') IS NOT NULL AND candidate.id::text=a.body->>'cell_id')
    OR (nullif(a.body->>'cell_id','') IS NULL AND candidate.name=a.body->>'cell_name')
  ) c ON true
  WHERE a.sector_id=p_sector AND a.started_on<=p_to AND (a.ended_on IS NULL OR a.ended_on>p_from)
   AND (private.hr_can_manage_supervisors(p_sector) OR e.id=ANY(p_employee_ids) AND private.hr_cell_visible(p_sector,c.id))
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',id,'sector_id',p_sector,'employee_id',employee_id,'employment_id',NULL,
  'source','manual_daily_report','source_report_date',report_date,'source_edit_date',edit_date,
  'reported_name',body->>'name','cell_id',cell_id,'cell_name',body->>'cell_name','shift',body->>'shift',
  'started_on',started_on,'ended_on',ended_on,
  'starts_at',started_on::timestamp AT TIME ZONE 'America/Sao_Paulo',
  'ends_at',ended_on::timestamp AT TIME ZONE 'America/Sao_Paulo',
  'interval_basis',CASE WHEN body->>'type'='parcial' THEN 'reported_hours' ELSE 'work_date' END,
  'reported_hours',CASE WHEN body->>'type'='parcial' THEN (body->>'hours')::numeric ELSE NULL END,
  'type',CASE WHEN NOT p_hr THEN 'ausencia' WHEN body->>'type'='parcial' THEN 'falta_parcial' ELSE body->>'type' END,
  'status',CASE WHEN body->>'type'='afastamento' AND ended_on IS NOT NULL THEN 'closed' ELSE 'confirmed' END,
  'revision',revision,'identity_status',CASE WHEN employee_id IS NULL THEN 'pending' ELSE 'linked' END
 ) ORDER BY started_on,id),'[]'::jsonb) FROM facts;
$function$;
REVOKE ALL ON FUNCTION public.get_people_team_directory_v1(),private.people_team_directory() FROM authenticated;
NOTIFY pgrst,'reload schema';
