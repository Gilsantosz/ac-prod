-- Expose the existing sale request in operational scheduling; no legal grant or data rewrite.
do $guard$ begin
 if md5(pg_get_functiondef('private.people_control_vacation(uuid,jsonb,integer)'::regprocedure))<>'2c3994ee62a77d3ee2c195785ff0a659' then raise exception 'PEOPLE_CONTROL_ABONO_FUNCTION_DRIFT'; end if;
end $guard$;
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
end $function$

