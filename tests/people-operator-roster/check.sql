-- Run before or after the one-time registration migration. Every simulated change rolls back.
begin;
do $checks$
declare s uuid:=(select id from public.sectors where name='LSM' and active);
 first_run jsonb; second_run jsonb; roster jsonb; before_count integer; total_people integer; missing_links integer; employee_count integer;
begin
 select count(*) into before_count from public.operators;
 select count(*),count(*) filter(where operator_id is null) into employee_count,missing_links from public.hr_employees where active and sector_id=s;
 first_run:=private.register_people_as_operators_v1(s);
 if (first_run->>'created')::integer<>missing_links or(first_run->>'linked')::integer<>missing_links or(first_run->>'existing')::integer<>employee_count-missing_links then raise exception 'TEST_BACKFILL_COUNTS'; end if;
 if (select count(*) from public.operators)<>before_count+missing_links then raise exception 'TEST_OPERATOR_COUNT'; end if;
 if exists(select 1 from public.hr_employees where active and sector_id=s and operator_id is null) then raise exception 'TEST_LINKS_COMPLETE'; end if;
 if exists(select 1 from public.hr_employees e where e.active and e.sector_id=s and not exists(select 1 from public.sector_operators so where so.operator_id=e.operator_id and so.sector_id=s)) then raise exception 'TEST_MEMBERSHIPS_COMPLETE'; end if;
 if exists(select 1 from private.people_operator_registration_audit a join public.operators o on o.id=a.operator_id where a.created_operator and(o.login_enabled is distinct from false or o.credential_hash is not null or o.registration is not null)) then raise exception 'TEST_NO_ACCESS_PIN_CREATED'; end if;
 if exists(select 1 from private.people_operator_registration_audit a join public.operators o on o.id=a.operator_id where a.created_operator and o.primary_cell_id is not null and not exists(select 1 from public.operator_cell_assignments ca where ca.operator_id=o.id and ca.cell_id=o.primary_cell_id and ca.active and ca.is_primary)) then raise exception 'TEST_CELL_ASSIGNMENTS'; end if;
 roster:=private.manual_daily_report_roster(s,(now() at time zone 'America/Sao_Paulo')::date);
 select count(distinct coalesce(value->>'employee_id',value->>'operator_id')) into total_people from jsonb_array_elements(roster);
 if jsonb_array_length(roster)<>50 or total_people<>50 then raise exception 'TEST_NO_DUPLICATE_PEOPLE'; end if;
 if (select count(*) from jsonb_array_elements(roster) where value->>'employee_id' is not null and value->>'operator_id' is not null)<>43 then raise exception 'TEST_CANONICAL_EMPLOYEE_OPERATOR_IDS'; end if;
 if exists(select 1 from jsonb_array_elements(roster) p(value) left join public.hr_employees e on e.id=(p.value->>'employee_id')::uuid where (p.value->>'employee_id' is null and p.value->>'registration' is not null) or (p.value->>'employee_id' is not null and p.value->>'registration' is distinct from e.corporate_id)) then raise exception 'TEST_PERSONNEL_NUMBER_NOT_PIN'; end if;
 if exists(select 1 from jsonb_array_elements(roster) where value->>'cell_name' is null or value->>'shift' is null) then raise exception 'TEST_FILTER_ATTRIBUTES'; end if;
 if (select count(*) from jsonb_array_elements(roster) where value->>'cell_name'='ADM')<>10 or(select count(*) from jsonb_array_elements(roster) where value->>'cell_name'='Almoxarifado')<>9 then raise exception 'TEST_ADMINISTRATIVE_AREAS'; end if;
 if exists(select 1 from public.cells where name in('ADM','Almoxarifado')) then raise exception 'TEST_NO_INVENTED_PRODUCTION_CELLS'; end if;
 if (select count(*) from jsonb_array_elements(roster) where value->>'cell_name'='Embalagem' and value->>'shift'='1º Turno' and value->>'employee_id' is not null)<>10 or (select count(*) from jsonb_array_elements(roster) where value->>'cell_name'='Embalagem' and value->>'shift'='2º Turno' and value->>'employee_id' is not null)<>11 then raise exception 'TEST_PACKAGING_SHIFTS'; end if;
 if private.manual_daily_report_roster((select id from public.sectors where name='CS'),current_date)<>'[]'::jsonb then raise exception 'TEST_CS_ISOLATION'; end if;
 second_run:=private.register_people_as_operators_v1(s);
 if second_run->>'created'<>'0' or second_run->>'linked'<>'0' then raise exception 'TEST_IDEMPOTENT_REGISTRATION'; end if;
 if has_function_privilege('authenticated','private.register_people_as_operators_v1(uuid)','execute') or has_function_privilege('anon','private.manual_daily_report_roster(uuid,date)','execute') then raise exception 'TEST_PRIVATE_HELPERS_NOT_CLIENT_CALLABLE'; end if;
 perform set_config('people_operator_roster_test.checks','16',true);
end $checks$;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where active and role='admin' limit 1),'role','authenticated')::text,true);
select set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='LSM'))::text,true);
set local role authenticated;
do $checks$
declare r jsonb;
begin
 r:=public.manual_daily_report_v1((now() at time zone 'America/Sao_Paulo')::date);
 if jsonb_array_length(r->'people')<>50 then raise exception 'TEST_PUBLIC_REPORT_ROSTER'; end if;
 if(select count(*) from sector_workspace.operators)<>50 then raise exception 'TEST_OPERATORS_PAGE_VISIBILITY'; end if;
 perform set_config('people_operator_roster_test.checks','18',true);
end $checks$;
reset role;
select jsonb_build_object('checks',current_setting('people_operator_roster_test.checks')::integer,'all_simulated_changes','rolled back') result;
rollback;
