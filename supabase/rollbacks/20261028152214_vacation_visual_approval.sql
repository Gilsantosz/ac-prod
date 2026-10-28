-- Visual vacation approval: date/acquisition notices and emergency decisions.
-- Keep existing permissions, team isolation, idempotency, revisions and audit.
DO $migration$
DECLARE current_definition text:=pg_get_functiondef('private.people_control_vacation(uuid,jsonb,integer)'::regprocedure);
BEGIN
 IF md5(current_definition) = 'b855da5549787da1fbe452cf8d24a92c' THEN RETURN; END IF;
 IF md5(current_definition) <> '045fada47201fa0202f297efe763fa20' THEN RAISE EXCEPTION 'VISUAL_VACATION_FUNCTION_DRIFT: people_control_vacation'; END IF;
 current_definition:=replace(current_definition,$old0$'status',v.status,'approval_kind',v.legal_validation->>'approval_kind','revision',v.revision$old0$,$new0$'status',v.status,'revision',v.revision$new0$);
 current_definition:=replace(current_definition,$old1$case when approve_record and emergency_record then 'approve_visual_emergency' when approve_record then 'approve_visual' when imported_schedule then 'correct_imported_schedule'$old1$,$new1$case when imported_schedule then 'correct_imported_schedule'$new1$);
 current_definition:=replace(current_definition,$old2$status=case when cancel_record then 'cancelled' when approve_record then 'approved' else status end,
   legal_validation=case when approve_record then coalesce(legal_validation,'{}'::jsonb)||jsonb_build_object('mode','visual_control','approval_kind',case when emergency_record then 'emergency' else 'regular' end,'approved_at',now(),'approved_by',actor,'warnings_only',true) else legal_validation end,
   revision=revision+1$old2$,$new2$status=case when cancel_record then 'cancelled' else status end,revision=revision+1$new2$);
 current_definition:=replace(current_definition,$old3$ if approve_record then
  if vid is null or cancel_record then raise exception 'HR_INVALID_COMMAND'; end if;
  select * into acquisition from public.hr_vacation_periods where id=v.period_id and employment_id=em.id;
  emergency_record:=emergency_record or coalesce(first_day<=acquisition.acquisition_end,false) or coalesce(last_day>acquisition.concession_end,false)
   or coalesce(acquisition.acquisition_end>=(now() at time zone 'America/Sao_Paulo')::date,false);
  confirmed:=true;
 end if;
 if vid is null then
  insert$old3$,$new3$ if vid is null then
  insert$new3$);
 current_definition:=replace(current_definition,$old4$ if not approve_record and ((em.admission_date is not null and first_day<em.admission_date) or(em.termination_date is not null and last_day>em.termination_date)) then$old4$,$new4$ if(em.admission_date is not null and first_day<em.admission_date) or(em.termination_date is not null and last_day>em.termination_date) then$new4$);
 current_definition:=replace(current_definition,$old5$ if confirmed and not cancel_record and not approve_record and exists$old5$,$new5$ if confirmed and not cancel_record and exists$new5$);
 current_definition:=replace(current_definition,$old6$change_reason=case when imported_schedule and not approve_record then correction_reason$old6$,$new6$change_reason=case when imported_schedule then correction_reason$new6$);
 current_definition:=replace(current_definition,$old7$ if imported_schedule and not approve_record then$old7$,$new7$ if imported_schedule then$new7$);
 current_definition:=replace(current_definition,$old8$ confirmed:=approve_record or coalesce($old8$,$new8$ confirmed:=coalesce($new8$);
 current_definition:=replace(current_definition,$old9$  if v.legal_validation->>'mode'='visual_control' and v.status in('approved','in_progress','completed') and not coalesce((perms->>'approve_vacations')::boolean,false) then raise exception 'HR_APPROVAL_PERMISSION_REQUIRED' using errcode='42501'; end if;
  if approve_record and exists(select 1 from public.hr_vacation_ledger l where l.request_id=v.id) then raise exception 'HR_OFFICIAL_PERIOD_LOCKED'; end if;
  old:=to_jsonb(v);$old9$,$new9$  old:=to_jsonb(v);$new9$);
 current_definition:=replace(current_definition,$old10$if v.status not in('draft','requested','under_review','in_review') and not(imported_schedule and v.status in('approved','in_progress','completed')) and not(v.control_confirmed and v.legal_validation->>'mode'='visual_control' and v.status in('approved','in_progress','completed')) then$old10$,$new10$if v.status not in('draft','requested','under_review','in_review') and not(imported_schedule and v.status in('approved','in_progress','completed')) then$new10$);
 current_definition:=replace(current_definition,$old11$ if approve_record and not coalesce((perms->>'approve_vacations')::boolean,false) then raise exception 'HR_APPROVAL_PERMISSION_REQUIRED' using errcode='42501'; end if;
 if not e.active then$old11$,$new11$ if not e.active then$new11$);
 current_definition:=replace(current_definition,$old12$if receipt.result #>> '{record,status}' in('approved','in_progress','completed') and not coalesce((perms->>'approve_vacations')::boolean,false)$old12$,$new12$if receipt.result #>> '{record,status}' in('approved','in_progress','completed') and not coalesce((perms->>'manage_hr_records')::boolean,false)$new12$);
 current_definition:=replace(current_definition,$old13$ if (p_payload ? 'approve' and jsonb_typeof(p_payload->'approve')<>'boolean') or (p_payload ? 'emergency' and jsonb_typeof(p_payload->'emergency')<>'boolean') then raise exception 'HR_INVALID_COMMAND'; end if;
 if approve_record and not coalesce((perms->>'approve_vacations')::boolean,false) then raise exception 'HR_APPROVAL_PERMISSION_REQUIRED' using errcode='42501'; end if;
 eid:=(p_payload->>'employee_id')::uuid;$old13$,$new13$ eid:=(p_payload->>'employee_id')::uuid;$new13$);
 current_definition:=replace(current_definition,$old14$'change_reason','abono_days','approve','emergency'))$old14$,$new14$'change_reason','abono_days'))$new14$);
 current_definition:=replace(current_definition,$old15$and not coalesce((perms->>'manage_schedules')::boolean,false) and not coalesce((perms->>'manage_vacations')::boolean,false) then$old15$,$new15$and not coalesce((perms->>'manage_schedules')::boolean,false) then$new15$);
 current_definition:=replace(current_definition,$old16$approve_record boolean:=coalesce((p_payload->>'approve')::boolean,false); emergency_record boolean:=coalesce((p_payload->>'emergency')::boolean,false); acquisition public.hr_vacation_periods%rowtype; eid uuid; vid uuid; first_day date;$old16$,$new16$eid uuid; vid uuid; first_day date;$new16$);
 IF md5(current_definition) <> 'b855da5549787da1fbe452cf8d24a92c' THEN RAISE EXCEPTION 'VISUAL_VACATION_PATCH_INCOMPLETE: people_control_vacation'; END IF;
 EXECUTE current_definition;
