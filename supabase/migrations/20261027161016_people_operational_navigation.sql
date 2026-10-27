-- Operational supervision and reversible, audited absence corrections.
DO $guard$ BEGIN
IF md5(pg_get_functiondef('private.hr_permissions(uuid)'::regprocedure))<>'94bdb0b6a701990ba502cf75edf3325e' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.hr_permissions'; END IF;
IF md5(pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure))<>'322913a51f607f647b139550893ae821' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.hr_supervisor_can_view'; END IF;
IF md5(pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure))<>'4fbbcbaf5168d08bd18e2b339b0ea3d2' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.hr_workspace_snapshot'; END IF;
IF md5(pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure))<>'8cec72b9ec1c0a3b2f69c566d34d98c7' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.hr_command'; END IF;
IF md5(pg_get_functiondef('private.hr_validate_vacation(jsonb,uuid,uuid)'::regprocedure))<>'650125745058132306e2aacfa0a20659' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.hr_validate_vacation'; END IF;
IF md5(pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure))<>'35d1de49d973e870f588b40afcae33cb' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.manual_daily_report'; END IF;
IF md5(pg_get_functiondef('private.manual_report_people_absences(uuid,date,date,uuid[],boolean)'::regprocedure))<>'b3e84ee60d74f5bc38560bff167dd172' THEN RAISE EXCEPTION 'PEOPLE_FUNCTION_DRIFT: private.manual_report_people_absences'; END IF;
END $guard$;

CREATE TABLE private.manual_daily_report_absence_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),absence_id uuid NOT NULL REFERENCES private.manual_daily_report_absences(id),
 sector_id uuid NOT NULL REFERENCES public.sectors(id),actor_id uuid NOT NULL REFERENCES public.profiles(id),
 request_id uuid NOT NULL,previous_data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX manual_absence_corrections_absence ON private.manual_daily_report_absence_corrections(absence_id);
CREATE INDEX manual_absence_corrections_sector ON private.manual_daily_report_absence_corrections(sector_id);
CREATE INDEX manual_absence_corrections_actor ON private.manual_daily_report_absence_corrections(actor_id);
ALTER TABLE private.manual_daily_report_absence_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.manual_daily_report_absence_corrections FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.people_team_directory() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); BEGIN
 IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('sector_id',s,
 'cells',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY c.name),'[]') FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id AND sc.sector_id=s WHERE c.active),
 'employees',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'registration',e.corporate_id,'shift',o.shift,'cell_name',c.name) ORDER BY o.shift,e.name),'[]')
  FROM public.hr_employees e LEFT JOIN public.operators o ON o.id=e.operator_id LEFT JOIN public.cells c ON c.id=o.primary_cell_id
  WHERE e.active AND private.hr_employee_in_sector(e.id,s)));
END $$;
CREATE FUNCTION public.get_people_team_directory_v1() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.people_team_directory() $$;
REVOKE ALL ON FUNCTION private.people_team_directory(),public.get_people_team_directory_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.people_team_directory(),public.get_people_team_directory_v1() TO authenticated;

CREATE OR REPLACE FUNCTION private.hr_permissions(p_sector uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE p record; allowed boolean; capacity boolean; vacation_manager boolean; BEGIN
 SELECT role,permissions,active INTO p FROM public.profiles WHERE id=auth.uid();
 IF auth.uid() IS NULL OR p.active IS DISTINCT FROM true OR p_sector IS NULL OR NOT private.sector_can_read(p_sector) THEN
  RAISE EXCEPTION 'HR_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 capacity:=CASE WHEN p.permissions ? 'view_people_capacity' THEN p.permissions->'view_people_capacity'='true'::jsonb
  ELSE p.role='admin' OR p.permissions->'view_dashboards'='true'::jsonb END;
 vacation_manager:=p.role='admin' OR p.role IN('supervisor','manager') AND coalesce(p.permissions->'approve_vacations'='true'::jsonb,false);
 allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false);
 RETURN jsonb_build_object('view_capacity',vacation_manager OR coalesce(capacity,false) OR allowed OR coalesce(p.permissions->'manage_people_schedules'='true'::jsonb,false),
  'manage_hr_records',allowed,'manage_vacations',vacation_manager,
  'manage_schedules',coalesce(p.permissions->'manage_people_schedules'='true'::jsonb,false),
  'approve_vacations',vacation_manager,
  'manage_configuration',p.role='admin' AND coalesce(p.permissions->'manage_people_configuration'<>'false'::jsonb,true));
