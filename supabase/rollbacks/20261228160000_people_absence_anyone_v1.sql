-- Reverte supabase/migrations/20261228160000_people_absence_anyone_v1.sql.
-- Nenhuma ausência é apagada: pessoas e vínculos usados ou editados ficam. Só sai o vínculo de referência
-- que ninguém usou.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DROP FUNCTION IF EXISTS public.register_absence_anyone_v1(uuid,jsonb,jsonb);
DROP FUNCTION IF EXISTS private.hr_absence_anyone(uuid,jsonb,jsonb);
DROP FUNCTION IF EXISTS private.hr_person_name_key(text);
DROP TRIGGER IF EXISTS hr_operator_link ON public.hr_employees;
DROP FUNCTION IF EXISTS private.hr_operator_link_trigger_v1();
DROP FUNCTION IF EXISTS private.hr_ensure_link_v1(uuid,boolean);
CREATE OR REPLACE FUNCTION private.hr_supervisor_can_view(p_employee uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p
 WHERE p.id=auth.uid() AND p.active AND p_sector IS NOT NULL AND private.sector_can_read(p_sector)
 AND private.hr_employee_in_sector(p_employee,p_sector)
 AND CASE WHEN p.access_scope#>ARRAY['people_teams',p_sector::text] IS NULL THEN
   p.role='admin' OR EXISTS(SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=p.id)
   OR p.role IN('supervisor','manager')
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
DROP TABLE IF EXISTS private.hr_launch_scope;
DELETE FROM public.hr_employments m WHERE m.source='operator_directory' AND m.status='pending' AND m.revision=1 AND m.admission_date IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.hr_absences x WHERE x.employment_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM public.hr_allocations x WHERE x.employment_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM public.hr_schedules x WHERE x.employment_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM public.hr_vacation_periods x WHERE x.employment_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM public.hr_vacation_requests x WHERE x.employment_id=m.id);
