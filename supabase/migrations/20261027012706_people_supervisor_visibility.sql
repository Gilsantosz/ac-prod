-- Explicit supervisor ownership. Existing personnel, vacations and production are preserved.
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure))<>'de52a499e298887ab22f4948ba3d22ec' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_command'; END IF;
 IF md5(pg_get_functiondef('private.hr_exclude_lsm_intention(uuid,uuid,text,integer)'::regprocedure))<>'7554701874b8093f04e28e75ffcf3223' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_exclude_lsm_intention'; END IF;
 IF md5(pg_get_functiondef('private.hr_import_apply(uuid,jsonb)'::regprocedure))<>'1d48eff649a88d7993e12d373d6130e8' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_import_apply'; END IF;
 IF md5(pg_get_functiondef('private.hr_link_employee_sector(uuid,jsonb,integer)'::regprocedure))<>'368ae3849f6a92ccff01370ccc053e0a' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_link_employee_sector'; END IF;
 IF md5(pg_get_functiondef('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure))<>'01fd1d0bee797ee732d4ae741069f03f' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_link_operator'; END IF;
 IF md5(pg_get_functiondef('private.hr_lsm_source(boolean)'::regprocedure))<>'91047b3009d6e124e216cc5b706a1515' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_lsm_source'; END IF;
 IF md5(pg_get_functiondef('private.hr_operator_candidates()'::regprocedure))<>'5fc7d33cc3c49426ce2d3bcdaedec871' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_operator_candidates'; END IF;
 IF md5(pg_get_functiondef('private.hr_reconcile_lsm(uuid,uuid,jsonb,integer)'::regprocedure))<>'fdda9415d90c7404d3b7cefe677ac321' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_reconcile_lsm'; END IF;
 IF md5(pg_get_functiondef('private.hr_update_lsm_planning(uuid,uuid,integer,text,integer,jsonb,boolean)'::regprocedure))<>'6f7cc9ac63ff1027abdbb55ed6686e20' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_update_lsm_planning'; END IF;
 IF md5(pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure))<>'e4d00b922e6680866c084adaad5185bf' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_workspace_snapshot'; END IF;
 IF md5(pg_get_functiondef('private.manual_daily_report_roster(uuid,date)'::regprocedure))<>'1b6343e15a0bf6d8f8c52b68c505edaf' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: manual_daily_report_roster'; END IF;
 IF md5(pg_get_functiondef('private.manual_report_people_absences(uuid,date,date,uuid[],boolean)'::regprocedure))<>'869d4b51c93e07ec5bd0356f0b5170cc' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: manual_report_people_absences'; END IF;
 IF md5(pg_get_functiondef('private.people_control_vacation(uuid,jsonb,integer)'::regprocedure))<>'98738eedefdfef4700303e49d39e9104' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: people_control_vacation'; END IF;
END $guard$;
-- Personnel ownership is scoped to the selected sector; no inferred assignments.
CREATE TABLE IF NOT EXISTS private.hr_employee_supervisors (
 employee_id uuid NOT NULL, sector_id uuid NOT NULL,
 supervisor_id uuid REFERENCES public.profiles(id),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL REFERENCES public.profiles(id),
 PRIMARY KEY(employee_id,sector_id),
 FOREIGN KEY(employee_id,sector_id) REFERENCES public.hr_employee_sectors(employee_id,sector_id)
);
CREATE INDEX IF NOT EXISTS hr_employee_supervisors_scope ON private.hr_employee_supervisors(supervisor_id,sector_id,employee_id);
CREATE INDEX IF NOT EXISTS hr_employee_supervisors_actor ON private.hr_employee_supervisors(updated_by);
ALTER TABLE private.hr_employee_supervisors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.hr_employee_supervisors FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.hr_can_manage_supervisors(p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active AND p.role='admin')
  AND p_sector IS NOT NULL AND private.sector_can_read(p_sector);
$$;
CREATE OR REPLACE FUNCTION private.hr_supervisor_can_view(p_employee uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active)
 AND p_sector IS NOT NULL AND private.sector_can_read(p_sector)
 AND (private.hr_can_manage_supervisors(p_sector) OR EXISTS(
  SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=auth.uid()));
$$;
CREATE OR REPLACE FUNCTION private.hr_supervised_employee_in_sector(p_employee uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT private.hr_employee_in_sector(p_employee,p_sector) AND private.hr_supervisor_can_view(p_employee,p_sector);
$$;
CREATE OR REPLACE FUNCTION private.hr_supervised_operator_visible(p_operator uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active AND (
  p.role NOT IN('supervisor','manager') OR EXISTS(SELECT 1 FROM public.hr_employees e
   WHERE e.operator_id=p_operator AND private.hr_supervised_employee_in_sector(e.id,p_sector))));
$$;
REVOKE ALL ON FUNCTION private.hr_can_manage_supervisors(uuid),private.hr_supervisor_can_view(uuid,uuid),private.hr_supervised_employee_in_sector(uuid,uuid),private.hr_supervised_operator_visible(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.hr_can_manage_supervisors(uuid),private.hr_supervisor_can_view(uuid,uuid),private.hr_supervised_employee_in_sector(uuid,uuid),private.hr_supervised_operator_visible(uuid,uuid) TO authenticated;
CREATE POLICY operators_supervisor_team ON public.operators AS RESTRICTIVE FOR SELECT TO authenticated
 USING(private.hr_supervised_operator_visible(id,(SELECT private.ws_requested_sector())));

CREATE OR REPLACE FUNCTION private.hr_set_employee_supervisor(p_request_id uuid,p_employee_id uuid,p_supervisor_id uuid,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); old_row private.hr_employee_supervisors%rowtype;
 saved private.hr_employee_supervisors%rowtype; receipt private.hr_command_receipts%rowtype; h text; result jsonb; n integer;
BEGIN
 IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_employee_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0 THEN RAISE EXCEPTION 'HR_INVALID_COMMAND' USING ERRCODE='22023'; END IF;
 h:=md5(jsonb_build_array(s,'employee_supervisor',p_employee_id,p_supervisor_id,p_expected_revision)::text);
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||p_employee_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT private.hr_employee_in_sector(p_employee_id,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF p_supervisor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.profiles p JOIN public.sector_profiles sp ON sp.profile_id=p.id AND sp.sector_id=s
  WHERE p.id=p_supervisor_id AND p.active AND p.role IN('supervisor','manager')) THEN RAISE EXCEPTION 'HR_SUPERVISOR_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF;
  RETURN receipt.result;
 END IF;
 SELECT * INTO old_row FROM private.hr_employee_supervisors WHERE employee_id=p_employee_id AND sector_id=s FOR UPDATE;
 IF coalesce(old_row.revision,0)<>p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 INSERT INTO private.hr_employee_supervisors(employee_id,sector_id,supervisor_id,revision,updated_by)
 VALUES(p_employee_id,s,p_supervisor_id,1,actor)
 ON CONFLICT(employee_id,sector_id) DO UPDATE SET supervisor_id=EXCLUDED.supervisor_id,revision=private.hr_employee_supervisors.revision+1,updated_at=now(),updated_by=actor RETURNING * INTO saved;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor)
 ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data)
 VALUES(s,'employee_supervisor',p_employee_id,saved.revision,actor,'assign_supervisor',CASE WHEN old_row.revision IS NULL THEN NULL ELSE to_jsonb(old_row) END,to_jsonb(saved));
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'employee_supervisor',p_employee_id,saved.revision);
 result:=jsonb_build_object('sector_id',s,'record',to_jsonb(saved),'revision',n,'request_id',p_request_id);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now());
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.set_employee_supervisor_v1(p_request_id uuid,p_employee_id uuid,p_supervisor_id uuid,p_expected_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$SELECT private.hr_set_employee_supervisor(p_request_id,p_employee_id,p_supervisor_id,p_expected_revision)$$;
REVOKE ALL ON FUNCTION private.hr_set_employee_supervisor(uuid,uuid,uuid,integer),public.set_employee_supervisor_v1(uuid,uuid,uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.hr_set_employee_supervisor(uuid,uuid,uuid,integer),public.set_employee_supervisor_v1(uuid,uuid,uuid,integer) TO authenticated;

DO $patch$ DECLARE body text; anchor text; replacement text; BEGIN
body:=pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure); IF md5(body)<>'de52a499e298887ab22f4948ba3d22ec' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_command'; END IF;
anchor:=$old_0$private.hr_employee_in_sector($old_0$; replacement:=$new_0$private.hr_supervised_employee_in_sector($new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*5 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
anchor:=$old_1$perms:=private.hr_permissions(s);$old_1$; replacement:=$new_1$perms:=private.hr_permissions(s); IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF;$new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
anchor:=$old_2$ IF p_entity NOT IN('employee','config') AND employee IS NOT NULL$old_2$; replacement:=$new_2$ IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_entity NOT IN('employee','config') AND employee IS NOT NULL$new_2$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_exclude_lsm_intention(uuid,uuid,text,integer)'::regprocedure); IF md5(body)<>'7554701874b8093f04e28e75ffcf3223' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_exclude_lsm_intention'; END IF;
anchor:=$old_0$perms:=private.hr_permissions(s);$old_0$; replacement:=$new_0$perms:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_import_apply(uuid,jsonb)'::regprocedure); IF md5(body)<>'1d48eff649a88d7993e12d373d6130e8' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_import_apply'; END IF;
anchor:=$old_0$perms:=private.hr_permissions(s);$old_0$; replacement:=$new_0$perms:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*4 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_link_employee_sector(uuid,jsonb,integer)'::regprocedure); IF md5(body)<>'368ae3849f6a92ccff01370ccc053e0a' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_link_employee_sector'; END IF;
anchor:=$old_0$perms:=private.hr_permissions(s);$old_0$; replacement:=$new_0$perms:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*2 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure); IF md5(body)<>'01fd1d0bee797ee732d4ae741069f03f' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_link_operator'; END IF;
anchor:=$old_0$perms:=private.hr_permissions(s);$old_0$; replacement:=$new_0$perms:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) AND (
   p_employee_id IS NULL AND p_operator_id IS NULL OR
   p_employee_id IS NOT NULL AND NOT private.hr_supervised_employee_in_sector(p_employee_id,s) OR
   p_operator_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_employees owned WHERE owned.operator_id=p_operator_id AND private.hr_supervised_employee_in_sector(owned.id,s))) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE' USING ERRCODE='42501'; END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
