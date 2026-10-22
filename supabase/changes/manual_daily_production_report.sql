-- Integrated manual daily production report. Private storage, scoped RPC and stable entry IDs.
create table private.manual_daily_reports (
 id uuid primary key default gen_random_uuid(), sector_id uuid not null references public.sectors(id),
 productive_date date not null, revision integer not null default 1, body jsonb not null,
 updated_at timestamptz not null default now(), updated_by uuid not null,
 unique(sector_id,productive_date)
);
create table private.manual_daily_report_preferences (
 actor_id uuid not null, sector_id uuid not null, body jsonb not null, primary key(actor_id,sector_id)
);
create table private.manual_daily_report_absences (
 id uuid primary key, sector_id uuid not null references public.sectors(id), started_on date not null,
 ended_on date, body jsonb not null, revision integer not null default 1,
 check(ended_on is null or ended_on>=started_on)
);
create index manual_report_absences_scope on private.manual_daily_report_absences(sector_id,started_on,ended_on);
create table private.manual_daily_report_entries (
 report_id uuid not null references private.manual_daily_reports(id), row_key text not null, shift text not null,
 entry_id uuid not null unique references public.production_entries(id), primary key(report_id,row_key,shift)
);
create table private.manual_daily_report_revisions (
 report_id uuid not null references private.manual_daily_reports(id), revision integer not null, actor_id uuid not null,
 body jsonb not null, created_at timestamptz not null default now(), primary key(report_id,revision)
);
create table private.manual_daily_report_receipts (
 actor_id uuid not null, request_id uuid not null, sector_id uuid not null, payload_hash text not null,
 result jsonb not null, created_at timestamptz not null default now(), primary key(actor_id,request_id)
);
create table private.manual_daily_report_catalog (row_key text primary key, definition jsonb not null);
insert into private.manual_daily_report_catalog(row_key,definition) select value->>'key',value from jsonb_array_elements($catalog$[{"key":"c_homag1","label":"Homag 1","section":"Coladeira","unit":"meters","kind":"production"},{"key":"c_homag2","label":"Homag 2","section":"Coladeira","unit":"meters","kind":"production"},{"key":"c_stefani","label":"Stefani","section":"Coladeira","unit":"meters","kind":"production"},{"key":"c_nanxing","label":"Nanxing","section":"Coladeira","unit":"meters","kind":"production"},{"key":"c_biesse5","label":"Biesse 5","section":"Coladeira","unit":"meters","kind":"production"},{"key":"c_giben","label":"Giben","section":"Coladeira","unit":"meters","kind":"production"},{"key":"c_scm","label":"SCM","section":"Coladeira","unit":"meters","kind":"production"},{"key":"s1","label":"Biesse 1","section":"Seccionadora","unit":"sheets","kind":"production"},{"key":"s1_sob","label":"Biesse 1 — Sobra","section":"Seccionadora","unit":"sheets","kind":"detail"},{"key":"s2","label":"Biesse 2","section":"Seccionadora","unit":"sheets","kind":"production"},{"key":"s2_sob","label":"Biesse 2 — Sobra","section":"Seccionadora","unit":"sheets","kind":"detail"},{"key":"s3","label":"Biesse 3","section":"Seccionadora","unit":"sheets","kind":"production"},{"key":"s3_sob","label":"Biesse 3 — Sobra","section":"Seccionadora","unit":"sheets","kind":"detail"},{"key":"sn","label":"Nesting","section":"Seccionadora","unit":"sheets","kind":"production"},{"key":"sn_sob","label":"Nesting — Sobra","section":"Seccionadora","unit":"sheets","kind":"detail"},{"key":"sl","label":"Biesse 4 — Leroy","section":"Seccionadora","unit":"sheets","kind":"production"},{"key":"sl_sob","label":"Biesse 4 — Sobra","section":"Seccionadora","unit":"sheets","kind":"detail"},{"key":"ev_chapas","label":"Linha Evidência — Chapas","section":"Seccionadora","unit":"sheets","kind":"detail"},{"key":"ev_caixote","label":"Caixotes","section":"Linha Evidência","unit":"units","kind":"detail"},{"key":"ur","label":"Rover A","section":"Usinagem","unit":"pieces","kind":"production"},{"key":"ub","label":"BHX","section":"Usinagem","unit":"pieces","kind":"production"},{"key":"un","label":"Nanxing","section":"Usinagem","unit":"pieces","kind":"production"},{"key":"uz","label":"Z1","section":"Usinagem","unit":"pieces","kind":"production"},{"key":"usk1","label":"Skipper 1","section":"Usinagem","unit":"pieces","kind":"production"},{"key":"usk2","label":"Skipper 2","section":"Usinagem","unit":"pieces","kind":"production"},{"key":"atr_sec","label":"Sec. Matic","section":"ATR","unit":"pieces","kind":"detail"},{"key":"atr_col","label":"Coladeira SCM","section":"ATR","unit":"pieces","kind":"detail"},{"key":"atr_fur","label":"Furadeira BHX","section":"ATR","unit":"pieces","kind":"detail"},{"key":"atr_cap","label":"Quantidade de capas","section":"ATR","unit":"covers","kind":"detail"},{"key":"emb","label":"Peças embaladas","section":"Embalagem","unit":"pieces","kind":"production"},{"key":"emb_capas","label":"Capas fechadas","section":"Embalagem","unit":"covers","kind":"product"},{"key":"emb_leomob","label":"Leo Mob embalado","section":"Embalagem","unit":"units","kind":"detail"}]$catalog$::jsonb);