END $function$;
CREATE OR REPLACE FUNCTION private.hr_supervisor_can_view(p_employee uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p
 WHERE p.id=auth.uid() AND p.active AND p_sector IS NOT NULL AND private.sector_can_read(p_sector)
 AND private.hr_employee_in_sector(p_employee,p_sector)
 AND CASE WHEN p.access_scope#>ARRAY['people_teams',p_sector::text] IS NULL THEN
   p.role='admin' OR EXISTS(SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=p.id)
 ELSE EXISTS(SELECT 1 FROM public.hr_employees e LEFT JOIN public.operators o ON o.id=e.operator_id
  CROSS JOIN LATERAL(SELECT p.access_scope#>ARRAY['people_teams',p_sector::text] team) t
  WHERE e.id=p_employee AND e.active AND (
   team->>'mode'='sector'
   OR team->'employee_ids' @> jsonb_build_array(e.id::text)
   OR team->>'mode'='shifts' AND EXISTS(SELECT 1 FROM public.sector_operators so WHERE so.operator_id=o.id AND so.sector_id=p_sector)
    AND team->'shifts' @> jsonb_build_array(o.shift)
    AND (team->'cell_ids'='[]'::jsonb OR team->'cell_ids' @> jsonb_build_array(o.primary_cell_id::text))
  )) END);
$$;
DO $patch$ DECLARE body text; anchor text; replacement text; BEGIN
body:=pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure);
anchor:=$old_0$CLARE s uuid:=private.ws_requested_sector(); perms jsonb; hr boolean; result jsonb; ids uuid[]; cfg jsonb; BEGIN
 perms:=private.hr_permissions(s); hr:=(perms->>'manage_hr_records')::boolean;
 IF NOT (perms->>'view_capacity')::boolean AND NOT (perm$old_0$;
replacement:=$new_0$CLARE s uuid:=private.ws_requested_sector(); perms jsonb; hr boolean; vman boolean; result jsonb; ids uuid[]; cfg jsonb; BEGIN
 perms:=private.hr_permissions(s); hr:=(perms->>'manage_hr_records')::boolean; vman:=(perms->>'manage_vacations')::boolean;
 IF NOT (perms->>'view_capacity')::boolean AND NOT (perm$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_1$ublic.hr_employees e WHERE e.id=ANY(ids)),
  'employers',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_empl$old_1$;
replacement:=$new_1$ublic.hr_employees e WHERE e.id=ANY(ids)),
  'employers',CASE WHEN hr OR vman THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_empl$new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_2$ r WHERE sector_id=s) ELSE '[]'::jsonb END,
  'calendars',CASE WHEN hr OR (perms->>'manage_schedules')::boolean THEN (SELECT coalesce(jsonb_$old_2$;
replacement:=$new_2$ r WHERE sector_id=s) ELSE '[]'::jsonb END,
  'calendars',CASE WHEN hr OR vman OR (perms->>'manage_schedules')::boolean THEN (SELECT coalesce(jsonb_$new_2$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_3$ WHERE sector_id=s) ELSE '[]'::jsonb END,
  'employments',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_emp$old_3$;
replacement:=$new_3$ WHERE sector_id=s) ELSE '[]'::jsonb END,
  'employments',CASE WHEN hr OR vman THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_emp$new_3$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_4$id_until,'infinity'::date)>=p_from),
  'vacation_periods',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object(
    $old_4$;
replacement:=$new_4$id_until,'infinity'::date)>=p_from),
  'vacation_periods',CASE WHEN hr OR vman THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object(
    $new_4$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_5$E '[]'::jsonb END,
  'vacations',(SELECT coalesce(jsonb_agg(CASE WHEN hr AND r.sector_id=s THEN to_jsonb(r)||jsonb_build_object('timezone',coa$old_5$;
replacement:=$new_5$E '[]'::jsonb END,
  'vacations',(SELECT coalesce(jsonb_agg(CASE WHEN (hr OR vman) AND r.sector_id=s THEN to_jsonb(r)||jsonb_build_object('timezone',coa$new_5$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_6$mployers er ON er.id=em.employer_id WHERE r.employee_id=ANY(ids) AND (hr AND r.sector_id=s OR (r.status IN('approved','in_progress','completed$old_6$;
replacement:=$new_6$mployers er ON er.id=em.employer_id WHERE r.employee_id=ANY(ids) AND ((hr OR vman) AND r.sector_id=s OR (r.status IN('approved','in_progress','completed$new_6$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
EXECUTE body; END $patch$;
DO $patch$ DECLARE body text; anchor text; replacement text; BEGIN
body:=pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure);
anchor:=$old_0$sonb_build_object('table','hr_vacation_requests','permission','manage_hr_records','fields','id,employee_id,employment_id,period_id,start_date,end_dat$old_0$;
replacement:=$new_0$sonb_build_object('table','hr_vacation_requests','permission','manage_vacations','fields','id,employee_id,employment_id,period_id,start_date,end_dat$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_1$fact,compliance_status','defaults',jsonb_build_object('status','draft','abono_days',0,'consent_split',false,'source','manual','projected',tr$old_1$;
replacement:=$new_1$fact,compliance_status','defaults',jsonb_build_object('status','draft','control_confirmed',false,'abono_days',0,'consent_split',false,'source','manual','projected',tr$new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_2$chedule','skill','employee_skill','absence','capacity_model','scenario') AND (perms->>'manage_hr_records')::boolean) THEN
  RAISE EXCEPTION $old_2$;
replacement:=$new_2$chedule','skill','employee_skill','absence','capacity_model','scenario','vacation') AND (perms->>'manage_hr_records')::boolean) THEN
  RAISE EXCEPTION $new_2$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_3$chedule','skill','employee_skill','absence','capacity_model','scenario') AND (perms->>'manage_hr_records')::boolean) THEN RAISE EXCEPTION 'H$old_3$;
replacement:=$new_3$chedule','skill','employee_skill','absence','capacity_model','scenario','vacation') AND (perms->>'manage_hr_records')::boolean) THEN RAISE EXCEPTION 'H$new_3$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
EXECUTE body; END $patch$;
DO $patch$ DECLARE body text; anchor text; replacement text; BEGIN
body:=pg_get_functiondef('private.hr_validate_vacation(jsonb,uuid,uuid)'::regprocedure);
anchor:=$old_0$O cfg FROM public.hr_workspace_settings WHERE sector_id=p_sector;
 IF cfg.official_approvals_enabled IS DISTINCT FROM true OR cfg.rules_homologated IS DISTINCT FROM true OR cfg.calendar_homolo$old_0$;
replacement:=$new_0$O cfg FROM public.hr_workspace_settings WHERE sector_id=p_sector;
 IF (cfg.official_approvals_enabled IS DISTINCT FROM true AND NOT coalesce((private.hr_permissions(p_sector)->>'manage_vacations')::boolean,false)) OR cfg.rules_homologated IS DISTINCT FROM true OR cfg.calendar_homolo$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
EXECUTE body; END $patch$;
DO $patch$ DECLARE body text; anchor text; replacement text; BEGIN
body:=pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure);
anchor:=$old_0$en raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
  -- Normalize all fields on the server. Built-in product and detail$old_0$;
replacement:=$new_0$en raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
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
  -- Normalize all fields on the server. Built-in product and detail$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_1$report_absences where id=absence_id;
   if found and previous_absence.sector_id<>s then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using$old_1$;
replacement:=$new_1$report_absences where id=absence_id;
   if found and previous_absence.body->>'cancelled'='true' then raise exception 'MANUAL_REPORT_STALE' using errcode='40001'; end if;
   if found and previous_absence.sector_id<>s then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using$new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_2$ormalized_absences||jsonb_build_array(absence);
  end loop;
  p_body:=p_body||jsonb_build_object('date',p_date,'rows',normalized_rows,'absences',n$old_2$;
replacement:=$new_2$ormalized_absences||jsonb_build_array(absence);
  end loop;
  p_body:=(p_body-'removed_absences')||jsonb_build_object('date',p_date,'rows',normalized_rows,'absences',n$new_2$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_3$vate.manual_daily_report_absences a where a.sector_id=s and a.body->>'type'='afastamento' and a.started_on<=p_date and (a.ended_on is null o$old_3$;
replacement:=$new_3$vate.manual_daily_report_absences a where a.sector_id=s and a.body->>'cancelled' IS DISTINCT FROM 'true' and a.body->>'type'='afastamento' and a.started_on<=p_date and (a.ended_on is null o$new_3$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
anchor:=$old_4$y_report_absences a on a.id=(old.value->>'id')::uuid and a.sector_id=s;
  select normalized_absences||coalesce(jsonb_agg(value),'[]') into n$old_4$;
replacement:=$new_4$y_report_absences a on a.id=(old.value->>'id')::uuid and a.sector_id=s WHERE a.body->>'cancelled' IS DISTINCT FROM 'true';
  select normalized_absences||coalesce(jsonb_agg(value),'[]') into n$new_4$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
EXECUTE body; END $patch$;
DO $patch$ DECLARE body text; anchor text; replacement text; BEGIN
body:=pg_get_functiondef('private.manual_report_people_absences(uuid,date,date,uuid[],boolean)'::regprocedure);
anchor:=$old_0$.body->>'cell_name')
  ) c ON true
  WHERE a.sector_id=p_sector AND a.started_on<=p_to AND (a.ended_on IS NULL OR a.ended_on>p_from)
   AND $old_0$;
replacement:=$new_0$.body->>'cell_name')
  ) c ON true
  WHERE a.sector_id=p_sector AND a.body->>'cancelled' IS DISTINCT FROM 'true' AND a.started_on<=p_to AND (a.ended_on IS NULL OR a.ended_on>p_from)
   AND $new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'PEOPLE_PATCH_ANCHOR'; END IF;
body:=replace(body,anchor,replacement);
EXECUTE body; END $patch$;
NOTIFY pgrst,'reload schema';
