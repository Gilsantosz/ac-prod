-- Relatório manual: ausências lançadas entram pelo turno do vínculo ou do cadastro quando a pessoa não tem
-- jornada no dia (28/12/2026).
--
-- A projeção das ausências cadastradas só casava a ocorrência com uma jornada (hr_schedules) do dia. Quem
-- não tinha jornada ficava em "precisam de jornada ou vínculo de célula/turno" e não entrava no relatório,
-- nem no filtro por turno da mensagem. Agora, sem nenhuma jornada no dia e sem jornada vizinha sobre a
-- ocorrência, célula e turno vêm, nesta ordem: do vínculo da própria ocorrência; do vínculo vigente, do
-- cadastro de operador e do cadastro da pessoa, na mesma ordem da lista de pessoas do relatório
-- (manual_daily_report_roster). Com jornada no dia e o horário lançado fora dela, vale a jornada do dia,
-- se ela for de uma só célula e um só turno. A linha leva "shift_basis" com a origem; a das jornadas que
-- casam com o horário não muda em nada. Jornada que cobre só parte da ocorrência continua pendente. Ocorrência curta que passa da meia-noite fica
-- só no dia em que começa. A função continua sem permissão para anon, authenticated e service_role.
-- Revertível por supabase/rollbacks/20261229010000_manual_report_absences_registered_shift_v1.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.manual_report_registered_absences(uuid,date)'::regprocedure) IS DISTINCT FROM '07db7065ef717d8c4cc8875af98394fe'
 THEN RAISE EXCEPTION 'REGISTERED_ABSENCE_SHIFT_SOURCE_DRIFT'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION private.manual_report_registered_absences(p_sector uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $projection$
DECLARE result jsonb; permissions jsonb; today date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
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
  ), open_day AS (
  -- Ocorrências do dia que a jornada não resolveu (mesma conta da pendência anterior). Ocorrência curta que passa
  -- da meia-noite pertence ao dia em que começa (belongs_here), para não entrar em dois relatórios.
  SELECT a.*,(a.ends_at IS NULL OR a.ends_at-a.starts_at>interval '24 hours' OR (a.starts_at AT TIME ZONE a.timezone)::date=p_date) belongs_here,
   NOT EXISTS(SELECT 1 FROM adjacent_resolution r WHERE r.id=a.id) candidate
  FROM eligible a
  WHERE a.starts_at<((p_date+1)::timestamp AT TIME ZONE a.timezone)
   AND coalesce(a.ends_at,'infinity'::timestamptz)>(p_date::timestamp AT TIME ZONE a.timezone)
   AND NOT EXISTS(SELECT 1 FROM matched m WHERE m.id=a.id)
   AND NOT coalesce(tstzrange(greatest(a.starts_at,p_date::timestamp AT TIME ZONE a.timezone),least(coalesce(a.ends_at,'infinity'::timestamptz),(p_date+1)::timestamp AT TIME ZONE a.timezone),'[)') <@ (SELECT covered FROM adjacent_resolution adjacent WHERE adjacent.id=a.id),false)
 ), unscheduled AS (
  -- Sem jornada no dia e sem jornada vizinha sobre a ocorrência: o turno vem do vínculo ou do cadastro.
  -- Jornada vizinha que cobre só parte da ocorrência continua pendente, para alguém conferir.
  SELECT a.* FROM open_day a
  WHERE a.candidate AND a.belongs_here
   AND NOT EXISTS(SELECT 1 FROM public.hr_schedules sc WHERE sc.employee_id=a.employee_id AND sc.sector_id=p_sector AND sc.work_date=p_date)
 ), day_schedule AS (
  -- Com jornada no dia, mas o horário lançado fora dela: vale a jornada do dia, se for uma só célula e um só turno.
  SELECT a.id,a.revision,a.employee_id,a.operator_id,a.name,c.id cell_id,c.name cell_name,
   min(substring(sc.shift FROM '[123]'))||'º Turno' shift,'day_schedule'::text shift_basis
  FROM open_day a JOIN public.hr_schedules sc
   ON sc.employee_id=a.employee_id AND sc.employment_id=a.employment_id AND sc.sector_id=p_sector AND sc.work_date=p_date
   AND (a.cell_id IS NULL OR a.cell_id=sc.cell_id) AND (a.allocation_id IS NULL OR a.allocation_id=sc.allocation_id)
  JOIN public.cells c ON c.id=sc.cell_id AND c.active
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=c.id AND sector_cell.sector_id=p_sector
  WHERE a.candidate AND a.belongs_here AND private.hr_cell_visible(p_sector,c.id) AND public.profile_can_access_cell(c.name)
   AND substring(sc.shift FROM '[123]') IN('1','2','3')
   AND NOT EXISTS(SELECT 1 FROM public.hr_schedules other WHERE other.employee_id=a.employee_id AND other.sector_id=p_sector AND other.work_date=p_date
    AND (other.cell_id IS DISTINCT FROM sc.cell_id OR substring(other.shift FROM '[123]') IS DISTINCT FROM substring(sc.shift FROM '[123]')))
  GROUP BY a.id,a.revision,a.employee_id,a.operator_id,a.name,c.id,c.name
 ), assigned AS (
  -- Mesma ordem da lista de pessoas do relatório (manual_daily_report_roster); o vínculo da própria ocorrência vem antes.
  SELECT a.id,a.revision,a.employee_id,a.operator_id,a.name,cell.id cell_id,cell.name cell_name,
   substring(pick.shift_value FROM '[123]')||'º Turno' shift,pick.shift_basis
  FROM unscheduled a
  JOIN public.hr_employees e ON e.id=a.employee_id
  LEFT JOIN public.hr_allocations own ON own.id=a.allocation_id AND own.employee_id=a.employee_id AND own.sector_id=p_sector
  LEFT JOIN LATERAL(SELECT x.cell_id,x.shift FROM public.hr_allocations x
   WHERE x.employee_id=a.employee_id AND x.sector_id=p_sector AND x.valid_from<=p_date AND (x.valid_until IS NULL OR x.valid_until>=p_date)
   ORDER BY x.valid_from DESC,x.id LIMIT 1) current_allocation ON true
  LEFT JOIN public.operators o ON o.id=e.operator_id AND o.active
   AND EXISTS(SELECT 1 FROM public.sector_operators so WHERE so.operator_id=o.id AND so.sector_id=p_sector)
  CROSS JOIN LATERAL(SELECT v.shift_value,v.shift_basis FROM (VALUES
    (1,own.shift,'absence_allocation'),
    (CASE WHEN p_date<today THEN 2 ELSE 3 END,current_allocation.shift,'allocation'),
    (CASE WHEN p_date<today THEN 3 ELSE 2 END,o.shift,'operator'),
    (4,e.source_details->>'shift','person')) v(rank,shift_value,shift_basis)
   WHERE substring(v.shift_value FROM '[123]') IS NOT NULL ORDER BY v.rank LIMIT 1) pick
  CROSS JOIN LATERAL(SELECT cc.id,cc.name FROM (VALUES
    (1,a.cell_id,NULL::text),(2,own.cell_id,NULL),(3,o.primary_cell_id,NULL),(4,current_allocation.cell_id,NULL),
    (5,NULL,CASE WHEN o.primary_cell_id IS NULL THEN nullif(btrim(o.primary_cell),'') END),
    (6,NULL,CASE WHEN e.sector_id=p_sector THEN nullif(btrim(e.source_details->>'cell_name'),'') END)) v(rank,cell_ref,cell_label)
   JOIN public.cells cc ON cc.active AND (cc.id=v.cell_ref OR v.cell_ref IS NULL AND lower(cc.name)=lower(v.cell_label))
   JOIN public.sector_cells sector_cell ON sector_cell.cell_id=cc.id AND sector_cell.sector_id=p_sector
   ORDER BY v.rank,cc.id LIMIT 1) cell
  WHERE private.hr_cell_visible(p_sector,cell.id) AND public.profile_can_access_cell(cell.name)
  UNION ALL
  SELECT * FROM day_schedule
 ), resolved AS (
  SELECT id,revision,employee_id,operator_id,name,cell_id,cell_name,shift,NULL::text shift_basis FROM matched
  UNION ALL
  SELECT id,revision,employee_id,operator_id,name,cell_id,cell_name,shift,shift_basis FROM assigned
 ), grouped AS (
  SELECT employee_id,operator_id,name,cell_id,cell_name,shift,
   jsonb_agg(jsonb_build_object('id',id,'revision',revision) ORDER BY id) source_refs,
   CASE WHEN bool_and(shift_basis IS NOT NULL) THEN min(shift_basis) END shift_basis
  FROM resolved GROUP BY employee_id,operator_id,name,cell_id,cell_name,shift
 ), rows AS (
  SELECT jsonb_build_object(
   'id','hr/'||md5('registered-absence/'||p_sector::text||'/'||employee_id::text||'/'||p_date::text||'/'||cell_id::text||'/'||shift),
   'source','hr_absence','source_refs',source_refs,'employee_id',employee_id,'operator_id',operator_id,
   'name',name,'cell_id',cell_id,'cell_name',cell_name,'shift',shift,'type','ausencia',
   'reason','','started_on',p_date,'ended_on',NULL,'temporal_basis','registered_schedule')
   ||CASE WHEN shift_basis IS NOT NULL THEN jsonb_build_object('shift_basis',shift_basis) ELSE '{}'::jsonb END body
  FROM grouped
 )
 SELECT jsonb_build_object('available',true,'rows',(SELECT coalesce(jsonb_agg(body ORDER BY body->>'name',body->>'shift',body->>'cell_name'),'[]') FROM rows),
  'pending_count',(SELECT count(*) FROM open_day a
   WHERE NOT EXISTS(SELECT 1 FROM assigned r WHERE r.id=a.id) AND NOT (a.candidate AND NOT a.belongs_here))) INTO result;
 RETURN result;
END $projection$;
REVOKE ALL ON FUNCTION private.manual_report_registered_absences(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
