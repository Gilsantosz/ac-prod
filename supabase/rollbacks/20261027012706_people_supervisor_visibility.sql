DO $guard$ BEGIN
 IF md5(pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure))<>'8cec72b9ec1c0a3b2f69c566d34d98c7' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_exclude_lsm_intention(uuid,uuid,text,integer)'::regprocedure))<>'7bf4093570fadec95e2df235037d8657' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_import_apply(uuid,jsonb)'::regprocedure))<>'6db124cc5d1ab396d9b777097f8ae889' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_link_employee_sector(uuid,jsonb,integer)'::regprocedure))<>'1823f5bc45485347236791794b4f94fb' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure))<>'4442cbd20a46372104f36caf8bc90e40' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_lsm_source(boolean)'::regprocedure))<>'ef46f3b3e4f05fb508d825b601be8f5e' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_operator_candidates()'::regprocedure))<>'b5ecdf655d415a93f0f49856649c0026' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_reconcile_lsm(uuid,uuid,jsonb,integer)'::regprocedure))<>'babb397c491d9c9b8ee745f1511e10f3' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_update_lsm_planning(uuid,uuid,integer,text,integer,jsonb,boolean)'::regprocedure))<>'2910396c9130a9a256041821b90f911a' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure))<>'4fbbcbaf5168d08bd18e2b339b0ea3d2' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.manual_daily_report_roster(uuid,date)'::regprocedure))<>'3fb6595db6c3a9101c453141eb4df3da' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.manual_report_people_absences(uuid,date,date,uuid[],boolean)'::regprocedure))<>'b3e84ee60d74f5bc38560bff167dd172' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
 IF md5(pg_get_functiondef('private.people_control_vacation(uuid,jsonb,integer)'::regprocedure))<>'b855da5549787da1fbe452cf8d24a92c' THEN RAISE EXCEPTION 'HR_SUPERVISOR_ROLLBACK_DRIFT'; END IF;