END $migration$;

DO $migration$
DECLARE current_definition text:=pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure);
BEGIN
 IF md5(current_definition) = '82db8ec6d76665741b1c3549d06bcca9' THEN RETURN; END IF;
 IF md5(current_definition) <> 'bdb246fe08104909f4fe169a17072c79' THEN RAISE EXCEPTION 'VISUAL_VACATION_FUNCTION_DRIFT: hr_command'; END IF;
 current_definition:=replace(current_definition,$old0$ -- Explicit visual approval uses the existing scoped, revisioned control command.
 IF p_entity='vacation' AND p_operation='approve_visual' THEN
  IF p_payload->>'status' IS DISTINCT FROM 'approved' OR nullif(p_payload->>'id','') IS NULL
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) x WHERE x NOT IN('id','status','emergency'))
   OR p_payload ? 'emergency' AND jsonb_typeof(p_payload->'emergency')<>'boolean' THEN RAISE EXCEPTION 'HR_INVALID_COMMAND'; END IF;
  SELECT r.employee_id INTO employee FROM public.hr_vacation_requests r WHERE r.id=(p_payload->>'id')::uuid;
  RETURN private.people_control_vacation(p_request_id,jsonb_build_object('id',p_payload->'id','employee_id',employee,'approve',true,'emergency',coalesce((p_payload->>'emergency')::boolean,false)),p_expected_revision);
 END IF;
 IF p_entity='import_batch' AND p_operation='apply' THEN$old0$,$new0$ IF p_entity='import_batch' AND p_operation='apply' THEN$new0$);
 IF md5(current_definition) <> '82db8ec6d76665741b1c3549d06bcca9' THEN RAISE EXCEPTION 'VISUAL_VACATION_PATCH_INCOMPLETE: hr_command'; END IF;
 EXECUTE current_definition;
END $migration$;

DO $migration$
DECLARE current_definition text:=pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure);
BEGIN
 IF md5(current_definition) = 'e42084045041b5d1f9fdaaca5b2711fe' THEN RETURN; END IF;
 IF md5(current_definition) <> 'e7233094322801a94a5101cea91ee19e' THEN RAISE EXCEPTION 'VISUAL_VACATION_FUNCTION_DRIFT: hr_workspace_snapshot'; END IF;
 current_definition:=replace(current_definition,$old0$to_jsonb(r)||jsonb_build_object('approval_kind',r.legal_validation->>'approval_kind','timezone',coalesce(er.timezone,'America/Sao_Paulo'))$old0$,$new0$to_jsonb(r)||jsonb_build_object('timezone',coalesce(er.timezone,'America/Sao_Paulo'))$new0$);
 current_definition:=replace(current_definition,$old1$'control_confirmed',r.control_confirmed,'approval_kind',r.legal_validation->>'approval_kind','imported_schedule'$old1$,$new1$'control_confirmed',r.control_confirmed,'imported_schedule'$new1$);
 IF md5(current_definition) <> 'e42084045041b5d1f9fdaaca5b2711fe' THEN RAISE EXCEPTION 'VISUAL_VACATION_PATCH_INCOMPLETE: hr_workspace_snapshot'; END IF;
 EXECUTE current_definition;
END $migration$;
