-- Keep the personnel number separate from the station access PIN. Both records
-- are saved atomically; existing HR permissions, sector scope and revisions apply.
create or replace function private.hr_link_operator(p_operator_id uuid,p_data jsonb,p_employee_id uuid,p_employee_revision integer,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $function$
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
revoke all on function private.hr_link_operator(uuid,jsonb,uuid,integer,uuid) from public,anon,service_role;

create or replace function private.hr_operator_candidates() returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $function$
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
-- Existing public invoker wrappers and their grants are retained.