END $guard$;
DROP POLICY operators_supervisor_team ON public.operators;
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
 perms:=private.hr_permissions(s);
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
 perms:=private.hr_permissions(s); -- Recheck revocation after request-key wait.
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
  IF employee IS NOT NULL AND NOT private.hr_employee_in_sector(employee,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
  IF receipt_body->>'sector_id'<>s::text AND NOT (p_entity IN('employee','employment','vacation_period') AND private.hr_employee_in_sector(employee,s)) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
  IF receipt_body->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(receipt_body->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF employee IS NOT NULL AND NOT (perms->>'manage_hr_records')::boolean AND p_entity IN('allocation','schedule','employee_skill','absence') AND NOT private.hr_operational_person_visible(employee,s,receipt_body) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_CELL_SCOPE' USING ERRCODE='42501'; END IF;
  IF p_entity='vacation' AND (receipt_body->>'status' IN('approved','in_progress','completed') OR coalesce(receipt_body->'legal_validation','{}'::jsonb)<>'{}'::jsonb) AND NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN receipt.result;
 END IF;
 t:=spec->>'table'; id:=coalesce(nullif(p_payload->>'id','')::uuid,gen_random_uuid());
 IF p_entity='config' THEN id:=s; END IF;
 EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE %I=$1',t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO old_body USING id;
 IF old_body IS NOT NULL AND old_body->>'sector_id'<>s::text AND NOT (p_entity IN('employee','employment','vacation_period') AND private.hr_employee_in_sector(coalesce((old_body->>'employee_id')::uuid,id),s)) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 employee:=coalesce(nullif(p_payload->>'employee_id','')::uuid,nullif(old_body->>'employee_id','')::uuid,CASE WHEN p_entity='employee' THEN id END);
 IF employee IS NULL AND p_payload->>'employment_id' IS NOT NULL THEN SELECT r.employee_id INTO employee FROM public.hr_employments r WHERE r.id=(p_payload->>'employment_id')::uuid; END IF;
 IF p_entity NOT IN('employee','config') AND employee IS NOT NULL AND NOT private.hr_employee_in_sector(employee,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 -- Lock the same person across every sector before sector revision/coverage locks.
 IF employee IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||employee::text,0)); END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=employee UNION SELECT s) affected ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||key,0));
 END LOOP;
 -- Re-read after waiting: versions must be checked against canonical current data.
 EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE %I=$1 FOR UPDATE',t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO old_body USING id;
 perms:=private.hr_permissions(s); -- Person/workspace wait is another auth boundary.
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
  IF NOT FOUND OR NOT private.hr_employee_in_sector(employment.employee_id,s) THEN RAISE EXCEPTION 'HR_EMPLOYMENT_MISMATCH'; END IF;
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
CREATE OR REPLACE FUNCTION private.hr_exclude_lsm_intention(p_request_id uuid, p_workbook_id uuid, p_intention_key text, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); wb private.hr_source_workbooks%ROWTYPE;
 perms jsonb; h text; old jsonb; result jsonb; n integer; receipt private.hr_command_receipts%ROWTYPE; BEGIN
 perms:=private.hr_permissions(s); IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'HR_INVALID_REQUEST'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s); IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 h:=md5(jsonb_build_array(s,p_workbook_id,p_intention_key,p_expected_revision)::text);
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF; RETURN receipt.result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 SELECT * INTO wb FROM private.hr_source_workbooks WHERE id=p_workbook_id AND sector_id=s FOR UPDATE;
 perms:=private.hr_permissions(s); IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF wb.id IS NULL THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF wb.revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(wb.normalized->'plans') p WHERE p->>'key'=p_intention_key AND p->>'start_date' IS NULL)
  OR wb.excluded_intentions ? p_intention_key THEN RAISE EXCEPTION 'HR_INVALID_SOURCE_INTENTION'; END IF;
 old:=jsonb_build_object('revision',wb.revision,'excluded_intentions',wb.excluded_intentions);
 UPDATE private.hr_source_workbooks SET excluded_intentions=excluded_intentions||jsonb_build_array(p_intention_key),revision=revision+1 WHERE id=wb.id RETURNING * INTO wb;
 UPDATE public.hr_workspace_settings SET revision=revision+1,updated_at=now(),updated_by=actor WHERE sector_id=s RETURNING revision INTO n;
 result:=jsonb_build_object('sector_id',s,'id',wb.id,'revision',wb.revision,'excluded_intentions',wb.excluded_intentions);
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'source_workbook',wb.id,wb.revision,actor,'exclude_undated_intention',old,result);
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'source_workbook',wb.id,wb.revision);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now());RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION private.hr_import_apply(p_request uuid, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb:=private.hr_permissions(s);
 content_hash text; batch public.hr_import_batches%ROWTYPE; parent_receipt private.hr_command_receipts%ROWTYPE; stored private.hr_import_contents%ROWTYPE;
 row_input jsonb; row_body jsonb; row_result jsonb; results jsonb:='[]'; refs jsonb:='{}'; entity text; v_source_key text; dep text; rid uuid;
 imported integer:=0; pending integer:=0; rejected integer:=0; outcome text; error_code text; metadata jsonb; old_batch jsonb; revision integer; full_result jsonb;
 lock_people uuid[]:='{}'; person_refs jsonb:='{}'; candidate uuid; lock_key text; lock_table text; pass integer;
BEGIN
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) x WHERE x NOT IN('file_hash','source','importer_version','mapping','rows','employer_id','sector_id'))
  OR p_input->>'file_hash' !~ '^[a-f0-9]{64}$' OR nullif(p_input->>'source','') IS NULL OR nullif(p_input->>'importer_version','') IS NULL OR jsonb_typeof(p_input->'rows')<>'array' OR jsonb_array_length(p_input->'rows') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'HR_INVALID_IMPORT_BATCH'; END IF;
 IF p_input->>'sector_id' IS NOT NULL AND p_input->>'sector_id'<>s::text THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR'; END IF;
 content_hash:=encode(sha256(convert_to(jsonb_build_array(s,p_input)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||p_request::text,0));
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO parent_receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request;
 IF FOUND THEN IF parent_receipt.payload_hash<>content_hash OR parent_receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF; RETURN parent_receipt.result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/import/'||s::text||'/'||(p_input->>'file_hash')||'/'||(p_input->>'source')||'/'||(p_input->>'importer_version'),0));
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO batch FROM public.hr_import_batches WHERE sector_id=s AND file_hash=p_input->>'file_hash' AND source=p_input->>'source' AND importer_version=p_input->>'importer_version';
 IF FOUND THEN
  SELECT * INTO stored FROM private.hr_import_contents WHERE batch_id=batch.id;
  IF stored.content_hash IS DISTINCT FROM content_hash THEN RAISE EXCEPTION 'HR_IMPORT_CONTENT_CONFLICT' USING ERRCODE='40001'; END IF;
  RETURN stored.result||jsonb_build_object('request_id',p_request,'replayed',true);
 END IF;
 IF (SELECT count(*)<>count(DISTINCT (x->>'entity')||'/'||(x->>'source_key')) FROM jsonb_array_elements(p_input->'rows') x) THEN RAISE EXCEPTION 'HR_DUPLICATE_IMPORT_SOURCE_KEY'; END IF;
 -- Reserve child receipt keys first, then every existing person, then every
 -- affected workspace. Metadata must not take a workspace lock before a person
 -- edited in this batch: ordinary commands take those in the opposite order.
 FOR lock_key IN SELECT DISTINCT key FROM (
  SELECT substring(encode(sha256(convert_to(p_request::text||'/metadata','UTF8')),'hex'),1,32)::uuid::text key
  UNION ALL SELECT substring(encode(sha256(convert_to(p_request::text||'/'||(x->>'entity')||'/'||(x->>'source_key'),'UTF8')),'hex'),1,32)::uuid::text FROM jsonb_array_elements(p_input->'rows') x
 ) keys WHERE key IS NOT NULL ORDER BY key LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||lock_key,0));
 END LOOP;
 -- Resolve employee -> employment -> period dependencies before locks without
 -- creating records. Newly generated identities are not visible to competing
 -- transactions; explicit existing identities are locked globally here.
 FOR pass IN 1..4 LOOP
  FOR row_input IN SELECT * FROM jsonb_array_elements(p_input->'rows') LOOP
   BEGIN
    entity:=row_input->>'entity'; row_body:=row_input->'payload'; candidate:=nullif(row_body->>'employee_id','')::uuid;
    IF candidate IS NULL AND entity='employee' THEN candidate:=nullif(row_body->>'id','')::uuid; END IF;
    IF candidate IS NULL AND row_body->>'employment_id' IS NOT NULL THEN SELECT employee_id INTO candidate FROM public.hr_employments WHERE id=(row_body->>'employment_id')::uuid; END IF;
    IF candidate IS NULL AND row_body->>'id' IS NOT NULL THEN
     lock_table:=CASE entity WHEN 'employment' THEN 'hr_employments' WHEN 'allocation' THEN 'hr_allocations' WHEN 'schedule' THEN 'hr_schedules' WHEN 'employee_skill' THEN 'hr_employee_skills' WHEN 'vacation_period' THEN 'hr_vacation_periods' WHEN 'vacation' THEN 'hr_vacation_requests' WHEN 'absence' THEN 'hr_absences' END;
     IF lock_table IS NOT NULL THEN EXECUTE format('SELECT employee_id FROM public.%I WHERE id=$1',lock_table) INTO candidate USING (row_body->>'id')::uuid; END IF;
    END IF;
    FOREACH dep IN ARRAY ARRAY['employee','employment','period'] LOOP
     IF candidate IS NULL THEN candidate:=nullif(person_refs->>(CASE WHEN dep='period' THEN 'vacation_period' ELSE dep END||'/'||coalesce(row_input->>(dep||'_source_key'),row_body->>(dep||'_source_key'))),'')::uuid; END IF;
    END LOOP;
    IF candidate IS NOT NULL AND (private.hr_employee_in_sector(candidate,s) OR NOT EXISTS(SELECT 1 FROM public.hr_employees WHERE id=candidate)) THEN
     lock_people:=array_append(lock_people,candidate);
     person_refs:=person_refs||jsonb_build_object(entity||'/'||(row_input->>'source_key'),candidate);
    END IF;
   EXCEPTION WHEN OTHERS THEN NULL; -- Invalid data is reported by its row below.
   END;
  END LOOP;
 END LOOP;
 FOR lock_key IN SELECT DISTINCT x::text FROM unnest(lock_people) x ORDER BY 1 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||lock_key,0)); END LOOP;
 FOR lock_key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=ANY(lock_people) UNION SELECT s) affected ORDER BY 1 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||lock_key,0)); END LOOP;
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 metadata:=p_input-'rows'-'employer_id'-'sector_id';
 rid:=substring(encode(sha256(convert_to(p_request::text||'/metadata','UTF8')),'hex'),1,32)::uuid;
 row_result:=private.hr_command(rid,'import_batch','save',metadata,0);
 SELECT * INTO batch FROM public.hr_import_batches WHERE id=(row_result->'record'->>'id')::uuid;
 old_batch:=to_jsonb(batch);
 FOR row_input IN SELECT * FROM jsonb_array_elements(p_input->'rows') LOOP
  entity:=row_input->>'entity'; v_source_key:=row_input->>'source_key'; error_code:=NULL;
  BEGIN
   IF entity NOT IN('employee','employment','allocation','schedule','skill','employee_skill','vacation_period','vacation','absence','capacity_model','employer','calendar') OR nullif(v_source_key,'') IS NULL OR length(v_source_key)>256
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(row_input) x WHERE x NOT IN('entity','source_key','source_row','payload','expected_revision','employee_source_key','employment_source_key','period_source_key')) OR jsonb_typeof(row_input->'payload')<>'object' THEN RAISE EXCEPTION 'HR_INVALID_IMPORT_ROW'; END IF;
   row_body:=row_input->'payload';
   FOREACH dep IN ARRAY ARRAY['employee','employment','period'] LOOP
    IF row_input->>(dep||'_source_key') IS NOT NULL OR row_body->>(dep||'_source_key') IS NOT NULL THEN
     IF refs->>(CASE WHEN dep='period' THEN 'vacation_period' ELSE dep END||'/'||coalesce(row_input->>(dep||'_source_key'),row_body->>(dep||'_source_key'))) IS NULL THEN RAISE EXCEPTION 'HR_IMPORT_DEPENDENCY_PENDING'; END IF;
     row_body:=(row_body-(dep||'_source_key'))||jsonb_build_object(dep||'_id',refs->>(CASE WHEN dep='period' THEN 'vacation_period' ELSE dep END||'/'||coalesce(row_input->>(dep||'_source_key'),row_body->>(dep||'_source_key'))));
    END IF;
   END LOOP;
   IF entity='employee' THEN
    row_body:=row_body||jsonb_build_object('source',p_input->>'source','source_key',v_source_key);
    IF row_body->>'corporate_id' IS NOT NULL AND row_body->>'employer_id' IS NULL AND p_input->>'employer_id' IS NOT NULL THEN row_body:=row_body||jsonb_build_object('employer_id',p_input->>'employer_id'); END IF;
    IF row_body->>'id' IS NULL AND EXISTS(SELECT 1 FROM public.hr_employees e WHERE e.source=p_input->>'source' AND e.source_key=v_source_key) THEN RAISE EXCEPTION 'HR_IMPORT_EXISTING_EMPLOYEE_REVIEW'; END IF;
   END IF;
   IF entity IN('employment','vacation_period','employee_skill','calendar','capacity_model') THEN row_body:=row_body||jsonb_build_object('validation_status','pending'); END IF;
   IF entity='employer' THEN row_body:=row_body||jsonb_build_object('validated',false); END IF;
   IF entity='vacation' AND row_body->>'status' IS NOT NULL AND row_body->>'status'<>'draft' THEN
    row_body:=row_body||jsonb_build_object('historical_status',row_body->>'status','historical_fact',true,'compliance_status','pending','status','draft','projected',true);
   END IF;
   rid:=substring(encode(sha256(convert_to(p_request::text||'/'||entity||'/'||v_source_key,'UTF8')),'hex'),1,32)::uuid;
   row_result:=private.hr_command(rid,entity,'save',row_body,coalesce((row_input->>'expected_revision')::integer,0));
   refs:=refs||jsonb_build_object(entity||'/'||v_source_key,row_result->'record'->>'id');
   outcome:=CASE WHEN entity='vacation' AND row_result->'record'->'historical_fact'='true'::jsonb THEN 'pending' ELSE 'imported' END;
   IF outcome='pending' THEN pending:=pending+1; ELSE imported:=imported+1; END IF;
   results:=results||jsonb_build_array(jsonb_build_object('source_key',v_source_key,'entity',entity,'status',outcome,'record_id',row_result->'record'->>'id','revision',row_result->'record'->'revision'));
  EXCEPTION WHEN OTHERS THEN
   error_code:=CASE WHEN SQLERRM LIKE 'HR\_%' ESCAPE '\' THEN split_part(SQLERRM,E'\n',1) ELSE 'HR_IMPORT_ROW_INVALID' END;
   outcome:=CASE WHEN error_code IN('HR_IMPORT_DEPENDENCY_PENDING','HR_IMPORT_EXISTING_EMPLOYEE_REVIEW','HR_STALE_REVISION') THEN 'pending' ELSE 'rejected' END;
   IF outcome='pending' THEN pending:=pending+1; ELSE rejected:=rejected+1; END IF;
   results:=results||jsonb_build_array(jsonb_build_object('source_key',v_source_key,'entity',entity,'status',outcome,'error_code',error_code));
  END;
 END LOOP;
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 UPDATE public.hr_import_batches SET imported_count=imported,pending_count=pending,rejected_count=rejected,status=CASE WHEN pending+rejected=0 THEN 'confirmed' ELSE 'partial' END,revision=batch.revision+1,updated_at=now() WHERE id=batch.id RETURNING * INTO batch;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor) ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING public.hr_workspace_settings.revision INTO revision;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'import_batch',batch.id,batch.revision,actor,'apply',old_batch,to_jsonb(batch));
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,revision,'import_batch',batch.id,batch.revision);
 full_result:=jsonb_build_object('entity','import_batch','record',to_jsonb(batch),'rows',results,'counts',jsonb_build_object('imported',imported,'pending',pending,'rejected',rejected),'revision',revision,'request_id',p_request);
 INSERT INTO private.hr_import_contents VALUES(batch.id,content_hash,full_result);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request,s,content_hash,full_result,now());
 RETURN full_result;
