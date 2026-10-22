-- Run as the trusted migration/test owner. All fixture changes roll back.
begin;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where active and role='admin' and permissions->>'manage_hr_records'='true' limit 1),'role','authenticated')::text,true);
select set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='LSM'))::text,true);
do $checks$
declare s uuid:=private.ws_requested_sector(); employer uuid; cell_id uuid; request_id uuid:=gen_random_uuid(); p jsonb; r jsonb; retried jsonb;
 op_id uuid; person_id uuid; person public.hr_employees%rowtype; original_pin text; original_hash text; original_revision integer; workspace_revision integer;
 before_ops integer; before_people integer; snapshot jsonb; saved_permissions jsonb; actor uuid:=auth.uid(); denied boolean;
begin
 select id into employer from public.hr_employers where sector_id=s limit 1;
 select c.id into cell_id from public.cells c join public.sector_cells sc on sc.cell_id=c.id where sc.sector_id=s and c.active and c.name='Embalagem' limit 1;
 select count(*) into before_ops from public.operators; select count(*) into before_people from public.hr_employees;
 p:=jsonb_build_object('name','QA Cadastro Integrado','login_name','qa.integracao.'||replace(request_id::text,'-',''),'registration','73918264','corporate_id','00098000001','employer_id',employer,
   'shift','2º Turno','shift_start_time','14:30:00','shift_end_time','22:30:00','primary_cell_id',cell_id,'cell_ids',jsonb_build_array(cell_id),'machine_ids','[]'::jsonb,'active',true,
   'job_title','Operador QA','contact_phone','11999990000','contact_email','qa@example.test');
 r:=public.admin_upsert_operator_employee_v1(null,p,null,null,request_id);
 if r->>'success'<>'true' then raise exception 'TEST_CREATE_FAILED: %',r; end if;
 op_id:=(r #>> '{operator,id}')::uuid; person_id:=(r #>> '{operator,employee_id}')::uuid;
 if (select count(*) from public.operators)<>before_ops+1 or(select count(*) from public.hr_employees)<>before_people+1 then raise exception 'TEST_SINGLE_CREATION'; end if;
 select * into person from public.hr_employees where id=person_id;
 if person.operator_id is distinct from op_id or person.corporate_id<>'00098000001' or person.source_details->>'cell_name'<>'Embalagem' or person.source_details->>'shift'<>'2º Turno' then raise exception 'TEST_LINK_NUMBER_CELL_SHIFT'; end if;
 if not private.hr_employee_in_sector(person.id,s) then raise exception 'TEST_PEOPLE_MEMBERSHIP'; end if;
 snapshot:=private.hr_workspace_snapshot(current_date,current_date);
 if not exists(select 1 from jsonb_array_elements(snapshot->'employees') e where e->>'id'=person_id::text and e->>'corporate_id'='00098000001') then raise exception 'TEST_PEOPLE_CAPACITY_SNAPSHOT'; end if;
 if not exists(select 1 from jsonb_array_elements(private.manual_daily_report_roster(s,current_date)) e where e->>'employee_id'=person_id::text and e->>'registration'='00098000001' and e->>'shift'='2º Turno') then raise exception 'TEST_MANUAL_REPORT_FILTERS'; end if;
 if (r->'operator') ?| array['registration','registration_normalized','credential_hash'] then raise exception 'TEST_NO_CREDENTIAL_IN_RESPONSE'; end if;
 retried:=public.admin_upsert_operator_employee_v1(null,p,null,null,request_id);
 if retried<>r or(select count(*) from public.hr_employees)<>before_people+1 then raise exception 'TEST_IDEMPOTENT_RETRY'; end if;
 select registration,credential_hash into original_pin,original_hash from public.operators where id=op_id;
 p:=p||jsonb_build_object('name','QA Nome Atualizado','corporate_id','00098000002','registration','','job_title','Operador II','shift','1º Turno','shift_start_time','06:30:00','shift_end_time','14:30:00');
 original_revision:=person.revision;
 r:=public.admin_upsert_operator_employee_v1(op_id,p,person_id,person.revision,gen_random_uuid());
 select * into person from public.hr_employees where id=person_id;
 if person.name<>'QA Nome Atualizado' or person.corporate_id<>'00098000002' or person.source_details->>'job_title'<>'Operador II' or person.source_details->>'shift'<>'1º Turno' or person.revision<>original_revision+1 then raise exception 'TEST_EDIT_PERSONNEL'; end if;
 if not exists(select 1 from public.operators where id=op_id and name=person.name and registration is not distinct from original_pin and credential_hash is not distinct from original_hash and shift_start_time='06:30') then raise exception 'TEST_PIN_PRESERVED'; end if;
 denied:=false;
 begin perform public.admin_upsert_operator_employee_v1(op_id,p||jsonb_build_object('name','QA Stale'),person_id,original_revision,gen_random_uuid()); exception when serialization_failure then denied:=true; end;
 if not denied or (select name from public.operators where id=op_id)<>'QA Nome Atualizado' then raise exception 'TEST_STALE_REVISION_ROLLBACK'; end if;
 denied:=false;
 begin perform public.admin_upsert_operator_employee_v1(null,p||jsonb_build_object('login_name','qa.duplicate'),null,null,gen_random_uuid()); exception when raise_exception then denied:=true; end;
 if not denied or(select count(*) from public.operators)<>before_ops+1 then raise exception 'TEST_DUPLICATE_NUMBER_ATOMIC'; end if;
 -- Directory-only employees can be edited without a fabricated production cell.
 p:=p||jsonb_build_object('name','QA Administrativo','login_name','qa.adm.'||replace(request_id::text,'-',''),'corporate_id','00098000003','registration','','primary_cell_id',null,'cell_ids','[]'::jsonb,'area_name','ADM');
 r:=public.admin_upsert_operator_employee_v1(null,p,null,null,gen_random_uuid());
 op_id:=(r #>> '{operator,id}')::uuid; person_id:=(r #>> '{operator,employee_id}')::uuid;
 if not exists(select 1 from public.operators where id=op_id and primary_cell_id is null and primary_cell='ADM' and not login_enabled and registration is null and credential_hash is null) then raise exception 'TEST_ADMIN_NO_PRODUCTIVE_ACCESS'; end if;
 select * into person from public.hr_employees where id=person_id;
 r:=public.admin_upsert_operator_employee_v1(op_id,p||jsonb_build_object('corporate_id','00098000004','name','QA Administrativo Editado'),person_id,person.revision,gen_random_uuid());
 if not exists(select 1 from public.hr_employees where id=person_id and corporate_id='00098000004' and name='QA Administrativo Editado') then raise exception 'TEST_ADMIN_EDIT'; end if;
 if exists(select 1 from public.hr_schedules where employee_id=person_id) or exists(select 1 from public.hr_employments where employee_id=person_id) then raise exception 'TEST_NO_INVENTED_SCHEDULE_OR_EMPLOYMENT'; end if;
 if exists(select 1 from jsonb_array_elements(private.manual_daily_report_roster((select id from public.sectors where name='CS'),current_date)) e where e->>'employee_id'=person_id::text) then raise exception 'TEST_SECTOR_ISOLATION'; end if;
 if not exists(select 1 from private.hr_record_revisions where entity_id=person_id and operation='save_from_operator') or not exists(select 1 from private.hr_outbox where entity_id=person_id) then raise exception 'TEST_AUDIT_AND_REFRESH'; end if;
 select permissions into saved_permissions from public.profiles where id=actor;
 update public.profiles set permissions=jsonb_set(saved_permissions,'{manage_hr_records}','false') where id=actor;
 denied:=false;
 begin perform public.admin_upsert_operator_employee_v1(op_id,p,person_id,person.revision,gen_random_uuid()); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'TEST_HR_PERMISSION_REQUIRED'; end if;
 update public.profiles set permissions=saved_permissions where id=actor;
 perform set_config('request.jwt.claims','{}',true);
 denied:=false;
 begin perform public.admin_upsert_operator_employee_v1(null,p,null,null,gen_random_uuid()); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'TEST_AUTH_REQUIRED'; end if;
 perform set_config('operator_personnel_test.checks','19',true);
end $checks$;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where active and role='admin' and permissions->>'manage_hr_records'='true' limit 1),'role','authenticated')::text,true);
set local role authenticated;
do $client$
declare directory jsonb; payload jsonb; r jsonb;
begin
 directory:=public.get_operator_employee_candidates_v1();
 if directory->>'available'<>'true' or jsonb_array_length(directory->'employers')<>1 then raise exception 'TEST_AUTHENTICATED_DIRECTORY'; end if;
 payload:=jsonb_build_object('name','QA Cliente Autenticado','login_name','qa.auth.'||replace(gen_random_uuid()::text,'-',''),'corporate_id','00098000005',
  'employer_id',directory #>> '{employers,0,id}','area_name','ADM','shift','1º Turno','cell_ids','[]'::jsonb,'machine_ids','[]'::jsonb);
 r:=public.admin_upsert_operator_employee_v1(null,payload,null,null,gen_random_uuid());
 if r->>'success'<>'true' or r #>> '{operator,corporate_id}'<>'00098000005' then raise exception 'TEST_AUTHENTICATED_ATOMIC_SAVE'; end if;
 perform set_config('operator_personnel_test.checks','21',true);
end $client$;
reset role;
select jsonb_build_object('checks',current_setting('operator_personnel_test.checks')::integer,'result','passed','fixture_changes','rolled back') result;
rollback;