anchor:=$old_1$private.hr_employee_in_sector($old_1$; replacement:=$new_1$private.hr_supervised_employee_in_sector($new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_lsm_source(boolean)'::regprocedure); IF md5(body)<>'91047b3009d6e124e216cc5b706a1515' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_lsm_source'; END IF;
anchor:=$old_0$p:=private.hr_permissions(s);$old_0$; replacement:=$new_0$p:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) THEN RETURN jsonb_build_object('sector_id',s,'available',false); END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_operator_candidates()'::regprocedure); IF md5(body)<>'5fc7d33cc3c49426ce2d3bcdaedec871' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_operator_candidates'; END IF;
anchor:=$old_0$private.hr_employee_in_sector($old_0$; replacement:=$new_0$private.hr_supervised_employee_in_sector($new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_reconcile_lsm(uuid,uuid,jsonb,integer)'::regprocedure); IF md5(body)<>'fdda9415d90c7404d3b7cefe677ac321' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_reconcile_lsm'; END IF;
anchor:=$old_0$perms:=private.hr_permissions(s);$old_0$; replacement:=$new_0$perms:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_update_lsm_planning(uuid,uuid,integer,text,integer,jsonb,boolean)'::regprocedure); IF md5(body)<>'6f7cc9ac63ff1027abdbb55ed6686e20' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_update_lsm_planning'; END IF;
anchor:=$old_0$perms:=private.hr_permissions(s);$old_0$; replacement:=$new_0$perms:=private.hr_permissions(s); IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_SUPERVISOR_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure); IF md5(body)<>'e4d00b922e6680866c084adaad5185bf' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: hr_workspace_snapshot'; END IF;
anchor:=$old_0$private.hr_employee_in_sector($old_0$; replacement:=$new_0$private.hr_supervised_employee_in_sector($new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
anchor:=$old_1$ RETURN result;$old_1$; replacement:=$new_1$ result:=result||jsonb_build_object(
  'permissions',perms||jsonb_build_object('manage_supervisors',private.hr_can_manage_supervisors(s)),
  'supervisors',CASE WHEN private.hr_can_manage_supervisors(s) THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) ORDER BY p.name,p.id),'[]') FROM public.profiles p JOIN public.sector_profiles sp ON sp.profile_id=p.id AND sp.sector_id=s WHERE p.active AND p.role IN('supervisor','manager')) ELSE '[]'::jsonb END,
  'employees',(SELECT coalesce(jsonb_agg(x||jsonb_build_object('supervisor_id',a.supervisor_id,'supervisor_name',p.name,'supervisor_revision',coalesce(a.revision,0)) ORDER BY x->>'name',x->>'id'),'[]') FROM jsonb_array_elements(result->'employees') x LEFT JOIN private.hr_employee_supervisors a ON a.employee_id=(x->>'id')::uuid AND a.sector_id=s LEFT JOIN public.profiles p ON p.id=a.supervisor_id));
 IF NOT private.hr_can_manage_supervisors(s) THEN
  result:=result||jsonb_build_object('profiles','[]'::jsonb,'import_batches','[]'::jsonb,'scenarios','[]'::jsonb,
   'operators',(SELECT coalesce(jsonb_agg(o),'[]') FROM jsonb_array_elements(result->'operators') o WHERE EXISTS(SELECT 1 FROM public.hr_employees e WHERE e.id=ANY(ids) AND e.operator_id::text=o->>'id')));
 END IF;
 RETURN result;$new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.manual_daily_report_roster(uuid,date)'::regprocedure); IF md5(body)<>'1b6343e15a0bf6d8f8c52b68c505edaf' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: manual_daily_report_roster'; END IF;