END $function$;
CREATE OR REPLACE FUNCTION private.hr_link_employee_sector(p_request uuid, p_input jsonb, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb:=private.hr_permissions(s);
 e public.hr_employees%ROWTYPE; membership public.hr_employee_sectors%ROWTYPE; receipt private.hr_command_receipts%ROWTYPE;
 h text; key text; n integer; selected_revision integer; previous jsonb; result jsonb;
BEGIN
 IF NOT (perms->>'manage_hr_records')::boolean OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) x WHERE x<>'employee_id') THEN RAISE EXCEPTION 'HR_LINK_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO e FROM public.hr_employees WHERE id=(p_input->>'employee_id')::uuid;
 IF e.id IS NULL OR NOT private.sector_can_read(e.sector_id) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 h:=encode(sha256(convert_to(jsonb_build_array(s,'employee_sector',p_input,p_expected_revision)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||p_request::text,0));
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_LINK_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.sector_can_read(e.sector_id) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request;
 IF FOUND THEN IF receipt.sector_id<>s OR receipt.payload_hash<>h THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF; RETURN receipt.result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||e.id::text,0));
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=e.id UNION SELECT s) affected ORDER BY 1 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||key,0)); END LOOP;
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_LINK_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.sector_can_read(e.sector_id) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO membership FROM public.hr_employee_sectors WHERE employee_id=e.id AND sector_id=s FOR UPDATE;
 IF membership.id IS NULL THEN
  IF coalesce(p_expected_revision,0)<>0 THEN RAISE EXCEPTION 'HR_STALE_REVISION'; END IF;
  INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(e.id,s) RETURNING * INTO membership;
 ELSE
  IF p_expected_revision IS DISTINCT FROM membership.revision THEN RAISE EXCEPTION 'HR_STALE_REVISION'; END IF;
  previous:=to_jsonb(membership);
  UPDATE public.hr_employee_sectors SET revision=membership.revision+1 WHERE id=membership.id RETURNING * INTO membership;
 END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM public.hr_employee_sectors WHERE employee_id=e.id ORDER BY 1 LOOP
  INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(key::uuid,1,now(),actor) ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
  IF key=s::text THEN selected_revision:=n; END IF;
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(key::uuid,n,'employee_sector',membership.id,membership.revision);
 END LOOP;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'employee_sector',membership.id,membership.revision,actor,'save',previous,to_jsonb(membership));
 result:=jsonb_build_object('entity','employee_sector','record',to_jsonb(membership),'revision',selected_revision,'request_id',p_request);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request,s,h,result,now());
 RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION private.hr_link_operator(p_operator_id uuid, p_data jsonb, p_employee_id uuid, p_employee_revision integer, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
 s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; e public.hr_employees%rowtype;
 old_employee jsonb; details jsonb; receipt private.hr_command_receipts%rowtype; h text; result jsonb;
 op public.operators%rowtype; old_op public.operators%rowtype; employer uuid; employer_count integer; reference_data jsonb;
 number_text text; employee_uuid uuid; k uuid; n integer; ids uuid[]; primary_id uuid; area text;
 starts time; ends time; zone text; new_person boolean; v_name text; v_login text; v_shift text;
begin
 perms:=private.hr_permissions(s);
 if perms->>'manage_hr_records'<>'true' or not public.can_manage_operators() then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 if p_request_id is null or p_data is null or jsonb_typeof(p_data)<>'object' or length(p_data::text)>131072 then raise exception 'HR_INVALID_REQUEST'; end if;
 perform pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s);
 if perms->>'manage_hr_records'<>'true' or not public.can_manage_operators() then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 h:=md5(jsonb_build_array(s,p_operator_id,p_data,p_employee_id,p_employee_revision)::text);
 select coalesce(array_agg(distinct value::uuid),'{}') into ids from jsonb_array_elements_text(coalesce(p_data->'cell_ids','[]'));
 if not public.can_manage_operator_scope(p_operator_id,ids) then raise exception 'HR_OPERATOR_OUTSIDE_SECTOR' using errcode='42501'; end if;
 select * into receipt from private.hr_command_receipts where actor_id=actor and request_id=p_request_id;
 if found then
  if receipt.payload_hash<>h or receipt.sector_id<>s then raise exception 'HR_IDEMPOTENCY_CONFLICT'; end if;
  return receipt.result;
 end if;
 -- Serialize identity selection before creating either side of the link.
 perform pg_advisory_xact_lock(hashtextextended('hr/operator-directory/'||s,0));
 if p_operator_id is not null then
  select o.* into old_op from public.operators o join public.sector_operators so on so.operator_id=o.id and so.sector_id=s where o.id=p_operator_id for update of o;
  if not found then raise exception 'HR_OPERATOR_OUTSIDE_SECTOR' using errcode='42501'; end if;
 end if;
 if p_employee_id is not null then
  if not private.hr_employee_in_sector(p_employee_id,s) then raise exception 'HR_RESOURCE_OUTSIDE_SECTOR' using errcode='42501'; end if;
  select * into e from public.hr_employees where id=p_employee_id;
 elsif p_operator_id is not null then
  select * into e from public.hr_employees where operator_id=p_operator_id;
  if found and not private.hr_employee_in_sector(e.id,s) then raise exception 'HR_RESOURCE_OUTSIDE_SECTOR' using errcode='42501'; end if;
 end if;
 employer:=coalesce(nullif(p_data->>'employer_id','')::uuid,e.employer_id);
 if employer is null then
  select count(*),(array_agg(id order by id))[1] into employer_count,employer from public.hr_employers where sector_id=s;
  if employer_count<>1 then raise exception 'Selecione a empresa do colaborador.'; end if;
 end if;
 if not exists(select 1 from public.hr_employers where id=employer and (sector_id=s or id=e.employer_id)) then raise exception 'HR_EMPLOYER_OUTSIDE_SECTOR' using errcode='42501'; end if;
 number_text:=case when p_data ? 'corporate_id' then nullif(btrim(p_data->>'corporate_id'),'') else e.corporate_id end;
 if number_text is not null and (length(number_text)>40 or number_text !~ '^[0-9]+$') then raise exception 'Informe uma matrícula com até 40 dígitos.'; end if;
 if e.id is null and number_text is not null then
  select * into e from public.hr_employees where employer_id=employer and corporate_id=number_text;
  if found and not private.hr_employee_in_sector(e.id,s) then raise exception 'HR_RESOURCE_OUTSIDE_SECTOR' using errcode='42501'; end if;
 end if;
 if e.id is not null then
  perform pg_advisory_xact_lock(hashtextextended('hr/person/'||e.id,0));
  select * into e from public.hr_employees where id=e.id for update;
  if p_employee_id is not null and e.revision is distinct from p_employee_revision then raise exception 'HR_STALE_REVISION' using errcode='40001'; end if;
  if e.operator_id is not null and e.operator_id is distinct from p_operator_id then raise exception 'Esta matrícula já está vinculada a outro operador.'; end if;
  if p_operator_id is not null and exists(select 1 from public.hr_employees where operator_id=p_operator_id and id<>e.id) then raise exception 'HR_EMPLOYEE_ALREADY_LINKED'; end if;
  if employer is distinct from e.employer_id then raise exception 'A empresa de um colaborador vinculado deve ser alterada em Pessoas.'; end if;
 else
  if number_text is null then raise exception 'Informe a matrícula do colaborador.'; end if;
 end if;
 if number_text is not null and exists(select 1 from public.hr_employees x where x.employer_id=employer and x.corporate_id=number_text and x.id is distinct from e.id) then raise exception 'Esta matrícula já está cadastrada para outro colaborador.'; end if;
 for k in select distinct sector_id from (select sector_id from public.hr_employee_sectors where employee_id=e.id union select s) x order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended('hr/workspace/'||k,0));
 end loop;
 perms:=private.hr_permissions(s);
 if perms->>'manage_hr_records'<>'true' or not public.can_manage_operators() or not public.can_manage_operator_scope(p_operator_id,ids) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 primary_id:=nullif(p_data->>'primary_cell_id','')::uuid;
 v_name:=btrim(coalesce(p_data->>'name','')); v_login:=lower(btrim(coalesce(p_data->>'login_name','')));
 v_shift:=coalesce(nullif(p_data->>'shift',''),old_op.shift);
 if v_name='' or length(v_name)>160 or v_login !~ '^[a-z0-9.]+$' or v_login='' or length(v_login)>160 then raise exception 'Confira o nome e o login do colaborador.'; end if;
 if v_shift is null or v_shift not in ('1º Turno','2º Turno','3º Turno','1','2','3') then raise exception 'Selecione um turno válido.'; end if;
 if primary_id is not null or cardinality(ids)>0 then
  result:=public.admin_upsert_operator_v2(p_operator_id,p_data);
  if coalesce((result->>'success')::boolean,false) is not true then return result; end if;
  select * into op from public.operators where id=(result #>> '{operator,id}')::uuid;
 else
  -- Administrative personnel have no invented productive cell or station access.
  if jsonb_array_length(coalesce(p_data->'machine_ids','[]'))<>0 or nullif(p_data->>'primary_machine_id','') is not null then raise exception 'Selecione a célula antes de vincular máquinas.'; end if;
  starts:=coalesce(nullif(p_data->>'shift_start_time','')::time,old_op.shift_start_time,'06:00');
  ends:=coalesce(nullif(p_data->>'shift_end_time','')::time,old_op.shift_end_time,'14:00');
  zone:=coalesce(nullif(p_data->>'timezone',''),old_op.timezone,'America/Sao_Paulo');
  if starts=ends or not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'Confira os horários e o fuso do turno.'; end if;
  area:=coalesce(nullif(btrim(p_data->>'area_name'),''),nullif(old_op.primary_cell,''),e.source_details->>'cell_name');
  if length(area)>160 then raise exception 'Informe uma área com até 160 caracteres.'; end if;
  if p_operator_id is null then
   insert into public.operators(name,role,active,login_name,registration,login_enabled,primary_cell,cells,shift,shift_start_time,shift_end_time,timezone)
    values(v_name,'operator',coalesce((p_data->>'active')::boolean,true),v_login,nullif(btrim(p_data->>'registration'),''),false,area,'{}',v_shift,starts,ends,zone) returning * into op;
  else
   update public.operators set name=v_name,login_name=v_login,registration=coalesce(nullif(btrim(p_data->>'registration'),''),registration),
    active=coalesce((p_data->>'active')::boolean,active),login_enabled=false,primary_cell_id=null,primary_machine_id=null,primary_cell=area,cells='{}',
    shift=v_shift,shift_start_time=starts,shift_end_time=ends,timezone=zone,replacement_enabled=false where id=p_operator_id returning * into op;
   update public.operator_cell_assignments set active=false,is_primary=false,valid_until=now(),updated_at=now() where operator_id=op.id and active;
   update public.operator_machine_assignments set active=false,is_primary=false,valid_until=now(),updated_at=now() where operator_id=op.id and active;
  end if;
 end if;
 -- A personnel number never creates/enables an access credential.
 if nullif(btrim(p_data->>'registration'),'') is null and old_op.credential_hash is null and old_op.registration is null then
  update public.operators set login_enabled=false where id=op.id returning * into op;
 end if;
 new_person:=e.id is null; old_employee:=case when new_person then null else to_jsonb(e) end;
 employee_uuid:=coalesce(e.id,gen_random_uuid()); details:=coalesce(e.source_details,'{}');
 foreach area in array array['job_title','contact_phone','contact_email'] loop
  if p_data ? area then
   if length(coalesce(p_data->>area,''))>320 then raise exception 'Confira os dados de contato e função.'; end if;
   details:=jsonb_set(details,array[area],to_jsonb(btrim(coalesce(p_data->>area,''))));
  end if;
 end loop;
 reference_data:=jsonb_build_object('cell_name',op.primary_cell,'shift',op.shift,'shift_start_time',op.shift_start_time,'shift_end_time',op.shift_end_time,'operator_updated_on',(now() at time zone 'America/Sao_Paulo')::date);
 details:=details||jsonb_build_object('operator_directory',coalesce(details->'operator_directory','{}')||jsonb_build_object(s::text,reference_data));
 if new_person or e.sector_id=s then details:=details||reference_data; end if;
 if new_person then
  insert into public.hr_employees(id,sector_id,name,corporate_id,employer_id,operator_id,active,source,source_key,source_details,created_by)
   values(employee_uuid,s,op.name,number_text,employer,op.id,op.active,'operator_directory',op.id::text,details,actor) returning * into e;
  insert into public.hr_employee_sectors(employee_id,sector_id) values(e.id,s) on conflict do nothing;
 else
  update public.hr_employees set name=op.name,corporate_id=number_text,operator_id=op.id,active=op.active,source_details=details,revision=revision+1,updated_at=now()
   where id=employee_uuid returning * into e;
 end if;
 for k in select distinct sector_id from (select sector_id from public.hr_employee_sectors where employee_id=e.id union select s) x order by 1 loop
  insert into public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) values(k,1,now(),actor)
   on conflict(sector_id) do update set revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor returning revision into n;
  insert into private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) values(k,n,'employee',e.id,e.revision);
 end loop;
 insert into private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data)
  values(s,'employee',e.id,e.revision,actor,case when new_person then 'create_from_operator' else 'save_from_operator' end,old_employee,to_jsonb(e));
 result:=jsonb_build_object('success',true,'operator',(to_jsonb(op)-'registration'-'registration_normalized'-'credential_hash')||jsonb_build_object('employee_id',e.id,'employee_revision',e.revision,'corporate_id',e.corporate_id));
 insert into private.hr_command_receipts values(actor,p_request_id,s,h,result,now());
 return result;
