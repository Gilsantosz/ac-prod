BEGIN;

-- Read the canonical manual facts, retaining only IDs still present in a saved
-- report. Repeated daily snapshots of an open leave are one occurrence.
-- No second writable absence record, medical text, or inferred person match.
CREATE FUNCTION private.manual_report_people_absences(p_sector uuid,p_from date,p_to date,p_employee_ids uuid[],p_hr boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $manual$
 WITH facts AS (
  SELECT a.*, refs.report_date, refs.edit_date,
   e.id employee_id, c.id cell_id
  FROM private.manual_daily_report_absences a
  JOIN LATERAL (
   SELECT min(r.productive_date) report_date,max(r.productive_date) edit_date
   FROM private.manual_daily_reports r
   WHERE r.sector_id=a.sector_id AND r.body->'absences' @> jsonb_build_array(jsonb_build_object('id',a.id))
  ) refs ON refs.report_date IS NOT NULL
  LEFT JOIN public.hr_employees e ON private.hr_employee_in_sector(e.id,p_sector)
   AND (e.id::text=nullif(a.body->>'employee_id','') OR
    nullif(a.body->>'employee_id','') IS NULL AND e.operator_id::text=nullif(a.body->>'operator_id',''))
  LEFT JOIN LATERAL (
   SELECT CASE WHEN count(*)=1 THEN min(candidate.id::text)::uuid END id
   FROM public.cells candidate JOIN public.sector_cells sc ON sc.cell_id=candidate.id AND sc.sector_id=p_sector
   WHERE (nullif(a.body->>'cell_id','') IS NOT NULL AND candidate.id::text=a.body->>'cell_id')
    OR (nullif(a.body->>'cell_id','') IS NULL AND candidate.name=a.body->>'cell_name')
  ) c ON true
  WHERE a.sector_id=p_sector AND a.started_on<=p_to AND (a.ended_on IS NULL OR a.ended_on>p_from)
   AND (p_hr OR e.id=ANY(p_employee_ids) AND private.hr_cell_visible(p_sector,c.id))
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',id,'sector_id',p_sector,'employee_id',employee_id,'employment_id',NULL,
  'source','manual_daily_report','source_report_date',report_date,'source_edit_date',edit_date,
  'reported_name',body->>'name','cell_id',cell_id,'cell_name',body->>'cell_name','shift',body->>'shift',
  'started_on',started_on,'ended_on',ended_on,
  'starts_at',started_on::timestamp AT TIME ZONE 'America/Sao_Paulo',
  'ends_at',ended_on::timestamp AT TIME ZONE 'America/Sao_Paulo',
  'interval_basis',CASE WHEN body->>'type'='parcial' THEN 'reported_hours' ELSE 'work_date' END,
  'reported_hours',CASE WHEN body->>'type'='parcial' THEN (body->>'hours')::numeric ELSE NULL END,
  'type',CASE WHEN NOT p_hr THEN 'ausencia' WHEN body->>'type'='parcial' THEN 'falta_parcial' ELSE body->>'type' END,
  'status',CASE WHEN body->>'type'='afastamento' AND ended_on IS NOT NULL THEN 'closed' ELSE 'confirmed' END,
  'revision',revision,'identity_status',CASE WHEN employee_id IS NULL THEN 'pending' ELSE 'linked' END
 ) ORDER BY started_on,id),'[]'::jsonb) FROM facts;
$manual$;
REVOKE ALL ON FUNCTION private.manual_report_people_absences(uuid,date,date,uuid[],boolean) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE definition text;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.hr_workspace_snapshot(date,date)'::regprocedure)<>'3bcef553e8cb35068bb015307e473e0e'
 THEN RAISE EXCEPTION 'MANUAL_ABSENCES_WORKSPACE_SOURCE_DRIFT'; END IF;
 SELECT pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure) INTO definition;
 IF length(definition)-length(replace(definition,' RETURN result;',''))<>length(' RETURN result;') THEN RAISE EXCEPTION 'MANUAL_ABSENCES_PATCH_TARGET'; END IF;
 definition:=replace(definition,' RETURN result;',
  ' result:=jsonb_set(result,''{absences}'',(result->''absences'')||private.manual_report_people_absences(s,p_from,p_to,ids,hr));' || E'\n RETURN result;');
 EXECUTE definition;
 IF has_function_privilege('anon','private.manual_report_people_absences(uuid,date,date,uuid[],boolean)','EXECUTE')
  OR has_function_privilege('authenticated','private.manual_report_people_absences(uuid,date,date,uuid[],boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'MANUAL_ABSENCES_PRIVATE_ACL'; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
