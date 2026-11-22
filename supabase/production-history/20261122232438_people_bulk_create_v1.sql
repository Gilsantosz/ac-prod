-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261122232438 / nome people_bulk_create_v1. Registro histórico: NÃO reaplicar.

-- Atomic group creation. Existing commands remain the authority for permissions,
-- sector, supervision, conflicts, revisions and the per-person audit trail.
create function private.people_bulk_create(p_request_id uuid, p_entity text, p_records jsonb, p_approve boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $function$
declare
  actor uuid := auth.uid(); s uuid := private.ws_requested_sector();
  receipt private.hr_command_receipts%rowtype; h text; item jsonb; idx bigint;
  saved jsonb; results jsonb := '[]'::jsonb; response jsonb; replay boolean; person uuid; people uuid[]; workspace_id uuid;
begin
  perform private.hr_permissions(s);
  if actor is null then raise exception 'HR_COMMAND_DENIED' using errcode='42501'; end if;
  if p_request_id is null or p_entity is null or p_entity not in ('allocation','schedule','vacation')
     or p_records is null or jsonb_typeof(p_records) <> 'array' or p_approve is null then
    raise exception 'HR_INVALID_BULK';
  end if;
  if jsonb_array_length(p_records) not between 1 and 100 or octet_length(p_records::text)>131072
     or (p_approve and p_entity <> 'vacation') then raise exception 'HR_INVALID_BULK'; end if;
  if exists(select 1 from jsonb_array_elements(p_records) r where jsonb_typeof(r)<>'object' or r ? 'id'
     or nullif(r->>case when p_entity='vacation' then 'employee_id' else 'employment_id' end,'') is null)
     or (select count(distinct r->>case when p_entity='vacation' then 'employee_id' else 'employment_id' end) from jsonb_array_elements(p_records) r) <> jsonb_array_length(p_records)
     then raise exception 'HR_INVALID_BULK'; end if;
  if p_entity='vacation' and exists(select 1 from jsonb_array_elements(p_records) r, lateral jsonb_object_keys(r) k
    where k not in('employee_id','start_date','end_date','abono_days','control_confirmed')) then raise exception 'HR_INVALID_BULK'; end if;
  if p_entity<>'vacation' and (select count(distinct e.employee_id) from jsonb_array_elements(p_records) r
    join public.hr_employments e on e.id=(r->>'employment_id')::uuid) <> jsonb_array_length(p_records) then raise exception 'HR_INVALID_BULK'; end if;
  perform pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
  h := md5(jsonb_build_array(s,'people_bulk_create',p_entity,p_records,p_approve)::text);
  select * into receipt from private.hr_command_receipts where actor_id=actor and request_id=p_request_id;
  replay := found;
  if replay and (receipt.sector_id<>s or receipt.payload_hash<>h) then raise exception 'HR_IDEMPOTENCY_CONFLICT'; end if;
  select array_agg(distinct id order by id) into people from (
    select case when p_entity='vacation' then (r->>'employee_id')::uuid else e.employee_id end id
    from jsonb_array_elements(p_records) r left join public.hr_employments e on e.id=nullif(r->>'employment_id','')::uuid
  ) selected;
  -- Acquire the complete person set before any child acquires a workspace lock,
  -- preserving the single-record person -> workspace order under concurrency.
  foreach person in array people loop
    if not private.hr_supervised_employee_in_sector(person,s) then raise exception 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' using errcode='42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended('hr/person/'||person,0));
  end loop;
  for workspace_id in select sector_id from public.hr_employee_sectors where employee_id=any(people)
    union select s order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('hr/workspace/'||workspace_id,0));
  end loop;
  -- Replays still enter the underlying commands so current authorization is checked.
  for item,idx in select value,ordinality from jsonb_array_elements(p_records) with ordinality
    order by value->>case when p_entity='vacation' then 'employee_id' else 'employment_id' end
  loop
    if p_entity='vacation' then
      saved := public.save_people_control_vacation_v1(md5(p_request_id::text||'/bulk/save/'||idx)::uuid,
        item||jsonb_build_object('control_confirmed',p_approve),null);
      if p_approve then
        saved := public.save_people_control_vacation_v1(md5(p_request_id::text||'/bulk/approve/'||idx)::uuid,
          jsonb_build_object('id',saved->'record'->>'id','employee_id',item->>'employee_id','approve',true),
          (saved->'record'->>'revision')::integer);
      end if;
    else
      saved := public.hr_command_v1(md5(p_request_id::text||'/bulk/save/'||idx)::uuid,p_entity,'save',item,null);
    end if;
    if nullif(saved->'record'->>'id','') is null then raise exception 'HR_INVALID_BULK'; end if;
    results := results||jsonb_build_array(saved->'record');
  end loop;
  response := jsonb_build_object('request_id',p_request_id,'sector_id',s,'entity',p_entity,'records',results);
  if not replay then insert into private.hr_command_receipts values(actor,p_request_id,s,h,response,now()); end if;
  return response;
end $function$;
revoke all on function private.people_bulk_create(uuid,text,jsonb,boolean) from public,anon,service_role;
grant execute on function private.people_bulk_create(uuid,text,jsonb,boolean) to authenticated;
create function public.save_people_bulk_v1(p_request_id uuid,p_entity text,p_records jsonb,p_approve boolean default false)
returns jsonb language sql security invoker set search_path=pg_catalog
as 'select private.people_bulk_create(p_request_id,p_entity,p_records,p_approve)';
revoke all on function public.save_people_bulk_v1(uuid,text,jsonb,boolean) from public,anon,service_role;
grant execute on function public.save_people_bulk_v1(uuid,text,jsonb,boolean) to authenticated;
