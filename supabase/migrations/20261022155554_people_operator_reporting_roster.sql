-- Reconcile the People directory with Operators and expose one safe report roster.
create or replace function private.report_person_text_key(value text) returns text
language sql immutable parallel safe set search_path=pg_catalog as $$
 select regexp_replace(translate(lower(btrim(coalesce(value,''))),'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),'[^a-z0-9]','','g')
$$;
create or replace function private.report_person_cell_key(value text) returns text
language sql immutable parallel safe set search_path=pg_catalog as $$
 select case private.report_person_text_key(value)
 when 'seccionadora' then 'corte' when 'seccionadoras' then 'corte'
 when 'coladeira' then 'bordo' when 'coladeiras' then 'bordo' when 'borda' then 'bordo'
 when 'usinagem' then 'usinagemcnc' when 'cnc' then 'usinagemcnc' when 'furadeira' then 'furacao'
 else private.report_person_text_key(value) end
$$;
revoke all on function private.report_person_text_key(text),private.report_person_cell_key(text) from public,anon,authenticated,service_role;

create table private.people_operator_registration_audit (
 employee_id uuid primary key, operator_id uuid not null, sector_id uuid not null,
 created_operator boolean not null, previous_employee jsonb not null, created_at timestamptz not null default now(),
 source text not null default 'people-directory-operator-registration-v1'
);
alter table private.people_operator_registration_audit enable row level security;
revoke all on private.people_operator_registration_audit from public,anon,authenticated,service_role;

create function private.register_people_as_operators_v1(p_sector uuid) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $sync$
#variable_conflict use_variable
declare
 e public.hr_employees%rowtype; op public.operators%rowtype; a record; cell record; membership record;
 candidate uuid; match_count integer; created_count integer:=0; linked_count integer:=0; existing_count integer:=0;
 shift_label text; shift_number text; source_area text; login text; created boolean; current_revision integer;
 original_ids uuid[]; original_operators jsonb; original_assignments jsonb; old_employee jsonb;
begin
 if p_sector is null or not exists(select 1 from public.sectors where id=p_sector and active) then raise exception 'PEOPLE_OPERATOR_SECTOR_REQUIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('people-directory-operators-registration-v1',0));
 select array_agg(id order by id),jsonb_agg(to_jsonb(o) order by id) into original_ids,original_operators from public.operators o;
 select jsonb_agg(to_jsonb(x) order by x.id) into original_assignments from public.operator_cell_assignments x where x.operator_id=any(original_ids);
 for e in select * from public.hr_employees where active and (sector_id=p_sector or private.hr_employee_in_sector(id,p_sector)) order by id for update loop
  old_employee:=to_jsonb(e); candidate:=e.operator_id; created:=false;
  if candidate is null then
   select count(*),(array_agg(o.id order by o.id))[1] into match_count,candidate from public.operators o
   where private.report_person_text_key(o.name)=private.report_person_text_key(e.name)
    and exists(select 1 from public.sector_operators so where so.operator_id=o.id and so.sector_id=e.sector_id)
    and not exists(select 1 from public.hr_employees other where other.operator_id=o.id and other.id<>e.id);
   if match_count>1 then raise exception 'PEOPLE_OPERATOR_AMBIGUOUS_NAME: %',e.id; end if;
  end if;
  select * into a from public.hr_allocations x where x.employee_id=e.id and x.sector_id=e.sector_id
    and x.valid_from<=(now() at time zone 'America/Sao_Paulo')::date
    and (x.valid_until is null or x.valid_until>=(now() at time zone 'America/Sao_Paulo')::date)
   order by x.valid_from desc,x.id limit 1;
  source_area:=coalesce(nullif(a.cell_name,''),nullif(e.source_details->>'cell_name',''));
  select c.id,c.name into cell from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=e.sector_id
   where c.active and (c.id=a.cell_id or private.report_person_cell_key(c.name)=private.report_person_cell_key(source_area))
   order by (c.id=a.cell_id) desc nulls last,c.id limit 1;
  shift_number:=substring(coalesce(nullif(a.shift,''),e.source_details->>'shift','') from '[123]');
  shift_label:=case when shift_number is not null then shift_number||'º Turno' else null end;
  if candidate is null then
   login:='pessoa.'||coalesce(nullif(regexp_replace(e.corporate_id,'[^0-9a-zA-Z]','','g'),''),replace(e.id::text,'-',''));
   if exists(select 1 from public.operators o where lower(o.login_name)=lower(login)) then login:=login||'.'||left(replace(e.id::text,'-',''),12); end if;
   -- Corporate registration is a personnel identifier, never an access PIN.
   insert into public.operators(name,role,active,login_name,login_enabled,registration,primary_cell,primary_cell_id,cells,shift,shift_start_time,shift_end_time,timezone)
   values(e.name,'operator',e.active,login,false,null,coalesce(cell.name,source_area),cell.id,
    case when cell.id is null then '{}'::text[] else array[cell.name] end,shift_label,
    case shift_number when '2' then '14:00'::time when '3' then '22:00'::time else '06:00'::time end,
    case shift_number when '2' then '22:00'::time when '3' then '06:00'::time else '14:00'::time end,'America/Sao_Paulo')
   returning * into op;
   candidate:=op.id; created:=true; created_count:=created_count+1;
  else
   perform 1 from public.operators where id=candidate;
   if not found then raise exception 'PEOPLE_OPERATOR_LINK_MISSING: %',e.id; end if;
   existing_count:=existing_count+1;
  end if;
  for membership in select sector_id from public.hr_employee_sectors where employee_id=e.id
    union select e.sector_id loop
   insert into public.sector_operators(sector_id,operator_id) values(membership.sector_id,candidate) on conflict do nothing;
  end loop;
  if created and cell.id is not null then
   insert into public.operator_cell_assignments(operator_id,cell_id,is_primary,active)
    values(candidate,cell.id,true,true);
  end if;
  if e.operator_id is distinct from candidate then
   update public.hr_employees set operator_id=candidate,revision=revision+1,updated_at=now() where id=e.id returning revision into current_revision;
   linked_count:=linked_count+1;
   insert into public.hr_workspace_settings(sector_id,revision) values(e.sector_id,1)
    on conflict(sector_id) do update set revision=public.hr_workspace_settings.revision+1,updated_at=now()
    returning revision into match_count;
   insert into private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) values(e.sector_id,match_count,'employee',e.id,current_revision);
  end if;
  insert into private.people_operator_registration_audit(employee_id,operator_id,sector_id,created_operator,previous_employee)
   values(e.id,candidate,e.sector_id,created,old_employee) on conflict(employee_id) do nothing;
 end loop;
 if original_operators is distinct from (select jsonb_agg(to_jsonb(o) order by id) from public.operators o where id=any(original_ids))
   or original_assignments is distinct from (select jsonb_agg(to_jsonb(x) order by x.id) from public.operator_cell_assignments x where x.operator_id=any(original_ids))
 then raise exception 'PEOPLE_OPERATOR_EXISTING_RECORD_CHANGED'; end if;
 return jsonb_build_object('created',created_count,'linked',linked_count,'existing',existing_count);
end $sync$;
revoke all on function private.register_people_as_operators_v1(uuid) from public,anon,authenticated,service_role;

create function private.manual_daily_report_roster(p_sector uuid,p_date date) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $roster$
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
$roster$;
revoke all on function private.manual_daily_report_roster(uuid,date) from public,anon,authenticated,service_role;

-- The existing public RPC retains its authentication, write, and sector guards.
do $patch$
declare definition text; start_at integer; end_at integer; marker text:=' select coalesce(jsonb_agg(person order by person->>''name'')';
begin
 definition:=pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure);
 start_at:=strpos(definition,marker);
 if start_at=0 then raise exception 'MANUAL_REPORT_ROSTER_PATCH_SOURCE_CHANGED'; end if;
 end_at:=strpos(substring(definition from start_at),') people;');
 if end_at=0 then raise exception 'MANUAL_REPORT_ROSTER_PATCH_END_MISSING'; end if;
 definition:=substring(definition from 1 for start_at-1)||' select private.manual_daily_report_roster(s,p_date) into persons;'||
  substring(definition from start_at+end_at+length(') people;')-1);
 if strpos(definition,'return receipt.result;')=0 then raise exception 'MANUAL_REPORT_RECEIPT_PATCH_SOURCE_CHANGED'; end if;
 definition:=replace(definition,'return receipt.result;','return jsonb_set(receipt.result, ''{people}'', private.manual_daily_report_roster(s,p_date));');
 execute definition;
end $patch$;
notify pgrst,'reload schema';

