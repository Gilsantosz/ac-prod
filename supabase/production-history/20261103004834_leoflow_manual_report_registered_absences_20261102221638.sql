-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261103004834 / nome leoflow_manual_report_registered_absences_20261102221638. Registro histórico: NÃO reaplicar.

BEGIN;

-- Operational references only: no medical category, justification or documents.
-- Executable only by the existing authenticated report's SECURITY DEFINER path.
CREATE FUNCTION private.manual_report_registered_absences(p_sector uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $projection$
DECLARE result jsonb; permissions jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_sector IS DISTINCT FROM private.ws_requested_sector() THEN
  RAISE EXCEPTION 'MANUAL_REPORT_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 permissions:=private.hr_permissions(p_sector);
 IF NOT coalesce((permissions->>'view_capacity')::boolean,false) THEN
  RETURN jsonb_build_object('available',false,'rows','[]'::jsonb,'pending_count',NULL);
 END IF;
 WITH eligible AS (
  SELECT a.*,e.name,e.operator_id,coalesce(er.timezone,'America/Sao_Paulo') timezone
  FROM public.hr_absences a
  JOIN public.hr_employees e ON e.id=a.employee_id AND e.active
  JOIN public.hr_employments em ON em.id=a.employment_id AND em.employee_id=e.id
  LEFT JOIN public.hr_employers er ON er.id=em.employer_id
  WHERE a.sector_id=p_sector AND a.status IN('confirmed','closed')
   AND private.hr_supervised_employee_in_sector(e.id,p_sector)
   AND a.starts_at<((p_date+2)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo'))
   AND coalesce(a.ends_at,'infinity'::timestamptz)>((p_date-1)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo'))
   AND (a.cell_id IS NULL OR private.hr_cell_visible(p_sector,a.cell_id))
 ), matched AS (
  SELECT DISTINCT a.id,a.revision,a.employee_id,a.operator_id,a.name,sc.cell_id,c.name cell_name,
   substring(sc.shift FROM '[123]')||'º Turno' shift
  FROM eligible a JOIN public.hr_schedules sc
   ON sc.employee_id=a.employee_id AND sc.employment_id=a.employment_id AND sc.sector_id=p_sector AND sc.work_date=p_date
   AND a.starts_at<sc.ends_at AND coalesce(a.ends_at,'infinity'::timestamptz)>sc.starts_at
   AND (a.cell_id IS NULL OR a.cell_id=sc.cell_id)
   AND (a.allocation_id IS NULL OR a.allocation_id=sc.allocation_id)
  JOIN public.cells c ON c.id=sc.cell_id AND c.active
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=c.id AND sector_cell.sector_id=p_sector
  WHERE private.hr_cell_visible(p_sector,c.id) AND public.profile_can_access_cell(c.name)
   AND substring(sc.shift FROM '[123]') IN('1','2','3')
 ), adjacent_resolution AS (
  SELECT a.id,range_agg(tstzrange(sc.starts_at,sc.ends_at,'[)')) covered
  FROM eligible a JOIN public.hr_schedules sc
   ON sc.employee_id=a.employee_id AND sc.employment_id=a.employment_id AND sc.sector_id=p_sector
   AND sc.work_date BETWEEN p_date-1 AND p_date+1 AND sc.work_date<>p_date
   AND a.starts_at<sc.ends_at AND coalesce(a.ends_at,'infinity'::timestamptz)>sc.starts_at
   AND (a.cell_id IS NULL OR a.cell_id=sc.cell_id) AND (a.allocation_id IS NULL OR a.allocation_id=sc.allocation_id)
  JOIN public.cells c ON c.id=sc.cell_id AND c.active
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=c.id AND sector_cell.sector_id=p_sector
  WHERE private.hr_cell_visible(p_sector,c.id) AND public.profile_can_access_cell(c.name)
   AND substring(sc.shift FROM '[123]') IN('1','2','3')
  GROUP BY a.id
 ), grouped AS (
  SELECT employee_id,operator_id,name,cell_id,cell_name,shift,
   jsonb_agg(jsonb_build_object('id',id,'revision',revision) ORDER BY id) source_refs
  FROM matched GROUP BY employee_id,operator_id,name,cell_id,cell_name,shift
 ), rows AS (
  SELECT jsonb_build_object(
   'id','hr/'||md5('registered-absence/'||p_sector::text||'/'||employee_id::text||'/'||p_date::text||'/'||cell_id::text||'/'||shift),
   'source','hr_absence','source_refs',source_refs,'employee_id',employee_id,'operator_id',operator_id,
   'name',name,'cell_id',cell_id,'cell_name',cell_name,'shift',shift,'type','ausencia',
   'reason','','started_on',p_date,'ended_on',NULL,'temporal_basis','registered_schedule') body
  FROM grouped
 )
 SELECT jsonb_build_object('available',true,'rows',(SELECT coalesce(jsonb_agg(body ORDER BY body->>'name',body->>'shift',body->>'cell_name'),'[]') FROM rows),
  'pending_count',(SELECT count(*) FROM eligible a
   WHERE a.starts_at<((p_date+1)::timestamp AT TIME ZONE a.timezone)
    AND coalesce(a.ends_at,'infinity'::timestamptz)>(p_date::timestamp AT TIME ZONE a.timezone)
    AND NOT EXISTS(SELECT 1 FROM matched m WHERE m.id=a.id)
    AND NOT coalesce(tstzrange(greatest(a.starts_at,p_date::timestamp AT TIME ZONE a.timezone),least(coalesce(a.ends_at,'infinity'::timestamptz),(p_date+1)::timestamp AT TIME ZONE a.timezone),'[)') <@ (SELECT covered FROM adjacent_resolution adjacent WHERE adjacent.id=a.id),false))) INTO result;
 RETURN result;
END $projection$;
REVOKE ALL ON FUNCTION private.manual_report_registered_absences(uuid,date) FROM PUBLIC,anon,authenticated,service_role;

-- The reviewed report function below preserves receipt, revision, production
-- and removal paths. HR references are verified and never upserted as manual facts.

DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure AND md5(prosrc)='8c5c87549b228c87cc80807066697c6d' AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND proacl=ARRAY['postgres=X/postgres','authenticated=X/postgres']::aclitem[]) THEN RAISE EXCEPTION 'REGISTERED_ABSENCE_SOURCE_DRIFT'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION private.manual_daily_report(p_date date, p_body jsonb, p_expected_revision integer, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
#variable_conflict use_variable
<<report_api>>
declare
 s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); profile record; can_write boolean; allowed boolean;
 rep private.manual_daily_reports%rowtype; receipt private.manual_daily_report_receipts%rowtype;
 row_body jsonb; canonical jsonb; absence jsonb; previous_absence private.manual_daily_report_absences%rowtype;
 row_key text; shift_name text; cell_name text; cell_id uuid; unit_name text; amount numeric; total_amount numeric;
 entry_id uuid; touched uuid[]:='{}'; seen text[]:='{}'; absence_key text; absence_id uuid; old_snapshot jsonb;
 start_day date; end_day date; normalized_rows jsonb:='[]'; normalized_absences jsonb:='[]'; result jsonb; h text;
 registered jsonb; registered_row jsonb;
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
  -- Free text belongs only to the audited report body, never numeric production.
  if p_body ? 'customMessages' then
   if jsonb_typeof(p_body->'customMessages') is distinct from 'object' then raise exception 'MANUAL_REPORT_MESSAGE_INVALID'; end if;
   if exists(select 1 from jsonb_each(p_body->'customMessages') entry
    where entry.key not in ('1º Turno','2º Turno','3º Turno')
     or jsonb_typeof(entry.value) is distinct from 'string'
     or length(entry.value#>>'{}')>10000) then raise exception 'MANUAL_REPORT_MESSAGE_INVALID'; end if;
  end if;
  h:=encode(sha256(convert_to(jsonb_build_array(s,p_date,p_expected_revision,p_body)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('manual-report-request/'||actor::text||'/'||p_request_id::text,0));
  if private.ws_requested_sector() is distinct from s or not exists(select 1 from public.profiles p where p.id=actor and p.active and (p.role='admin' or ((case when p.permissions ? 'view_daily_summary' then p.permissions->'view_daily_summary'='true'::jsonb else p.permissions->'view_dashboards'='true'::jsonb end) and (p.permissions->'register_production'='true'::jsonb or p.permissions->'register_manual_production'='true'::jsonb)))) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
  select * into receipt from private.manual_daily_report_receipts where actor_id=actor and request_id=p_request_id;
  if found then
   if receipt.sector_id<>s or receipt.payload_hash<>h then raise exception 'MANUAL_REPORT_INVALID'; end if;
   return jsonb_set(receipt.result, '{people}', private.manual_daily_report_roster(s,p_date)) || private.manual_report_supervisor_defaults(s,p_date) || jsonb_build_object('registered_absences',private.manual_report_registered_absences(s,p_date));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('manual-report-sector/'||s::text,0));
  if private.ws_requested_sector() is distinct from s or not exists(select 1 from public.profiles p where p.id=actor and p.active and (p.role='admin' or ((case when p.permissions ? 'view_daily_summary' then p.permissions->'view_daily_summary'='true'::jsonb else p.permissions->'view_dashboards'='true'::jsonb end) and (p.permissions->'register_production'='true'::jsonb or p.permissions->'register_manual_production'='true'::jsonb)))) then raise exception 'MANUAL_REPORT_WRITE_DENIED' using errcode='42501'; end if;
 end if;
 select * into rep from private.manual_daily_reports r where r.sector_id=s and r.productive_date=p_date for update;
 if p_body is not null then
  if coalesce(rep.revision,0) is distinct from p_expected_revision then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
  registered:=private.manual_report_registered_absences(s,p_date);
  -- Explicit revision-checked corrections preserve daily and absence history.
  IF p_body ? 'removed_absences' THEN
   IF jsonb_typeof(p_body->'removed_absences') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body->'removed_absences')>200 THEN RAISE EXCEPTION 'MANUAL_REPORT_INVALID'; END IF;
   FOR absence IN SELECT value FROM jsonb_array_elements(p_body->'removed_absences') LOOP
    absence_id:=(absence->>'id')::uuid;
    SELECT * INTO previous_absence FROM private.manual_daily_report_absences WHERE id=absence_id FOR UPDATE;
    IF NOT FOUND OR previous_absence.sector_id<>s OR NOT public.profile_can_access_cell(previous_absence.body->>'cell_name')
      OR nullif(previous_absence.body->>'employee_id','') IS NOT NULL AND NOT private.hr_supervised_employee_in_sector((previous_absence.body->>'employee_id')::uuid,s)
      OR nullif(previous_absence.body->>'employee_id','') IS NULL AND nullif(previous_absence.body->>'operator_id','') IS NOT NULL AND NOT private.hr_supervised_operator_visible((previous_absence.body->>'operator_id')::uuid,s)
      THEN RAISE EXCEPTION 'MANUAL_REPORT_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
    IF NOT (previous_absence.started_on<=p_date AND (previous_absence.ended_on IS NULL OR previous_absence.ended_on>p_date)
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(rep.body->'absences','[]')) x WHERE x->>'id'=absence_id::text)) THEN RAISE EXCEPTION 'MANUAL_REPORT_INVALID'; END IF;
    IF previous_absence.revision IS DISTINCT FROM (absence->>'revision')::integer THEN RAISE EXCEPTION 'MANUAL_REPORT_STALE' USING ERRCODE='40001'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_body->'absences') x WHERE x->>'id'=absence_id::text) THEN RAISE EXCEPTION 'MANUAL_REPORT_INVALID'; END IF;
    INSERT INTO private.manual_daily_report_absence_corrections(absence_id,sector_id,actor_id,request_id,previous_data)
     VALUES(absence_id,s,actor,p_request_id,to_jsonb(previous_absence));
    UPDATE private.manual_daily_report_absences SET body=body||jsonb_build_object('cancelled',true),revision=revision+1 WHERE id=absence_id;
   END LOOP;
  END IF;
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
   IF absence->>'source'='hr_absence' AND absence->>'type'='ausencia' THEN
    IF absence->>'id'=ANY(seen) THEN RAISE EXCEPTION 'MANUAL_REPORT_INVALID'; END IF;
    SELECT value INTO old_snapshot FROM jsonb_array_elements(coalesce(rep.body->'absences','[]')) WHERE value->>'id'=absence->>'id' AND value->>'source'='hr_absence' AND value->>'type'='ausencia' AND value->>'temporal_basis'='registered_schedule' AND value->>'id' ~ '^hr/[0-9a-f]{32}$';
    SELECT value INTO registered_row FROM jsonb_array_elements(registered->'rows') WHERE value->>'id'=absence->>'id';
    -- Unchanged snapshots remain historical, including after a source cancellation.
    -- New/updated references require an exact current server projection.
    IF absence IS NOT DISTINCT FROM old_snapshot THEN registered_row:=old_snapshot;
    ELSIF registered_row IS NULL OR absence IS DISTINCT FROM registered_row THEN
     RAISE EXCEPTION 'MANUAL_REPORT_REGISTERED_ABSENCE_STALE' USING ERRCODE='40001';
    END IF;
    IF NOT private.hr_supervised_employee_in_sector((registered_row->>'employee_id')::uuid,s)
     OR NOT private.hr_cell_visible(s,(registered_row->>'cell_id')::uuid) THEN
     RAISE EXCEPTION 'MANUAL_REPORT_OUTSIDE_SECTOR' USING ERRCODE='42501';
    END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_body->'absences') x
     WHERE (x->>'source' IS DISTINCT FROM 'hr_absence' OR x->>'type' IS DISTINCT FROM 'ausencia') AND x->>'shift'=registered_row->>'shift'
      AND CASE WHEN nullif(x->>'employee_id','') IS NOT NULL THEN (x->>'employee_id')::uuid=(registered_row->>'employee_id')::uuid
       WHEN nullif(x->>'operator_id','') IS NOT NULL THEN (x->>'operator_id')::uuid=nullif(registered_row->>'operator_id','')::uuid
       ELSE regexp_replace(normalize(lower(btrim(x->>'name')),NFD),U&'[\0300-\036f]','','g')=regexp_replace(normalize(lower(btrim(registered_row->>'name')),NFD),U&'[\0300-\036f]','','g') END) THEN
     RAISE EXCEPTION 'MANUAL_REPORT_DUPLICATE_REGISTERED_ABSENCE';
    END IF;
    seen:=array_append(seen,absence->>'id');
    normalized_absences:=normalized_absences||jsonb_build_array(registered_row);
    CONTINUE;
   END IF;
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
   if found and previous_absence.body->>'cancelled'='true' then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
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
  p_body:=(p_body-'removed_absences')||jsonb_build_object('date',p_date,'rows',normalized_rows,'absences',normalized_absences);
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
 select private.manual_daily_report_roster(s,p_date) into persons;
 select coalesce(jsonb_agg(a.body),'[]') into leaves from private.manual_daily_report_absences a where a.sector_id=s and a.body->>'cancelled' IS DISTINCT FROM 'true' and a.body->>'type'='afastamento' and a.started_on<=p_date and (a.ended_on is null or a.ended_on>p_date);
 -- Use current leave revisions for editing; every previously saved body remains in the audit history.
 if rep.id is not null then
  select coalesce(jsonb_agg(CASE WHEN old.value->>'source'='hr_absence' AND old.value->>'type'='ausencia' THEN old.value ELSE old.value||jsonb_build_object('revision',coalesce(a.revision,(old.value->>'revision')::integer)) END),'[]') into normalized_absences from jsonb_array_elements(rep.body->'absences') old left join private.manual_daily_report_absences a on a.id=(CASE WHEN old.value->>'source'='hr_absence' AND old.value->>'type'='ausencia' THEN NULL::uuid ELSE (old.value->>'id')::uuid END) and a.sector_id=s WHERE old.value->>'source'='hr_absence' AND old.value->>'type'='ausencia' OR a.body->>'cancelled' IS DISTINCT FROM 'true';
  select normalized_absences||coalesce(jsonb_agg(value),'[]') into normalized_absences from jsonb_array_elements(leaves) incoming(value) where not exists(select 1 from jsonb_array_elements(normalized_absences) existing where existing.value->>'id'=incoming.value->>'id');
  rep.body:=jsonb_set(rep.body,'{absences}',normalized_absences);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'cell_name',m.cell_name,'metric_unit',m.metric_unit) order by m.name),'[]') into machines from public.production_machines m where m.active and private.ws_matches('production_machines',to_jsonb(m)) and exists(select 1 from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=s where c.active and c.name=m.cell_name and public.profile_can_access_cell(c.name));
 result:=jsonb_build_object('sector_id',s,'date',p_date,'revision',coalesce(rep.revision,0),'report',rep.body,'updated_at',rep.updated_at,'can_write',coalesce(can_write,false),'preferences',coalesce(preferences,'{}'),'cells',cells,'people',persons,'leaves',leaves,'machines',machines)||jsonb_build_object('registered_absences',private.manual_report_registered_absences(s,p_date));
 if p_body is not null then insert into private.manual_daily_report_receipts(actor_id,request_id,sector_id,payload_hash,result) values(actor,p_request_id,s,h,result); end if;
 return result || private.manual_report_supervisor_defaults(s,p_date);
end $function$;
NOTIFY pgrst,'reload schema';
COMMIT;