end $function$;
CREATE OR REPLACE FUNCTION private.hr_lsm_source(p_archive boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); p jsonb; r private.hr_source_workbooks%ROWTYPE; original_rows jsonb; BEGIN
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('sector_id',s,'available',false); END IF;
 SELECT * INTO r FROM private.hr_source_workbooks WHERE sector_id=s ORDER BY confirmed_at DESC,id LIMIT 1;
 IF r.id IS NULL THEN RETURN jsonb_build_object('sector_id',s,'available',false,'planning_controls_enabled',private.hr_planning_controls_ready()); END IF;
 SELECT coalesce(jsonb_object_agg(category,rows),'{}'::jsonb) INTO original_rows FROM (
  SELECT c.key category,(SELECT coalesce(jsonb_object_agg(v->>'source_index',v),'{}'::jsonb)
    FROM jsonb_array_elements(coalesce(r.normalized->c.key,'[]'::jsonb)) v WHERE c.value ? (v->>'source_index')) rows
  FROM jsonb_each(r.planning_overrides) c) originals;
 RETURN jsonb_build_object('sector_id',s,'available',true,'id',r.id,'metadata',r.metadata,
  'data',private.hr_lsm_effective(r.normalized,r.planning_overrides,r.planning_active),
  'planning_active',r.planning_active,'planning_overrides',r.planning_overrides,'original_rows',original_rows,
  'planning_controls_enabled',private.hr_planning_controls_ready(),
  'confirmed_at',r.confirmed_at,'confirmed_by',r.confirmed_by,'revision',r.revision,'excluded_intentions',r.excluded_intentions,
  'archive',CASE WHEN p_archive THEN r.archive ELSE NULL END);
