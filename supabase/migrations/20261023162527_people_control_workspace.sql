-- Operational vacation control uses the existing personnel records. Confirmation
-- here affects planning coverage only; it never grants official vacation rights.
alter table public.hr_vacation_requests add column control_confirmed boolean not null default false;

create function private.people_control_vacation(p_request_id uuid,p_payload jsonb,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $function$
declare s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; e public.hr_employees%rowtype;
 em public.hr_employments%rowtype; v public.hr_vacation_requests%rowtype; old jsonb; receipt private.hr_command_receipts%rowtype;
 eid uuid; vid uuid; first_day date; last_day date; confirmed boolean; cancel_record boolean; h text; result jsonb; n integer; k uuid;
begin
 perms:=private.hr_permissions(s);
 if not coalesce((perms->>'manage_hr_records')::boolean,false) and not coalesce((perms->>'manage_schedules')::boolean,false) then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or length(p_payload::text)>4096 or exists(select 1 from jsonb_object_keys(p_payload) x where x not in('id','employee_id','start_date','end_date','control_confirmed','cancel')) then raise exception 'HR_INVALID_COMMAND'; end if;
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
  if v.status not in('draft','requested','under_review','in_review') then raise exception 'Este registro possui uma decisão de RH. Use o histórico para consultá-lo.'; end if;
  old:=to_jsonb(v);
 elsif p_expected_revision is not null then raise exception 'HR_STALE_REVISION' using errcode='40001';
 end if;
 cancel_record:=coalesce((p_payload->>'cancel')::boolean,false);
 first_day:=coalesce(nullif(p_payload->>'start_date','')::date,v.start_date); last_day:=coalesce(nullif(p_payload->>'end_date','')::date,v.end_date);
 confirmed:=coalesce((p_payload->>'control_confirmed')::boolean,v.control_confirmed,false);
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
  insert into public.hr_vacation_requests(sector_id,employee_id,employment_id,start_date,end_date,status,source,projected,control_confirmed,created_by)
   values(s,eid,em.id,first_day,last_day,'draft','people_control',true,confirmed,actor) returning * into v;
 else
  update public.hr_vacation_requests set start_date=first_day,end_date=last_day,control_confirmed=confirmed and not cancel_record,
   status=case when cancel_record then 'cancelled' else status end,revision=revision+1,updated_at=now() where id=vid returning * into v;
 end if;
 for k in select distinct sector_id from (select sector_id from public.hr_employee_sectors where employee_id=eid union select s) x order by 1 loop
  insert into public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) values(k,1,now(),actor)
   on conflict(sector_id) do update set revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor returning revision into n;
  insert into private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) values(k,n,'vacation',v.id,v.revision);
 end loop;
 insert into private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data)
  values(s,'vacation',v.id,v.revision,actor,case when cancel_record then 'cancel_control' else 'save_control' end,old,to_jsonb(v));
 result:=jsonb_build_object('entity','vacation','record',jsonb_build_object('id',v.id,'employee_id',v.employee_id,'start_date',v.start_date,'end_date',v.end_date,'control_confirmed',v.control_confirmed,'status',v.status,'revision',v.revision),'request_id',p_request_id,'revision',n);
 insert into private.hr_command_receipts values(actor,p_request_id,s,h,result,now()); return result;
end $function$;
revoke all on function private.people_control_vacation(uuid,jsonb,integer) from public,anon,service_role;
grant execute on function private.people_control_vacation(uuid,jsonb,integer) to authenticated;
create function public.save_people_control_vacation_v1(p_request_id uuid,p_payload jsonb,p_expected_revision integer default null) returns jsonb
language sql security invoker set search_path=pg_catalog as 'select private.people_control_vacation(p_request_id,p_payload,p_expected_revision)';
revoke all on function public.save_people_control_vacation_v1(uuid,jsonb,integer) from public,anon,service_role;
grant execute on function public.save_people_control_vacation_v1(uuid,jsonb,integer) to authenticated;

-- Preserve the existing authorization/redaction path, exposing internal confirmed
-- vacation intervals to the same authorized operational readers.
do $patch$
declare body text; updated text;
begin
 select pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure) into body;
 updated:=replace(body,'''status'',r.status,''revision'',r.revision,''timezone''','''status'',r.status,''revision'',r.revision,''control_confirmed'',r.control_confirmed,''timezone''');
 updated:=replace(updated,'r.status IN(''approved'',''in_progress'',''completed'') AND r.start_date','(r.status IN(''approved'',''in_progress'',''completed'') OR r.control_confirmed AND r.status NOT IN(''cancelled'',''rejected'')) AND r.start_date');
 updated:=replace(updated,'AND (hr OR EXISTS(SELECT 1 FROM public.hr_schedules',
  'AND (hr OR EXISTS(SELECT 1 FROM public.operators current_operator JOIN public.sector_operators current_sector ON current_sector.operator_id=current_operator.id AND current_sector.sector_id=s WHERE current_operator.id=e.operator_id AND private.hr_cell_visible(s,current_operator.primary_cell_id)) OR EXISTS(SELECT 1 FROM public.hr_schedules');
 updated:=replace(updated,'''id'',e.id,''name'',e.name,''active'',e.active,''revision'',e.revision)',
  '''id'',e.id,''name'',e.name,''active'',e.active,''revision'',e.revision,''operator_id'',e.operator_id,''source_details'',coalesce((SELECT jsonb_build_object(''cell_name'',cc.name,''shift'',oo.shift) FROM public.operators oo JOIN public.sector_operators so ON so.operator_id=oo.id AND so.sector_id=s JOIN public.cells cc ON cc.id=oo.primary_cell_id WHERE oo.id=e.operator_id AND private.hr_cell_visible(s,cc.id)),''{}''::jsonb))');
 if updated=body or position('''control_confirmed'',r.control_confirmed' in updated)=0
  or position('current_operator.id=e.operator_id' in updated)=0
  or position('''operator_id'',e.operator_id,''source_details''' in updated)=0
  then raise exception 'HR_WORKSPACE_PATCH_MISMATCH'; end if;
 execute updated;
end $patch$;

create function private.people_control_workspace(p_from date,p_to date) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $function$
 with snapshot as materialized(select private.hr_workspace_snapshot(p_from,p_to) b)
 select b||jsonb_build_object('control_mode',true,'vacation_periods','[]'::jsonb,'calendars','[]'::jsonb,'skills','[]'::jsonb,'employee_skills','[]'::jsonb,'scenarios','[]'::jsonb,'import_batches','[]'::jsonb,
  'vacations',(select coalesce(jsonb_agg(x-'legal_validation'-'decision_versions'-'notice_date'-'payment_date'-'abono_request_date'-'financial_status'-'compliance_status'),'[]') from jsonb_array_elements(b->'vacations') x)) from snapshot;
$function$;
revoke all on function private.people_control_workspace(date,date) from public,anon,service_role;
grant execute on function private.people_control_workspace(date,date) to authenticated;
create function public.get_people_control_workspace_v1(p_from date,p_to date) returns jsonb
language sql stable security invoker set search_path=pg_catalog as 'select private.people_control_workspace(p_from,p_to)';
revoke all on function public.get_people_control_workspace_v1(date,date) from public,anon,service_role;
grant execute on function public.get_people_control_workspace_v1(date,date) to authenticated;
