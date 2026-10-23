-- All simulated personnel, permissions and vacation changes are rolled back.
begin;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where active and role='admin' and permissions->>'manage_hr_records'='true' limit 1),'role','authenticated')::text,true);
select set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='LSM'))::text,true);
do $checks$
declare s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); employee uuid:=gen_random_uuid(); request uuid:=gen_random_uuid(); payload jsonb; result jsonb; again jsonb;
 vacation uuid; employment uuid; selected_cell uuid; saved_permissions jsonb; first_revision integer; full_body jsonb; light_body jsonb; denied boolean; ledger_count integer; entry_count integer;
begin
 select count(*) into ledger_count from public.hr_vacation_ledger; select count(*) into entry_count from public.production_entries;
 insert into public.hr_employees(id,sector_id,name,source,created_by) values(employee,s,'QA Controle de Férias','control_test',actor);
 insert into public.hr_employee_sectors(employee_id,sector_id) values(employee,s);
 payload:=jsonb_build_object('employee_id',employee,'start_date','2027-01-20','end_date','2027-01-25','control_confirmed',true);
 result:=public.save_people_control_vacation_v1(request,payload,null);
 vacation:=(result #>> '{record,id}')::uuid;
 if result #>> '{record,status}'<>'draft' or result #>> '{record,control_confirmed}'<>'true' then raise exception 'TEST_INTERNAL_CONTROL_ONLY'; end if;
 select employment_id,revision into employment,first_revision from public.hr_vacation_requests where id=vacation;
 if not exists(select 1 from public.hr_employments where id=employment and admission_date is null and validation_status='pending') then raise exception 'TEST_UNKNOWNS_PRESERVED'; end if;
 again:=public.save_people_control_vacation_v1(request,payload,null);
 if again<>result or(select count(*) from public.hr_vacation_requests where employee_id=employee)<>1 then raise exception 'TEST_RETRY_NO_DUPLICATES'; end if;
 result:=public.save_people_control_vacation_v1(gen_random_uuid(),payload||jsonb_build_object('id',vacation,'end_date','2027-01-26'),first_revision);
 if result #>> '{record,end_date}'<>'2027-01-26' then raise exception 'TEST_EDIT_DATE'; end if;
 denied:=false;
 begin perform public.save_people_control_vacation_v1(gen_random_uuid(),payload||jsonb_build_object('id',vacation,'end_date','2027-01-27'),first_revision); exception when serialization_failure then denied:=true; end;
 if not denied then raise exception 'TEST_STALE_REVISION'; end if;
 denied:=false;
 begin perform public.save_people_control_vacation_v1(gen_random_uuid(),payload,null); exception when raise_exception then denied:=true; end;
 if not denied or(select count(*) from public.hr_vacation_requests where employee_id=employee)<>1 then raise exception 'TEST_OVERLAP_NO_DUPLICATES'; end if;
 denied:=false;
 begin perform public.save_people_control_vacation_v1(gen_random_uuid(),payload||jsonb_build_object('status','approved'),null); exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'TEST_CANNOT_APPROVE_OFFICIALLY'; end if;
 full_body:=public.get_hr_workspace_v1('2026-01-01','2026-12-31');
 light_body:=public.get_people_control_workspace_v1('2026-01-01','2026-12-31');
 if light_body->'employees'<>full_body->'employees' or light_body->'allocations'<>full_body->'allocations' or jsonb_array_length(light_body->'vacations')<>jsonb_array_length(full_body->'vacations') then raise exception 'TEST_CONTROL_DATA_PRESERVED'; end if;
 if pg_column_size(light_body)>=pg_column_size(full_body)*0.65 then raise exception 'TEST_LIGHT_PAYLOAD'; end if;
 if light_body->'vacation_periods'<>'[]'::jsonb or light_body->>'control_mode'<>'true' then raise exception 'TEST_DETAILS_ON_DEMAND'; end if;
 select permissions into saved_permissions from public.profiles where id=actor;
 update public.profiles set permissions=jsonb_set(jsonb_set(saved_permissions,'{manage_hr_records}','false'),'{manage_people_schedules}','true') where id=actor;
 select c.id into selected_cell from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.active limit 1;
 insert into public.hr_allocations(sector_id,employee_id,employment_id,cell_id,cell_name,shift,valid_from,created_by)
  select s,employee,employment,id,name,'1º Turno','2027-01-01',actor from public.cells where id=selected_cell;
 light_body:=public.get_people_control_workspace_v1('2027-01-01','2027-01-31');
 if not exists(select 1 from jsonb_array_elements(light_body->'vacations') v where v->>'id'=vacation::text and v->>'control_confirmed'='true') then raise exception 'TEST_SUPERVISOR_CALENDAR_VISIBILITY'; end if;
 result:=public.save_people_control_vacation_v1(gen_random_uuid(),payload||jsonb_build_object('id',vacation,'end_date','2027-01-27'),(result #>> '{record,revision}')::integer);
 if result #>> '{record,end_date}'<>'2027-01-27' then raise exception 'TEST_SUPERVISOR_CONTROL_PERMISSION'; end if;
 if(select count(*) from public.hr_vacation_ledger)<>ledger_count or(select count(*) from public.production_entries)<>entry_count then raise exception 'TEST_NO_RIGHTS_OR_PRODUCTION_MUTATION'; end if;
 update public.profiles set permissions=jsonb_set(jsonb_set(saved_permissions,'{manage_hr_records}','false'),'{manage_people_schedules}','false') where id=actor;
 denied:=false;
 begin perform public.save_people_control_vacation_v1(gen_random_uuid(),payload,null); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'TEST_VIEWER_CANNOT_WRITE'; end if;
 update public.profiles set permissions=saved_permissions where id=actor;
 perform set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='CS'))::text,true);
 denied:=false;
 begin perform public.save_people_control_vacation_v1(gen_random_uuid(),payload,null); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'TEST_FOREIGN_SECTOR_DENIED'; end if;
 if has_function_privilege('anon','public.save_people_control_vacation_v1(uuid,jsonb,integer)','execute') or has_function_privilege('anon','public.get_people_control_workspace_v1(date,date)','execute') then raise exception 'TEST_ANONYMOUS_DENIED'; end if;
 perform set_config('people_control_test.employee',employee::text,true);
 perform set_config('people_control_test.vacation',vacation::text,true);
 perform set_config('people_control_test.revision',(result #>> '{record,revision}'),true);
 perform set_config('people_control_test.checks','19',true);
end $checks$;
select set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='LSM'))::text,true);
set local role authenticated;
do $authenticated$
declare response jsonb;
begin
 response:=public.get_people_control_workspace_v1('2027-01-01','2027-01-31');
 if response->>'control_mode'<>'true' then raise exception 'TEST_AUTHENTICATED_READ'; end if;
 response:=public.save_people_control_vacation_v1(gen_random_uuid(),jsonb_build_object(
  'id',current_setting('people_control_test.vacation'),'employee_id',current_setting('people_control_test.employee'),
  'start_date','2027-01-20','end_date','2027-01-27','control_confirmed',true,'cancel',true),current_setting('people_control_test.revision')::integer);
 if response #>> '{record,status}'<>'cancelled' or response #>> '{record,control_confirmed}'<>'false' then raise exception 'TEST_AUTHENTICATED_CANCEL'; end if;
end $authenticated$;
reset role;
select jsonb_build_object('checks',current_setting('people_control_test.checks'),'fixtures','rolled back') result;
rollback;