alter table private.manual_daily_reports enable row level security;
alter table private.manual_daily_report_preferences enable row level security;
alter table private.manual_daily_report_absences enable row level security;
alter table private.manual_daily_report_entries enable row level security;
alter table private.manual_daily_report_revisions enable row level security;
alter table private.manual_daily_report_receipts enable row level security;
alter table private.manual_daily_report_catalog enable row level security;
revoke all on private.manual_daily_reports,private.manual_daily_report_preferences,private.manual_daily_report_absences,
 private.manual_daily_report_entries,private.manual_daily_report_revisions,private.manual_daily_report_receipts,
 private.manual_daily_report_catalog from public,anon,authenticated;

create function private.manual_daily_report(p_date date,p_body jsonb,p_expected_revision integer,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
#variable_conflict use_variable
<<report_api>>
declare
 s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); profile record; can_write boolean; allowed boolean;
 rep private.manual_daily_reports%rowtype; receipt private.manual_daily_report_receipts%rowtype;
 row_body jsonb; canonical jsonb; absence jsonb; previous_absence private.manual_daily_report_absences%rowtype;
 row_key text; shift_name text; cell_name text; cell_id uuid; unit_name text; amount numeric; total_amount numeric;
 entry_id uuid; touched uuid[]:='{}'; seen text[]:='{}'; absence_key text; absence_id uuid; old_snapshot jsonb;
 start_day date; end_day date; normalized_rows jsonb:='[]'; normalized_absences jsonb:='[]'; result jsonb; h text;
 machine_id uuid; machines jsonb; employee_name text; employee_id uuid; operator_id uuid; preferences jsonb; persons jsonb; cells jsonb; leaves jsonb;
 begin
 select p.role,p.permissions,p.active into profile from public.profiles p where p.id=actor;
 allowed:=profile.role='admin' or case when profile.permissions ? 'view_daily_summary' then profile.permissions->'view_daily_summary'='true'::jsonb else profile.permissions->'view_dashboards'='true'::jsonb end;
 if actor is null or profile.active is distinct from true or s is null or not coalesce(allowed,false) or not private.sector_can_read(s) then raise exception 'MANUAL_REPORT_ACCESS_DENIED' using errcode='42501'; end if;
 can_write:=profile.role='admin' or profile.permissions->'register_production'='true'::jsonb or profile.permissions->'register_manual_production'='true'::jsonb;
 if p_date is null or p_date<'2000-01-01' or p_date>'2100-12-31' then raise exception 'MANUAL_REPORT_INVALID'; end if;
 if p_body is not null then
  if not coalesce(can_write,false) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
  if p_date>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'MANUAL_REPORT_FUTURE'; end if;
  if p_request_id is null or jsonb_typeof(p_body)<>'object' or length(p_body::text)>262144 or (p_body->>'date') is distinct from p_date::text or jsonb_typeof(p_body->'rows') is distinct from 'array' or jsonb_array_length(p_body->'rows')>100 or jsonb_typeof(p_body->'absences') is distinct from 'array' or jsonb_array_length(p_body->'absences')>200 or jsonb_typeof(p_body->'supervisors') is distinct from 'object' or coalesce(p_body->>'shift','') not in ('1º Turno','2º Turno','3º Turno') then raise exception 'MANUAL_REPORT_INVALID'; end if;
  h:=encode(sha256(convert_to(jsonb_build_array(s,p_date,p_expected_revision,p_body)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('manual-report-request/'||actor::text||'/'||p_request_id::text,0));
  if private.ws_requested_sector() is distinct from s or not exists(select 1 from public.profiles p where p.id=actor and p.active and (p.role='admin' or ((case when p.permissions ? 'view_daily_summary' then p.permissions->'view_daily_summary'='true'::jsonb else p.permissions->'view_dashboards'='true'::jsonb end) and (p.permissions->'register_production'='true'::jsonb or p.permissions->'register_manual_production'='true'::jsonb)))) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
  select * into receipt from private.manual_daily_report_receipts where actor_id=actor and request_id=p_request_id;
  if found then
   if receipt.sector_id<>s or receipt.payload_hash<>h then raise exception 'MANUAL_REPORT_INVALID'; end if;
   return receipt.result;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('manual-report-sector/'||s::text,0));
  if private.ws_requested_sector() is distinct from s or not exists(select 1 from public.profiles p where p.id=actor and p.active and (p.role='admin' or ((case when p.permissions ? 'view_daily_summary' then p.permissions->'view_daily_summary'='true'::jsonb else p.permissions->'view_dashboards'='true'::jsonb end) and (p.permissions->'register_production'='true'::jsonb or p.permissions->'register_manual_production'='true'::jsonb)))) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
 end if;
 select * into rep from private.manual_daily_reports r where r.sector_id=s and r.productive_date=p_date for update;
 if p_body is not null then
  if coalesce(rep.revision,0) is distinct from p_expected_revision then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
  -- Normalize all fields on the server. Built-in product and detail semantics cannot be changed by clients.
  for row_body in select value from jsonb_array_elements(p_body->'rows') loop
   row_key:=row_body->>'key';
   if row_key is null or row_key=any(seen) or length(row_key)>80 then raise exception 'MANUAL_REPORT_INVALID'; end if;
   seen:=array_append(seen,row_key);
   select c.definition into canonical from private.manual_daily_report_catalog c where c.row_key=report_api.row_key;
   if canonical is null then
    if row_key !~ '^custom-[0-9a-f-]{36}$' or nullif(btrim(row_body->>'label'),'') is null or length(row_body->>'label')>120 then raise exception 'MANUAL_REPORT_INVALID'; end if;
    canonical:=jsonb_build_object('key',row_key,'label',row_body->>'label','section',row_body->>'section','unit',row_body->>'unit','kind','production');
   end if;
   row_body:=row_body||canonical;
   unit_name:=row_body->>'unit';
   if coalesce(unit_name,'') not in ('sheets','meters','pieces','covers','units') or jsonb_typeof(row_body->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(row_body->'values') k where k not in ('1º Turno','2º Turno','3º Turno')) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   cell_id:=nullif(row_body->>'cell_id','')::uuid;
   if cell_id is not null then
    select c.name into cell_name from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.id=cell_id and c.active and public.profile_can_access_cell(c.name);
    if cell_name is null then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
    if row_body->>'kind' in ('production','product') and unit_name not in ('covers',public.production_metric_unit_for_cell(cell_name,null,null)) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   end if;
   machine_id:=nullif(row_body->>'machine_id','')::uuid;
   if machine_id is not null and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and m.cell_name=cell_name and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
   total_amount:=0;
   for shift_name in select jsonb_object_keys(row_body->'values') loop
    amount:=nullif(row_body->'values'->>shift_name,'')::numeric;
    if amount is not null and (amount<0 or amount>999999999 or amount='NaN'::numeric or unit_name<>'meters' and amount<>trunc(amount)) then raise exception 'MANUAL_REPORT_INVALID'; end if;
    total_amount:=total_amount+coalesce(amount,0);
   end loop;
   amount:=nullif(row_body->>'total','')::numeric;
   if amount is not null and (amount<0 or amount>999999999 or amount='NaN'::numeric or unit_name<>'meters' and amount<>trunc(amount) or exists(select 1 from jsonb_each_text(row_body->'values') where value is not null and value<>'') and abs(amount-total_amount)>.001) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   normalized_rows:=normalized_rows||jsonb_build_array(row_body);
  end loop;
  seen:='{}';
  for absence in select value from jsonb_array_elements(p_body->'absences') loop
   absence_id:=(absence->>'id')::uuid; employee_id:=nullif(absence->>'employee_id','')::uuid; operator_id:=nullif(absence->>'operator_id','')::uuid;
   if absence_id is null or coalesce(absence->>'type','') not in ('falta','parcial','afastamento') or coalesce(absence->>'shift','') not in ('1º Turno','2º Turno','3º Turno') or nullif(btrim(absence->>'name'),'') is null or nullif(btrim(absence->>'reason'),'') is null or length(absence->>'reason')>2000 or nullif(btrim(absence->>'cell_name'),'') is null then raise exception 'MANUAL_REPORT_INVALID'; end if;
   if employee_id is not null then
    select e.name into employee_name from public.hr_employees e where e.id=employee_id and e.active and (e.sector_id=s or private.hr_employee_in_sector(e.id,s));
    if employee_name is null then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
    absence:=absence||jsonb_build_object('name',employee_name);
   elsif operator_id is not null then
    select o.name into employee_name from public.operators o where o.id=operator_id and o.active and exists(select 1 from public.sector_operators so where so.operator_id=o.id and so.sector_id=s);
    if employee_name is null then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
    absence:=absence||jsonb_build_object('name',employee_name);
   end if;
   absence_key:=coalesce(employee_id::text,operator_id::text,lower(btrim(absence->>'name')))||'/'||(absence->>'shift');
   if absence_key=any(seen) or ('name/'||lower(btrim(absence->>'name'))||'/'||(absence->>'shift'))=any(seen) or absence_id::text=any(seen) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   seen:=seen||array[absence_key,absence_id::text,'name/'||lower(btrim(absence->>'name'))||'/'||(absence->>'shift')];
   start_day:=coalesce(nullif(absence->>'started_on','')::date,p_date); end_day:=nullif(absence->>'ended_on','')::date;
   if start_day>p_date or end_day<start_day or absence->>'type'='parcial' and not (coalesce(nullif(absence->>'hours','')::numeric,0)>0 and (absence->>'hours')::numeric<=24) then raise exception 'MANUAL_REPORT_INVALID'; end if;
   select * into previous_absence from private.manual_daily_report_absences where id=absence_id;
   if found and previous_absence.sector_id<>s then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
   select value into old_snapshot from jsonb_array_elements(coalesce(rep.body->'absences','[]')) where value->>'id'=absence_id::text;
   if previous_absence.id is not null and ((absence-'revision') is not distinct from (previous_absence.body-'revision') or old_snapshot is not null and (absence-'revision') is not distinct from (old_snapshot-'revision')) then
    normalized_absences:=normalized_absences||jsonb_build_array(absence||jsonb_build_object('revision',previous_absence.revision));
    continue;
   end if;
   if previous_absence.id is not null and coalesce((absence->>'revision')::integer,0)<>previous_absence.revision then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
   -- Historical daily entries cannot silently reopen an already closed leave.
   if previous_absence.ended_on is not null and end_day is null then end_day:=previous_absence.ended_on; end if;
   if absence->>'type'<>'afastamento' then end_day:=p_date+1; start_day:=p_date; end if;
   absence:=absence||jsonb_build_object('started_on',start_day,'ended_on',end_day,'revision',coalesce(previous_absence.revision,0)+1);
   insert into private.manual_daily_report_absences(id,sector_id,started_on,ended_on,body,revision) values(absence_id,s,start_day,end_day,absence,coalesce(previous_absence.revision,0)+1)
   on conflict(id) do update set started_on=excluded.started_on,ended_on=excluded.ended_on,body=excluded.body,revision=excluded.revision;
   normalized_absences:=normalized_absences||jsonb_build_array(absence);
  end loop;
  p_body:=p_body||jsonb_build_object('date',p_date,'rows',normalized_rows,'absences',normalized_absences);
  insert into private.manual_daily_reports(sector_id,productive_date,body,updated_by) values(s,p_date,p_body,actor)
  on conflict(sector_id,productive_date) do update set body=excluded.body,revision=private.manual_daily_reports.revision+1,updated_by=actor,updated_at=now() returning * into rep;
  -- Save corrections to the same canonical production entries; retries never append volumes.
  for row_body in select value from jsonb_array_elements(normalized_rows) where value->>'kind' in ('production','product') and nullif(value->>'cell_id','') is not null loop
   cell_id:=(row_body->>'cell_id')::uuid; select c.name into cell_name from public.cells c where c.id=cell_id;
   row_key:=row_body->>'key'; unit_name:=row_body->>'unit'; machine_id:=nullif(row_body->>'machine_id','')::uuid;
   for shift_name in select jsonb_object_keys(row_body->'values') loop
    amount:=coalesce(nullif(row_body->'values'->>shift_name,'')::numeric,0);
    if amount<=0 then continue; end if;
    select e.entry_id into entry_id from private.manual_daily_report_entries e where e.report_id=rep.id and e.row_key=report_api.row_key and e.shift=shift_name;
    if entry_id is null then entry_id:=gen_random_uuid(); end if;
    insert into public.production_entries(id,date,shift,cell,hour,produced,operator,notes,created_by,source,entry_mode,is_manual,approval_status,traceability_status,metric_unit,realized_quantity,edge_meters,sheet_count,pieces_quantity,covers_quantity,machine_id,machine_name,product_name,client_event_id)
    values(entry_id,p_date,shift_name,cell_name,'23:59',case when unit_name='pieces' then amount::integer else 0 end,coalesce(p_body->'supervisors'->>shift_name,''),'Relatório diário manual · '||(row_body->>'label'),actor,'manual_daily_report','manual',true,'valid','limited',unit_name,amount,case when unit_name='meters' then amount else 0 end,case when unit_name='sheets' then amount else 0 end,case when unit_name='pieces' then amount else 0 end,case when unit_name='covers' then amount else 0 end,machine_id,case when row_body->>'kind'='production' and not (row_key like 'custom-%' and machine_id is null) then row_body->>'label' else null end,case when row_body->>'kind'='product' then row_body->>'label' else null end,'manual-daily-report/'||rep.id::text||'/'||row_key||'/'||left(shift_name,1))
    on conflict(id) do update set cell=excluded.cell,produced=excluded.produced,operator=excluded.operator,notes=excluded.notes,metric_unit=excluded.metric_unit,realized_quantity=excluded.realized_quantity,edge_meters=excluded.edge_meters,sheet_count=excluded.sheet_count,pieces_quantity=excluded.pieces_quantity,covers_quantity=excluded.covers_quantity,approval_status='valid',machine_id=excluded.machine_id,machine_name=excluded.machine_name,product_name=excluded.product_name,updated_at=now()
    where (production_entries.cell,production_entries.realized_quantity,production_entries.operator,production_entries.approval_status,production_entries.metric_unit,production_entries.machine_name,production_entries.product_name,production_entries.machine_id) is distinct from (excluded.cell,excluded.realized_quantity,excluded.operator,'valid',excluded.metric_unit,excluded.machine_name,excluded.product_name,excluded.machine_id);
    insert into private.manual_daily_report_entries(report_id,row_key,shift,entry_id) values(rep.id,row_key,shift_name,entry_id) on conflict on constraint manual_daily_report_entries_pkey do nothing;
    touched:=array_append(touched,entry_id);
   end loop;
  end loop;
  update public.production_entries pe set approval_status='cancelled',correction_reason='Correção no relatório diário manual',corrected_by=actor::text,corrected_at=now() from private.manual_daily_report_entries me where me.report_id=rep.id and me.entry_id=pe.id and not pe.id=any(touched) and pe.approval_status='valid';
  insert into private.manual_daily_report_revisions(report_id,revision,actor_id,body) values(rep.id,rep.revision,actor,p_body);
  insert into private.manual_daily_report_preferences(actor_id,sector_id,body) values(actor,s,jsonb_build_object('shift',p_body->>'shift','supervisors',p_body->'supervisors')) on conflict(actor_id,sector_id) do update set body=excluded.body;
 end if;
 select body into preferences from private.manual_daily_report_preferences where actor_id=actor and sector_id=s;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) order by c.name),'[]') into cells from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.active and public.profile_can_access_cell(c.name);
 select coalesce(jsonb_agg(person order by person->>'name'),'[]') into persons from (
  select jsonb_build_object('employee_id',e.id,'name',e.name,'registration',e.corporate_id) person from public.hr_employees e where e.active and (e.sector_id=s or private.hr_employee_in_sector(e.id,s))
  union all select jsonb_build_object('operator_id',o.id,'name',o.name,'registration',o.registration) from public.operators o join public.sector_operators so on so.operator_id=o.id and so.sector_id=s where o.active and not exists(select 1 from public.hr_employees e where e.operator_id=o.id and e.active and (e.sector_id=s or private.hr_employee_in_sector(e.id,s)))
 ) people;
 select coalesce(jsonb_agg(a.body),'[]') into leaves from private.manual_daily_report_absences a where a.sector_id=s and a.body->>'type'='afastamento' and a.started_on<=p_date and (a.ended_on is null or a.ended_on>p_date);
 -- Use current leave revisions for editing; every previously saved body remains in the audit history.
 if rep.id is not null then
  select coalesce(jsonb_agg(old.value||jsonb_build_object('revision',coalesce(a.revision,(old.value->>'revision')::integer))),'[]') into normalized_absences from jsonb_array_elements(rep.body->'absences') old left join private.manual_daily_report_absences a on a.id=(old.value->>'id')::uuid and a.sector_id=s;
  select normalized_absences||coalesce(jsonb_agg(value),'[]') into normalized_absences from jsonb_array_elements(leaves) incoming(value) where not exists(select 1 from jsonb_array_elements(normalized_absences) existing where existing.value->>'id'=incoming.value->>'id');
  rep.body:=jsonb_set(rep.body,'{absences}',normalized_absences);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'cell_name',m.cell_name,'metric_unit',m.metric_unit) order by m.name),'[]') into machines from public.production_machines m where m.active and private.ws_matches('production_machines',to_jsonb(m)) and exists(select 1 from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.active and c.name=m.cell_name and public.profile_can_access_cell(c.name));
 result:=jsonb_build_object('sector_id',s,'date',p_date,'revision',coalesce(rep.revision,0),'report',rep.body,'updated_at',rep.updated_at,'can_write',coalesce(can_write,false),'preferences',coalesce(preferences,'{}'),'cells',cells,'people',persons,'leaves',leaves,'machines',machines);
 if p_body is not null then insert into private.manual_daily_report_receipts(actor_id,request_id,sector_id,payload_hash,result) values(actor,p_request_id,s,h,result); end if;
 return result;
end $$;
revoke all on function private.manual_daily_report(date,jsonb,integer,uuid) from public,anon,authenticated;
grant execute on function private.manual_daily_report(date,jsonb,integer,uuid) to authenticated;
create function public.manual_daily_report_v1(p_date date,p_body jsonb default null,p_expected_revision integer default 0,p_request_id uuid default null)
returns jsonb language sql security invoker set search_path=pg_catalog as $$select private.manual_daily_report(p_date,p_body,p_expected_revision,p_request_id)$$;
revoke all on function public.manual_daily_report_v1(date,jsonb,integer,uuid) from public,anon;
grant execute on function public.manual_daily_report_v1(date,jsonb,integer,uuid) to authenticated;
notify pgrst,'reload schema';