anchor:=$old_0$from public.hr_employees e where e.active and ($old_0$; replacement:=$new_0$from public.hr_employees e where e.active and private.hr_supervised_employee_in_sector(e.id,p_sector) and ($new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
anchor:=$old_1$where o.active and not exists$old_1$; replacement:=$new_1$where o.active and private.hr_supervised_operator_visible(o.id,p_sector) and not exists$new_1$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.manual_report_people_absences(uuid,date,date,uuid[],boolean)'::regprocedure); IF md5(body)<>'869d4b51c93e07ec5bd0356f0b5170cc' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: manual_report_people_absences'; END IF;
anchor:=$old_0$AND (p_hr OR e.id=ANY(p_employee_ids)$old_0$; replacement:=$new_0$AND (private.hr_can_manage_supervisors(p_sector) OR e.id=ANY(p_employee_ids)$new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*1 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
body:=pg_get_functiondef('private.people_control_vacation(uuid,jsonb,integer)'::regprocedure); IF md5(body)<>'98738eedefdfef4700303e49d39e9104' THEN RAISE EXCEPTION 'HR_SUPERVISOR_FUNCTION_DRIFT: people_control_vacation'; END IF;
anchor:=$old_0$private.hr_employee_in_sector($old_0$; replacement:=$new_0$private.hr_supervised_employee_in_sector($new_0$;
IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*2 THEN RAISE EXCEPTION 'HR_SUPERVISOR_PATCH_ANCHOR'; END IF; body:=replace(body,anchor,replacement);
EXECUTE body;
END $patch$;
NOTIFY pgrst,'reload schema';