END $function$;
CREATE OR REPLACE FUNCTION private.hr_operator_candidates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s uuid:=private.ws_requested_sector(); p jsonb;
begin
 p:=private.hr_permissions(s);
 if p->>'manage_hr_records'<>'true' or not public.can_manage_operators() then
  return jsonb_build_object('sector_id',s,'available',false,'candidates','[]'::jsonb,'employers','[]'::jsonb);
 end if;
 return jsonb_build_object('sector_id',s,'available',true,
  'employers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'establishment_name',establishment_name) order by name),'[]') from public.hr_employers where sector_id=s),
  'candidates',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'corporate_id',e.corporate_id,'employer_id',e.employer_id,'revision',e.revision,
   'active',e.active,'operator_id',e.operator_id,'job_title',e.source_details->>'job_title','contact_phone',e.source_details->>'contact_phone','contact_email',e.source_details->>'contact_email',
   'source_shift',e.source_details->>'shift','shift',coalesce(o.shift,a.shift,e.source_details->>'shift'),'cell_id',coalesce(c.id,a.cell_id),
   'cell_name',coalesce(c.name,a.cell_name,case when e.sector_id=s then e.source_details->>'cell_name' end)) order by e.name),'[]')
  from public.hr_employees e
  left join public.operators o on o.id=e.operator_id and exists(select 1 from public.sector_operators so where so.operator_id=o.id and so.sector_id=s)
  left join public.cells c on c.id=o.primary_cell_id and private.hr_cell_visible(s,c.id)
  left join lateral(select x.cell_id,x.cell_name,x.shift from public.hr_allocations x where x.employee_id=e.id and x.sector_id=s
   and x.valid_from<=(now() at time zone 'America/Sao_Paulo')::date and coalesce(x.valid_until,'infinity')>=(now() at time zone 'America/Sao_Paulo')::date and private.hr_cell_visible(s,x.cell_id)
   order by x.valid_from desc,x.id limit 1) a on true
  where private.hr_employee_in_sector(e.id,s)));
