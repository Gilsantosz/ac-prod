-- Volta a projeção das ausências cadastradas ao casamento só por jornada (20261102221638).
-- Relatórios já salvos com linhas pelo vínculo ou cadastro continuam válidos: a revisão guardada
-- é aceita como histórico (temporal_basis registered_schedule) e só não é mais oferecida de novo.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION private.manual_report_registered_absences(p_sector uuid,p_date date)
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
NOTIFY pgrst,'reload schema';
COMMIT;