end $function$;
CREATE OR REPLACE FUNCTION private.hr_reconcile_lsm(p_request_id uuid, p_employer_id uuid, p_workbook jsonb, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; h text; receipt private.hr_command_receipts%ROWTYPE;
 r jsonb; e public.hr_employees%ROWTYPE; em public.hr_employments%ROWTYPE; v public.hr_vacation_requests%ROWTYPE;
 old jsonb; a public.hr_allocations%ROWTYPE; c public.cells%ROWTYPE; wb uuid; n integer; p uuid; prior integer;
 employee_count integer:=0; event_count integer:=0; allocation_count integer:=0; result jsonb; BEGIN
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_workbook IS NULL OR octet_length(p_workbook::text)>8000000
  OR coalesce(p_workbook #>> '{metadata,sha256}','') !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_workbook->'archive') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_workbook->'employees') IS DISTINCT FROM 'array' OR jsonb_typeof(p_workbook->'events') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_workbook->'archive') IS DISTINCT FROM (p_workbook #>> '{metadata,sheet_count}')::integer
  OR p_workbook #>> '{metadata,parser_version}' IS DISTINCT FROM 'lsm-workbook-v1' THEN RAISE EXCEPTION 'HR_INVALID_SOURCE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.hr_employers WHERE id=p_employer_id AND sector_id=s) THEN RAISE EXCEPTION 'HR_EMPLOYER_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 h:=md5(jsonb_build_array(s,p_employer_id,p_workbook)::text);
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF; RETURN receipt.result; END IF;
 -- Source verification never changes another sector or an identity already shared.
 FOR r IN SELECT value FROM jsonb_array_elements(p_workbook->'employees') ORDER BY value->>'corporate_id' LOOP
  SELECT * INTO e FROM public.hr_employees WHERE employer_id=p_employer_id AND corporate_id=r->>'corporate_id';
  IF e.id IS NULL OR NOT private.hr_employee_in_sector(e.id,s)
   OR EXISTS(SELECT 1 FROM public.hr_employee_sectors WHERE employee_id=e.id AND sector_id<>s) THEN RAISE EXCEPTION 'HR_SOURCE_IDENTITY_REVIEW_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||e.id,0));
 END LOOP;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 SELECT revision INTO prior FROM public.hr_workspace_settings WHERE sector_id=s FOR UPDATE;
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF coalesce(prior,0) IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM private.hr_source_workbooks WHERE sector_id=s AND sha256=p_workbook #>> '{metadata,sha256}') THEN RAISE EXCEPTION 'HR_SOURCE_ALREADY_CONFIRMED'; END IF;
 INSERT INTO private.hr_source_workbooks(sector_id,employer_id,sha256,metadata,normalized,archive,confirmed_by)
  VALUES(s,p_employer_id,p_workbook #>> '{metadata,sha256}',p_workbook->'metadata',p_workbook-'archive',p_workbook->'archive',actor) RETURNING id INTO wb;
 FOR r IN SELECT value FROM jsonb_array_elements(p_workbook->'employees') LOOP
  SELECT * INTO e FROM public.hr_employees WHERE employer_id=p_employer_id AND corporate_id=r->>'corporate_id' FOR UPDATE;
  old:=to_jsonb(e);
  UPDATE public.hr_employees SET source_details=r||jsonb_build_object('verified_at',now(),'workbook_id',wb),revision=revision+1,updated_at=now() WHERE id=e.id RETURNING * INTO e;
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'employee',e.id,e.revision,actor,'verify_lsm_source',old,to_jsonb(e));
  SELECT * INTO em FROM public.hr_employments WHERE employee_id=e.id AND employer_id=p_employer_id ORDER BY admission_date LIMIT 1 FOR UPDATE;
  IF em.id IS NULL OR em.admission_date IS DISTINCT FROM (r->>'admission_date')::date THEN RAISE EXCEPTION 'HR_SOURCE_EMPLOYMENT_REVIEW_REQUIRED'; END IF;
  old:=to_jsonb(em);
  UPDATE public.hr_employments SET status=CASE WHEN e.active AND (r->>'active')::boolean THEN 'active' ELSE status END,revision=revision+1,updated_at=now() WHERE id=em.id RETURNING * INTO em;
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'employment',em.id,em.revision,actor,'verify_lsm_source',old,to_jsonb(em));
  employee_count:=employee_count+1;
  IF r->>'cell_name' NOT IN('ADM','Almoxarifado') AND r->>'shift' IN('1','2','3') AND e.active THEN
   SELECT x.* INTO c FROM public.cells x JOIN public.sector_cells sc ON sc.cell_id=x.id WHERE sc.sector_id=s AND btrim(x.name)=CASE r->>'cell_name' WHEN 'Expedição' THEN 'Expedição !' WHEN 'Borda' THEN 'Bordo' ELSE r->>'cell_name' END;
   IF c.id IS NULL OR NOT private.hr_cell_visible(s,c.id) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.hr_allocations WHERE employee_id=e.id AND sector_id=s) THEN
    INSERT INTO public.hr_allocations(employee_id,employment_id,sector_id,cell_id,cell_name,shift,valid_from,created_by)
     VALUES(e.id,em.id,s,c.id,c.name,r->>'shift',(now() AT TIME ZONE 'America/Sao_Paulo')::date,actor) RETURNING * INTO a;
    INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,current_data) VALUES(s,'allocation',a.id,a.revision,actor,'verify_lsm_source',to_jsonb(a));
    allocation_count:=allocation_count+1;
   END IF;
  END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(p_workbook->'events') LOOP
  SELECT * INTO e FROM public.hr_employees WHERE employer_id=p_employer_id AND corporate_id=r->>'corporate_id';
  IF e.id IS NULL OR NOT private.hr_employee_in_sector(e.id,s) THEN RAISE EXCEPTION 'HR_SOURCE_IDENTITY_REVIEW_REQUIRED'; END IF;
  SELECT * INTO v FROM public.hr_vacation_requests WHERE employee_id=e.id AND sector_id=s AND start_date=(r->>'start_date')::date AND end_date=(r->>'end_date')::date FOR UPDATE;
  IF v.id IS NULL OR v.status<>'draft' OR v.source NOT ILIKE '%LSM%' OR r->>'status' NOT IN('approved','in_progress','completed')
   OR (r->>'days')::integer<>((r->>'end_date')::date-(r->>'start_date')::date+1) THEN RAISE EXCEPTION 'HR_SOURCE_EVENT_REVIEW_REQUIRED'; END IF;
  old:=to_jsonb(v);
  UPDATE public.hr_vacation_requests SET status=r->>'status',projected=false,historical_fact=true,historical_status=r->>'original_status',
   legal_validation=legal_validation||jsonb_build_object('external_fact',true,'source_workbook',wb,'source_ids',r->'source_ids','verified_by',actor,'verified_at',now(),'native_legal_approval',false),
   revision=revision+1,updated_at=now() WHERE id=v.id RETURNING * INTO v;
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'vacation',v.id,v.revision,actor,'verify_external_fact',old,to_jsonb(v));
  event_count:=event_count+1;
 END LOOP;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor)
  ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'source_workbook',wb,1);
 result:=jsonb_build_object('sector_id',s,'workbook_id',wb,'sha256',p_workbook #>> '{metadata,sha256}','employee_count',employee_count,'event_count',event_count,
  'allocation_count',allocation_count,'sheet_count',jsonb_array_length(p_workbook->'archive'),'revision',n,'request_id',p_request_id);
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,current_data) VALUES(s,'source_workbook',wb,1,actor,'confirm_verified_source',result);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now()); RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION private.hr_update_lsm_planning(p_request_id uuid, p_workbook_id uuid, p_expected_revision integer, p_category text, p_source_index integer, p_patch jsonb, p_planning_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; wb private.hr_source_workbooks%ROWTYPE;
 receipt private.hr_command_receipts%ROWTYPE; h text; previous jsonb; result jsonb; n integer;
 allowed text[]; numeric_fields text[]; integer_fields text[]; k text; v jsonb; quantity numeric;
 source_row jsonb; old_patch jsonb; patch jsonb; effective jsonb; cell public.cells%ROWTYPE; category_overrides jsonb;
BEGIN
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF p_request_id IS NULL OR p_workbook_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<1
  OR p_patch IS NULL OR jsonb_typeof(p_patch)<>'object' OR octet_length(p_patch::text)>16384
  OR (p_category IS NULL) IS DISTINCT FROM (p_source_index IS NULL)
  OR p_category IS NULL AND (p_planning_active IS NULL OR p_patch<>'{}'::jsonb)
  OR p_category IS NOT NULL AND (p_category NOT IN('capacity','demand','scenarios','routes','costs','parameters') OR p_source_index<1)
 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_PATCH'; END IF;
 h:=encode(sha256(convert_to(jsonb_build_array('lsm-planning-v1',s,p_workbook_id,p_expected_revision,p_category,p_source_index,p_patch,p_planning_active)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.hr_source_workbooks WHERE id=p_workbook_id AND sector_id=s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF;
  -- Cell mappings must remain authorized even when replaying an old receipt.
  IF p_patch->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(p_patch->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  RETURN receipt.result;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 SELECT * INTO wb FROM private.hr_source_workbooks WHERE id=p_workbook_id AND sector_id=s FOR UPDATE;
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF wb.id IS NULL THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF wb.revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 previous:=jsonb_build_object('id',wb.id,'sector_id',s,'revision',wb.revision,'planning_active',wb.planning_active,'planning_overrides',wb.planning_overrides);
 IF p_category IS NOT NULL THEN
  allowed:=ARRAY['active','cell_id','metric_unit','valid_from','valid_until']||CASE p_category
   WHEN 'capacity' THEN ARRAY['equipeminima','equipeideal','equipemaxima','horasliquidasmes','oee','produtividadepadraounidh','limitesimultaneoferias','coberturaminima','limiteocupacaoseguro','permitirferias','production_basis','team_rate_per_hour','reference_team_size','goal_distribution']
   WHEN 'demand' THEN ARRAY['ano','mes','previsaodemanda','demandaconfirmada','fonte','observacao','considerar']
   WHEN 'scenarios' THEN ARRAY['cenario','ano','mes','disponiveisbase','afastamentosadicionais','temporarios','transferenciasrecebidas','horasextradisponiveis','aumentodemanda']
   WHEN 'routes' THEN ARRAY['produto','familia','operacao','turnopreferencial','tempopadraominunid','produtividadeunidh','perdapadrao','custoopcionalrunid','observacao']
   WHEN 'costs' THEN ARRAY['customediorh','adicionalhe','fonte','custoaplicadorh','custoindividualrh','usarindividual']
   WHEN 'parameters' THEN ARRAY['parametro','valor','unidade','observacao'] END;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) x WHERE NOT x=ANY(allowed)) THEN RAISE EXCEPTION 'HR_FORBIDDEN_FIELD'; END IF;
  IF jsonb_typeof(wb.normalized->p_category) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'HR_SOURCE_ROW_NOT_FOUND'; END IF;
  SELECT value INTO source_row FROM jsonb_array_elements(wb.normalized->p_category) WHERE value->>'source_index'=p_source_index::text;
  IF source_row IS NULL OR (SELECT count(*) FROM jsonb_array_elements(wb.normalized->p_category) WHERE value->>'source_index'=p_source_index::text)<>1 THEN RAISE EXCEPTION 'HR_SOURCE_ROW_NOT_FOUND'; END IF;
  old_patch:=coalesce(wb.planning_overrides #> ARRAY[p_category,p_source_index::text],'{}'::jsonb);
  numeric_fields:=ARRAY['equipeminima','equipeideal','equipemaxima','horasliquidasmes','oee','produtividadepadraounidh','limitesimultaneoferias','coberturaminima','limiteocupacaoseguro','ano','previsaodemanda','demandaconfirmada','disponiveisbase','afastamentosadicionais','temporarios','transferenciasrecebidas','horasextradisponiveis','aumentodemanda','tempopadraominunid','produtividadeunidh','perdapadrao','custoopcionalrunid','customediorh','adicionalhe','custoaplicadorh','custoindividualrh','team_rate_per_hour','reference_team_size'];
  integer_fields:=ARRAY['equipeminima','equipeideal','equipemaxima','limitesimultaneoferias','ano','disponiveisbase','afastamentosadicionais','temporarios','transferenciasrecebidas','reference_team_size'];
  FOR k,v IN SELECT key,value FROM jsonb_each(p_patch) LOOP
   -- Null clears a previous override and restores that immutable input.
   IF v='null'::jsonb THEN
    IF k IN('active','goal_distribution') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
    CONTINUE;
   END IF;
   IF k=ANY(numeric_fields) THEN
    IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
    quantity:=(v #>> '{}')::numeric;
    IF quantity<0 OR quantity>1000000000 OR k=ANY(integer_fields) AND quantity<>trunc(quantity)
     OR k IN('oee','coberturaminima','perdapadrao') AND quantity>1 OR k='ano' AND quantity NOT BETWEEN 1900 AND 2200
     OR k='reference_team_size' AND quantity<1 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='active' THEN
    IF jsonb_typeof(v)<>'boolean' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='cell_id' THEN
    IF jsonb_typeof(v)<>'string' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
    SELECT * INTO cell FROM public.cells WHERE id=(v #>> '{}')::uuid AND EXISTS(SELECT 1 FROM public.sector_cells c WHERE c.cell_id=public.cells.id AND c.sector_id=s);
    IF cell.id IS NULL OR NOT private.hr_cell_visible(s,cell.id) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
   ELSIF k='metric_unit' THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' NOT IN('pieces','sheets','meters','covers','peças','chapas','metros','capas') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='production_basis' THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' NOT IN('labor','team') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='goal_distribution' THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' NOT IN('collective','equal') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k IN('valid_from','valid_until') THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' !~ '^\d{4}-\d{2}-\d{2}$' OR ((v #>> '{}')::date)::text IS DISTINCT FROM v #>> '{}' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='valor' THEN
    IF jsonb_typeof(v) NOT IN('number','string','boolean') OR length(v::text)>2000 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSE
    IF jsonb_typeof(v)<>'string' OR length(v #>> '{}')>2000 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   END IF;
  END LOOP;
  patch:=jsonb_strip_nulls(old_patch||p_patch);
  IF patch->>'metric_unit' IS NOT NULL THEN patch:=patch||jsonb_build_object('metric_unit',CASE patch->>'metric_unit'
   WHEN 'peças' THEN 'pieces' WHEN 'chapas' THEN 'sheets' WHEN 'metros' THEN 'meters' WHEN 'capas' THEN 'covers' ELSE patch->>'metric_unit' END); END IF;
  effective:=source_row||patch;
  IF p_category='capacity' AND effective->>'production_basis'='team' AND (effective->>'team_rate_per_hour' IS NULL
   OR effective->>'reference_team_size' IS NULL OR (effective->>'reference_team_size')::numeric<1) THEN RAISE EXCEPTION 'HR_TEAM_REFERENCE_REQUIRED'; END IF;
  IF effective->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(effective->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF effective->>'valid_from' IS NOT NULL AND effective->>'valid_until' IS NOT NULL AND (effective->>'valid_until')::date<(effective->>'valid_from')::date THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_WINDOW'; END IF;
  IF p_category='capacity' AND (effective->>'equipeminima')::numeric IS NOT NULL AND (effective->>'equipeideal')::numeric IS NOT NULL AND (effective->>'equipeminima')::numeric>(effective->>'equipeideal')::numeric
   OR p_category='capacity' AND (effective->>'equipemaxima')::numeric IS NOT NULL AND (effective->>'equipeideal')::numeric IS NOT NULL AND (effective->>'equipeideal')::numeric>(effective->>'equipemaxima')::numeric THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_STAFF'; END IF;
  category_overrides:=coalesce(wb.planning_overrides->p_category,'{}'::jsonb)||jsonb_build_object(p_source_index::text,patch);
  wb.planning_overrides:=jsonb_set(wb.planning_overrides,ARRAY[p_category],category_overrides);
 END IF;
 UPDATE private.hr_source_workbooks SET planning_active=coalesce(p_planning_active,wb.planning_active),planning_overrides=wb.planning_overrides,revision=revision+1 WHERE id=wb.id RETURNING * INTO wb;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor)
  ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
 result:=jsonb_build_object('id',wb.id,'sector_id',s,'revision',wb.revision,'planning_active',wb.planning_active,'planning_overrides',wb.planning_overrides);
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'source_workbook',wb.id,wb.revision,actor,'planning_override',previous,result);
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'source_workbook',wb.id,wb.revision);
 result:=jsonb_build_object('entity','source_workbook','record',result,'revision',n,'request_id',p_request_id);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now());
 RETURN result;
END $function$;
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
 result:=jsonb_set(result,'{absences}',(result->'absences')||private.manual_report_people_absences(s,p_from,p_to,ids,hr));
 RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION private.manual_daily_report_roster(p_sector uuid, p_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 with directory as (
  select e.id employee_id,e.operator_id,e.name,e.corporate_id registration,e.source_details,e.sector_id employee_sector
   from public.hr_employees e where e.active and (e.sector_id=p_sector or private.hr_employee_in_sector(e.id,p_sector))
  union all
  select null::uuid,o.id,o.name,null::text,'{}'::jsonb,p_sector from public.operators o
   join public.sector_operators so on so.operator_id=o.id and so.sector_id=p_sector
   where o.active and not exists(select 1 from public.hr_employees e where e.operator_id=o.id and e.active
    and (e.sector_id=p_sector or private.hr_employee_in_sector(e.id,p_sector)))
 ), resolved as (
  select d.*,o.active operator_active,o.shift operator_shift,
   coalesce(c.name,allocated.name,case when o.primary_cell_id is null then nullif(o.primary_cell,'') end,
    case when d.employee_sector=p_sector then nullif(d.source_details->>'cell_name','') end) cell_name,
   coalesce(c.id,allocated.id) cell_id,
   case when p_date<(now() at time zone 'America/Sao_Paulo')::date then coalesce(a.shift,o.shift,d.source_details->>'shift')
    else coalesce(o.shift,a.shift,d.source_details->>'shift') end shift_value,
   coalesce(assigned.names,'{}'::text[]) assignment_names
  from directory d
  left join public.operators o on o.id=d.operator_id and exists(select 1 from public.sector_operators so where so.operator_id=o.id and so.sector_id=p_sector)
  left join public.cells c on c.id=o.primary_cell_id and c.active and exists(select 1 from public.sector_cells sc where sc.cell_id=c.id and sc.sector_id=p_sector)
  left join lateral(select x.cell_id,x.shift from public.hr_allocations x
   where x.employee_id=d.employee_id and x.sector_id=p_sector and x.valid_from<=p_date and(x.valid_until is null or x.valid_until>=p_date)
   order by x.valid_from desc,x.id limit 1) a on true
  left join public.cells allocated on allocated.id=a.cell_id and allocated.active
   and exists(select 1 from public.sector_cells sc where sc.cell_id=allocated.id and sc.sector_id=p_sector)
  left join lateral(select array_agg(distinct cc.name) names from public.cells cc join public.sector_cells sc on sc.cell_id=cc.id and sc.sector_id=p_sector
   where cc.active and (cc.id=c.id or cc.name=any(o.cells) or exists(select 1 from public.operator_cell_assignments ca where ca.operator_id=o.id and ca.cell_id=cc.id and ca.active
    and ca.valid_from<=now() and(ca.valid_until is null or ca.valid_until>now())))) assigned on true
 )
 select coalesce(jsonb_agg(jsonb_build_object('employee_id',employee_id,'operator_id',operator_id,'name',name,
  'registration',registration,'cell_id',cell_id,'cell_name',cell_name,
  'cells',case when cell_name is null then to_jsonb(assignment_names) else to_jsonb(array(select distinct x from unnest(assignment_names||array[cell_name]) x)) end,
  'shift',case substring(shift_value from '[123]') when '1' then '1º Turno' when '2' then '2º Turno' when '3' then '3º Turno' else null end) order by name),'[]')
 from resolved where operator_id is null or operator_active is true
$function$;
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
   AND (p_hr OR e.id=ANY(p_employee_ids) AND private.hr_cell_visible(p_sector,c.id))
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
CREATE OR REPLACE FUNCTION private.people_control_vacation(p_request_id uuid, p_payload jsonb, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; e public.hr_employees%rowtype;
 em public.hr_employments%rowtype; v public.hr_vacation_requests%rowtype; old jsonb; receipt private.hr_command_receipts%rowtype;
 eid uuid; vid uuid; first_day date; last_day date; confirmed boolean; cancel_record boolean; imported_schedule boolean:=false; correction_reason text; requested_abono numeric; h text; result jsonb; n integer; k uuid;
begin
 perms:=private.hr_permissions(s);
 if not coalesce((perms->>'manage_hr_records')::boolean,false) and not coalesce((perms->>'manage_schedules')::boolean,false) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or length(p_payload::text)>4096 or exists(select 1 from jsonb_object_keys(p_payload) x where x not in('id','employee_id','start_date','end_date','control_confirmed','cancel','change_reason','abono_days')) then raise exception 'HR_INVALID_COMMAND'; end if;
 eid:=(p_payload->>'employee_id')::uuid; vid:=nullif(p_payload->>'id','')::uuid;
 if eid is null or not private.hr_employee_in_sector(eid,s) then raise exception 'HR_RESOURCE_OUTSIDE_SECTOR' using errcode='42501'; end if;
 if not (perms->>'manage_hr_records')::boolean and not (private.hr_operational_person_visible(eid,s,p_payload) or exists(
  select 1 from public.hr_employees he join public.operators o on o.id=he.operator_id join public.sector_operators so on so.operator_id=o.id and so.sector_id=s
  where he.id=eid and private.hr_cell_visible(s,o.primary_cell_id))) then raise exception 'HR_PERSON_OUTSIDE_CELL_SCOPE' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s);
 if not coalesce((perms->>'manage_hr_records')::boolean,false) and not coalesce((perms->>'manage_schedules')::boolean,false) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 h:=md5(jsonb_build_array(s,'people_control_vacation',p_payload,p_expected_revision)::text);
 select * into receipt from private.hr_command_receipts where actor_id=actor and request_id=p_request_id;
 if found then
  if receipt.sector_id<>s or receipt.payload_hash<>h then raise exception 'HR_IDEMPOTENCY_CONFLICT'; end if;
  if receipt.result #>> '{record,status}' in('approved','in_progress','completed') and not coalesce((perms->>'manage_hr_records')::boolean,false) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
  return receipt.result;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('hr/person/'||eid,0));
 for k in select distinct sector_id from (select sector_id from public.hr_employee_sectors where employee_id=eid union select s) x order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended('hr/workspace/'||k,0));
 end loop;
 select * into e from public.hr_employees where id=eid for update;
 perms:=private.hr_permissions(s);
 if not coalesce((perms->>'manage_hr_records')::boolean,false) and not coalesce((perms->>'manage_schedules')::boolean,false) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 if not private.hr_employee_in_sector(eid,s) or not (perms->>'manage_hr_records')::boolean and not (private.hr_operational_person_visible(eid,s,p_payload) or exists(
  select 1 from public.operators o join public.sector_operators so on so.operator_id=o.id and so.sector_id=s where o.id=e.operator_id and private.hr_cell_visible(s,o.primary_cell_id))) then raise exception 'HR_PERSON_OUTSIDE_CELL_SCOPE' using errcode='42501'; end if;
 if not e.active then raise exception 'O colaborador está inativo.'; end if;
 if vid is not null then
  select * into v from public.hr_vacation_requests where id=vid for update;
  if not found or v.employee_id<>eid or v.sector_id<>s then raise exception 'HR_RESOURCE_OUTSIDE_SECTOR' using errcode='42501'; end if;
  if v.revision is distinct from p_expected_revision then raise exception 'HR_STALE_REVISION' using errcode='40001'; end if;
  imported_schedule:=v.historical_fact and v.source like 'LSM-Ferias%' and v.compliance_status='pending'
   and nullif(v.legal_validation->>'checked_at','') is null
   and not exists(select 1 from public.hr_vacation_ledger l where l.request_id=v.id);
  if v.status not in('draft','requested','under_review','in_review') and not(imported_schedule and v.status in('approved','in_progress','completed')) then raise exception 'Este registro possui uma decisão de RH. Use a revisão de RH para alterá-lo.'; end if;
  if imported_schedule and not coalesce((perms->>'manage_hr_records')::boolean,false) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
  old:=to_jsonb(v);
 elsif p_expected_revision is not null then raise exception 'HR_STALE_REVISION' using errcode='40001';
 end if;
 cancel_record:=coalesce((p_payload->>'cancel')::boolean,false);
 first_day:=coalesce(nullif(p_payload->>'start_date','')::date,v.start_date); last_day:=coalesce(nullif(p_payload->>'end_date','')::date,v.end_date);
 confirmed:=coalesce((p_payload->>'control_confirmed')::boolean,v.control_confirmed,false);
 correction_reason:=nullif(btrim(p_payload->>'change_reason'),'');
 -- Record the sale request only; legal approval and ledger movements remain separate.
 requested_abono:=coalesce(v.abono_days,0);
 if p_payload ? 'abono_days' then
  if jsonb_typeof(p_payload->'abono_days') is distinct from 'number' then raise exception 'HR_ABONO_INVALID'; end if;
  requested_abono:=(p_payload->>'abono_days')::numeric;
  if requested_abono<0 or requested_abono>10 or requested_abono<>trunc(requested_abono) then raise exception 'HR_ABONO_INVALID'; end if;
  if requested_abono<>coalesce(v.abono_days,0) and (v.financial_status='paid' or v.payment_date is not null) then raise exception 'HR_PAID_ABONO_LOCKED'; end if;
  if requested_abono>0 and exists(select 1 from public.hr_vacation_periods vp where vp.id=v.period_id and vp.validation_status='validated' and requested_abono>floor(vp.entitlement_days/3)) then raise exception 'HR_ABONO_INVALID'; end if;
 end if;
 if imported_schedule then
  if length(coalesce(correction_reason,''))<10 or length(correction_reason)>2000 then raise exception 'Informe o motivo da correção do agendamento importado (10 a 2000 caracteres).'; end if;
  if cancel_record then raise exception 'O cancelamento de um registro importado exige revisão de RH.'; end if;
  -- Pending imported facts may have incorrect historical dates; every correction is audited.
  if (select count(*) from public.hr_vacation_segments seg where seg.request_id=v.id)>1
   or exists(select 1 from public.hr_vacation_segments seg where seg.request_id=v.id and(seg.start_date<>v.start_date or seg.end_date<>v.end_date)) then raise exception 'As parcelas deste registro exigem revisão de RH antes de corrigir as datas.'; end if;
  confirmed:=true;
 end if;
 if first_day is null or last_day is null or last_day<first_day or last_day>first_day+60 or(cancel_record and vid is null) then raise exception 'Confira o início e o fim das férias (até 61 dias).'; end if;
 if confirmed and not cancel_record and exists(select 1 from public.hr_vacation_requests x where x.employee_id=eid and x.id is distinct from vid
  and x.status not in('cancelled','rejected') and(x.control_confirmed or x.status in('approved','in_progress','completed')) and daterange(x.start_date,x.end_date,'[]')&&daterange(first_day,last_day,'[]')) then raise exception 'Já existe um período confirmado de férias para esta pessoa nestas datas.'; end if;
 select * into em from public.hr_employments where employee_id=eid and(id=v.employment_id or v.employment_id is null and sector_id=s and status in('active','pending'))
  order by (id=v.employment_id) desc nulls last,(status='active') desc,admission_date desc nulls last,id limit 1;
 if em.id is null then
  -- Unknown contractual dates remain unknown. This pending reference only links
  -- the employee to the existing vacation table and can be completed later.
  insert into public.hr_employments(sector_id,employee_id,employer_id,status,source,validation_status,created_by)
   values(s,eid,e.employer_id,'pending','people_control','pending',actor) returning * into em;
  insert into private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,current_data)
   values(s,'employment',em.id,em.revision,actor,'create_control_reference',to_jsonb(em));
 end if;
 if(em.admission_date is not null and first_day<em.admission_date) or(em.termination_date is not null and last_day>em.termination_date) then raise exception 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; end if;
 if vid is null then
  insert into public.hr_vacation_requests(sector_id,employee_id,employment_id,start_date,end_date,abono_days,status,source,projected,control_confirmed,created_by)
   values(s,eid,em.id,first_day,last_day,requested_abono,'draft','people_control',true,confirmed,actor) returning * into v;
 else
  update public.hr_vacation_requests set start_date=first_day,end_date=last_day,abono_days=requested_abono,
   abono_request_date=case when p_payload ? 'abono_days' and requested_abono=0 then null else abono_request_date end,control_confirmed=confirmed and not cancel_record,
   change_reason=case when imported_schedule then correction_reason else change_reason end,
   status=case when cancel_record then 'cancelled' else status end,revision=revision+1,updated_at=now() where id=vid returning * into v;
 end if;
 if imported_schedule then update public.hr_vacation_segments set start_date=first_day,end_date=last_day where request_id=v.id; end if;
 for k in select distinct sector_id from (select sector_id from public.hr_employee_sectors where employee_id=eid union select s) x order by 1 loop
  insert into public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) values(k,1,now(),actor)
   on conflict(sector_id) do update set revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor returning revision into n;
  insert into private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) values(k,n,'vacation',v.id,v.revision);
 end loop;
 insert into private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data)
  values(s,'vacation',v.id,v.revision,actor,case when imported_schedule then 'correct_imported_schedule' when cancel_record then 'cancel_control' else 'save_control' end,old,to_jsonb(v));
 result:=jsonb_build_object('entity','vacation','record',jsonb_build_object('id',v.id,'employee_id',v.employee_id,'start_date',v.start_date,'end_date',v.end_date,'abono_days',v.abono_days,'control_confirmed',v.control_confirmed,'status',v.status,'revision',v.revision,'historical_fact',v.historical_fact,'source',v.source,'compliance_status',v.compliance_status),'request_id',p_request_id,'revision',n);
 insert into private.hr_command_receipts values(actor,p_request_id,s,h,result,now()); return result;
end $function$;REVOKE ALL ON FUNCTION private.hr_can_manage_supervisors(uuid),private.hr_supervisor_can_view(uuid,uuid),private.hr_supervised_employee_in_sector(uuid,uuid),private.hr_supervised_operator_visible(uuid,uuid),private.hr_set_employee_supervisor(uuid,uuid,uuid,integer),public.set_employee_supervisor_v1(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
