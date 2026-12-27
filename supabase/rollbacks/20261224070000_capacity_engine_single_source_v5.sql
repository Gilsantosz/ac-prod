-- Reversão da etapa 5 do motor de capacidade: volta às funções da etapa 4 e solta a ligação automática.
-- Dados: as horas já gravadas nas células e as revisões de meta ficam (são valores válidos); só sai a marca "capacidade".
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
DROP TRIGGER IF EXISTS cap_link_machine ON public.production_machines;
DROP TRIGGER IF EXISTS cap_cell_hours_link ON public.sector_cells;
DROP TRIGGER IF EXISTS cap_cell_hours_guard ON public.cells;
DROP TRIGGER IF EXISTS cap_shift_hours_push ON public.cap_shift_templates;
DROP FUNCTION IF EXISTS public.get_capacity_shift_clock_v1();
DROP FUNCTION IF EXISTS private.cap_link_machine_trigger();
DROP FUNCTION IF EXISTS private.cap_type_for_cell(uuid, text, text, uuid);
DROP FUNCTION IF EXISTS private.cap_stage_for_cell(text);
DROP FUNCTION IF EXISTS private.cap_cell_hours_link();
DROP FUNCTION IF EXISTS private.cap_cell_hours_guard();
DROP FUNCTION IF EXISTS private.cap_shift_hours_trigger();
DROP FUNCTION IF EXISTS private.cap_push_shift_hours(uuid);
DROP FUNCTION IF EXISTS private.cap_rescale_machine_goals(text, jsonb, jsonb, date);
DROP FUNCTION IF EXISTS private.cap_merge_shift_hours(jsonb, jsonb);
DROP FUNCTION IF EXISTS private.cap_shift_hours(uuid);
UPDATE public.cells c SET shift_hours = c.shift_hours - 'source' - 'base' WHERE c.shift_hours ? 'source';
ALTER TABLE public.production_machine_goals DROP CONSTRAINT IF EXISTS production_machine_goals_target_basis_check;
ALTER TABLE public.production_machine_goals DROP COLUMN IF EXISTS target_basis;

CREATE OR REPLACE FUNCTION private.cap_compute(p_sector uuid, p_from date, p_to date, p_events jsonb DEFAULT '[]')
RETURNS TABLE (work_date date, shift_code text, machine_id uuid, machine_name text, machine_type_id uuid, stage_code text,
  stage_order smallint, unit text, scheduled_minutes numeric, crew_required integer, present_minutes numeric, coverage numeric,
  rate_per_hour numeric, rate_source text, efficiency numeric, efficiency_source text, nominal_capacity numeric,
  available_capacity numeric, target numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
WITH ev AS (
  SELECT e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_events) = 'array' THEN p_events ELSE '[]'::jsonb END) e
), win AS (
  SELECT * FROM private.cap_shift_windows(p_sector, p_from, p_to)
), mach AS (
  SELECT m.machine_id, pm.name AS machine_name, btrim(pm.cell_name) AS cell_key, mt.id AS machine_type_id, mt.stage_code, mt.stage_order, mt.unit,
    coalesce(m.rate_per_hour, mt.rate_per_hour) AS fallback_rate,
    CASE WHEN m.rate_per_hour IS NOT NULL THEN 'maquina' WHEN mt.rate_per_hour IS NOT NULL THEN 'tipo' END AS fallback_source,
    coalesce(m.crew_required, mt.crew_required)::integer AS crew, mt.crew_curve, mt.default_efficiency, m.shift_codes
  FROM public.cap_machines m
  JOIN public.cap_machine_types mt ON mt.id = m.machine_type_id AND mt.active
  JOIN public.production_machines pm ON pm.id = m.machine_id AND pm.active
  WHERE m.sector_id = p_sector AND m.active
), cell AS (
  SELECT w.*, mc.*
  FROM win w JOIN mach mc ON mc.shift_codes IS NULL OR w.shift_code = ANY (mc.shift_codes)
), timed AS (
  SELECT c.*,
    CASE WHEN x.closes THEN 0 ELSE greatest(0, c.window_minutes - c.break_minutes + x.delta) END AS m_minutes,
    greatest(0, c.window_minutes - c.break_minutes) AS base_minutes
  FROM cell c
  CROSS JOIN LATERAL (
    SELECT coalesce(bool_or(z.closes), false) AS closes, coalesce(sum(z.delta), 0) AS delta FROM (
      SELECT e.closes, e.minutes_delta::numeric AS delta FROM public.cap_calendar_exceptions e
      WHERE e.sector_id = p_sector AND e.work_date = c.work_date
        AND (e.shift_code IS NULL OR e.shift_code = c.shift_code)
        AND (e.machine_id IS NULL OR e.machine_id = c.machine_id)
      UNION ALL
      SELECT v.e->>'type' = 'machine_stop' AND (v.e->>'minutes') IS NULL, CASE WHEN v.e->>'type' = 'overtime' THEN 1 ELSE -1 END * coalesce((v.e->>'minutes')::numeric, 0)
      FROM ev v
      WHERE v.e->>'type' IN ('machine_stop','overtime') AND (v.e->>'machine_id')::uuid = c.machine_id
        AND (v.e->>'work_date')::date = c.work_date AND coalesce(v.e->>'shift_code', c.shift_code) = c.shift_code
    ) z
  ) x
), staffed AS (
  SELECT t.work_date, t.shift_code, t.machine_id,
    sum(greatest(0, t.m_minutes - least(t.m_minutes, coalesce(a.absent_window, 0) * t.m_minutes / nullif(t.window_minutes, 0))) * s.fraction) AS staff_minutes
  FROM timed t
  JOIN public.cap_staffing s ON s.sector_id = p_sector AND s.machine_id = t.machine_id AND s.shift_code = t.shift_code
   AND s.valid_from <= t.work_date AND (s.valid_until IS NULL OR s.valid_until >= t.work_date)
  LEFT JOIN LATERAL (
    -- minutos do turno cobertos por ausências (sobreposições somadas e limitadas à janela)
    SELECT least(t.window_minutes, coalesce(sum(extract(epoch FROM (least(upper(r), t.ends_at) - greatest(lower(r), t.starts_at))) / 60), 0)) AS absent_window
    FROM (
      SELECT ab.period AS r FROM public.cap_absences ab
      WHERE ab.operator_id = s.operator_id AND ab.status = 'confirmada' AND ab.period && tstzrange(t.starts_at, t.ends_at)
      UNION ALL
      SELECT tstzrange((v.e->>'starts_at')::timestamptz, (v.e->>'ends_at')::timestamptz) FROM ev v
      WHERE v.e->>'type' = 'absence' AND (v.e->>'operator_id')::uuid = s.operator_id
        AND tstzrange((v.e->>'starts_at')::timestamptz, (v.e->>'ends_at')::timestamptz) && tstzrange(t.starts_at, t.ends_at)
    ) q
  ) a ON true
  GROUP BY 1, 2, 3
), moved AS (
  SELECT q.work_date, q.shift_code, q.machine_id, sum(q.minutes) AS minutes FROM (
    SELECT r.work_date, r.shift_code, r.to_machine_id AS machine_id, r.minutes::numeric AS minutes FROM public.cap_reallocations r WHERE r.sector_id = p_sector AND r.work_date BETWEEN p_from AND p_to
    UNION ALL SELECT r.work_date, r.shift_code, r.from_machine_id, -r.minutes FROM public.cap_reallocations r WHERE r.sector_id = p_sector AND r.from_machine_id IS NOT NULL AND r.work_date BETWEEN p_from AND p_to
    UNION ALL SELECT (v.e->>'work_date')::date, v.e->>'shift_code', (v.e->>'to_machine_id')::uuid, (v.e->>'minutes')::numeric FROM ev v WHERE v.e->>'type' = 'move'
    UNION ALL SELECT (v.e->>'work_date')::date, v.e->>'shift_code', (v.e->>'from_machine_id')::uuid, -(v.e->>'minutes')::numeric FROM ev v WHERE v.e->>'type' = 'move' AND v.e ? 'from_machine_id'
  ) q GROUP BY 1, 2, 3
), measured AS (
  SELECT t.*,
    greatest(0, least(t.m_minutes * t.crew, coalesce(st.staff_minutes, 0) + coalesce(mv.minutes, 0))) AS present,
    g.target, g.target_rate, g.src AS goal_src
  FROM timed t
  LEFT JOIN staffed st ON st.work_date = t.work_date AND st.shift_code = t.shift_code AND st.machine_id = t.machine_id
  LEFT JOIN moved mv ON mv.work_date = t.work_date AND mv.shift_code = t.shift_code AND mv.machine_id = t.machine_id
  LEFT JOIN LATERAL (
    -- 1º meta da máquina; 2º meta da célula no turno, dividida entre as máquinas da célula que rodam nele
    SELECT q.target, q.target / nullif(t.base_minutes / 60, 0) AS target_rate, q.src FROM (
      SELECT goal.target, 'meta_turno' AS src, 0 AS prio, goal.updated_at
      FROM public.production_machine_goals goal
      WHERE goal.machine_id = t.machine_id AND goal.date = t.work_date
        AND split_part(btrim(goal.shift), 'º', 1) = substr(t.shift_code, 2) AND goal.target > 0
        AND private.cap_unit(goal.metric_unit) = t.unit
      UNION ALL
      SELECT dg.target / n.machines, 'meta_celula', 1, dg.updated_at
      FROM public.production_daily_goals dg
      CROSS JOIN LATERAL (
        SELECT count(*)::numeric AS machines FROM public.cap_machines m2
        JOIN public.production_machines p2 ON p2.id = m2.machine_id AND p2.active
        JOIN public.cap_machine_types t2 ON t2.id = m2.machine_type_id AND t2.active AND t2.unit = t.unit
        WHERE m2.sector_id = p_sector AND m2.active AND btrim(p2.cell_name) = t.cell_key
          AND (m2.shift_codes IS NULL OR t.shift_code = ANY (m2.shift_codes))) n
      WHERE btrim(dg.cell_name) = t.cell_key AND dg.date = t.work_date
        AND split_part(btrim(dg.shift), 'º', 1) = substr(t.shift_code, 2) AND dg.target > 0
        AND private.cap_unit(dg.metric_unit) = t.unit AND n.machines > 0
    ) q ORDER BY q.prio, q.updated_at DESC LIMIT 1
  ) g ON true
), covered AS (
  SELECT m.*,
    CASE WHEN m.m_minutes = 0 THEN 0
      WHEN m.crew_curve IS NOT NULL THEN coalesce((
        SELECT (k->>'fator')::numeric FROM jsonb_array_elements(m.crew_curve) k
        WHERE (k->>'pessoas')::numeric <= round(m.present / m.m_minutes, 2)
        ORDER BY (k->>'pessoas')::numeric DESC LIMIT 1), 0)
      ELSE least(1, m.present / (m.m_minutes * m.crew)) END AS cov,
    coalesce(m.target_rate, m.fallback_rate) AS rate,
    CASE WHEN m.target_rate IS NOT NULL THEN m.goal_src ELSE coalesce(m.fallback_source, 'sem_taxa') END AS rate_src,
    coalesce(m.default_efficiency, (SELECT s.default_efficiency FROM public.cap_settings s WHERE s.sector_id = p_sector), 0.85) AS eff
  FROM measured m
)
SELECT c.work_date, c.shift_code, c.machine_id, c.machine_name, c.machine_type_id, c.stage_code, c.stage_order, c.unit,
  round(c.m_minutes, 1), c.crew, round(c.present, 1), round(c.cov, 4), round(c.rate, 3), c.rate_src,
  c.eff, 'estimada', round(c.rate * c.m_minutes / 60 * c.eff, 1), round(c.rate * c.m_minutes / 60 * c.eff * c.cov, 1), c.target
FROM covered c
ORDER BY c.work_date, c.shift_code, c.stage_order, c.stage_code, c.machine_name;
$function$;

CREATE OR REPLACE FUNCTION private.cap_line(p_sector uuid, p_from date, p_to date, p_events jsonb DEFAULT '[]', p_fractions jsonb DEFAULT '{}')
RETURNS TABLE (work_date date, shift_code text, stages jsonb, bottleneck text, line_capacity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
WITH st AS (
  SELECT c.work_date, c.shift_code, c.stage_code, min(c.stage_order) AS stage_order,
    sum(c.available_capacity) AS available, sum(c.nominal_capacity) AS nominal, sum(c.target) AS target,
    count(*) AS machines, bool_or(c.rate_source = 'sem_taxa') AS missing_rate,
    greatest(0.0001, coalesce((p_fractions->>c.stage_code)::numeric, 1)) AS fraction
  FROM private.cap_compute(p_sector, p_from, p_to, p_events) c
  GROUP BY 1, 2, 3
), eq AS (
  SELECT st.*, st.available / st.fraction AS line_equivalent FROM st
)
SELECT e.work_date, e.shift_code,
  jsonb_agg(jsonb_build_object('stage_code', e.stage_code, 'available', round(e.available, 1), 'nominal', round(e.nominal, 1),
    'target', e.target, 'machines', e.machines, 'fraction', e.fraction, 'line_equivalent', round(e.line_equivalent, 1),
    'missing_rate', e.missing_rate) ORDER BY e.stage_order, e.stage_code),
  (array_agg(e.stage_code ORDER BY e.line_equivalent ASC NULLS FIRST, e.stage_order))[1],
  round(min(e.line_equivalent), 1)
FROM eq e GROUP BY 1, 2 ORDER BY 1, 2;
$function$;

CREATE OR REPLACE FUNCTION public.cap_calendar_v1(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); tz text; perms jsonb; full_detail boolean;
BEGIN
  perms := private.cap_require(s, 'view');
  -- Quem só vê capacidade enxerga "ausencia", sem tipo nem nota (mesma regra do hr_workspace_snapshot).
  full_detail := (perms->>'manage')::boolean;
  tz := coalesce((SELECT c.timezone FROM public.cap_settings c WHERE c.sector_id = s), 'America/Sao_Paulo');
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN RAISE EXCEPTION 'CAP_INVALID_RANGE'; END IF;
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'timezone', tz,
    'absences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'operator_id', a.operator_id, 'operator_name', o.name,
        'kind', CASE WHEN full_detail THEN a.kind ELSE 'ausencia' END, 'starts_at', lower(a.period), 'ends_at', upper(a.period),
        'days', a.days, 'status', a.status, 'justified', CASE WHEN full_detail THEN a.justified END,
        'note', CASE WHEN full_detail THEN a.note END, 'imported', a.source LIKE 'legado:%', 'revision', a.revision)
        ORDER BY lower(a.period), o.name)
      FROM public.cap_absences a JOIN public.operators o ON o.id = a.operator_id
      WHERE a.sector_id = s AND a.status <> 'cancelada'
        AND a.period && tstzrange(p_from::timestamp AT TIME ZONE tz, (p_to + 1)::timestamp AT TIME ZONE tz)), '[]'::jsonb),
    'days', coalesce((SELECT jsonb_agg(jsonb_build_object('date', l.work_date, 'shift_code', l.shift_code,
        'line_capacity', l.line_capacity, 'bottleneck', l.bottleneck,
        -- linha com todos presentes e linha da meta (só quando todas as etapas têm meta), na mesma régua da linha
        'nominal_line', (SELECT round(min((x->>'nominal')::numeric / greatest(0.0001, (x->>'fraction')::numeric)), 1) FROM jsonb_array_elements(l.stages) x),
        'target_line', (SELECT CASE WHEN bool_and(x->>'target' IS NOT NULL)
            THEN round(min((x->>'target')::numeric / greatest(0.0001, (x->>'fraction')::numeric)), 1) END
          FROM jsonb_array_elements(l.stages) x)) ORDER BY l.work_date, l.shift_code)
      FROM private.cap_line(s, p_from, p_to) l), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261212160000', 'release_version', '20261212_capacity_engine_single_page_v4',
    'schema_ready',
      (SELECT count(*) = 11 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
          AND c.relname = ANY (ARRAY['cap_settings','cap_shift_templates','cap_machine_types','cap_machines','cap_calendar_exceptions',
            'cap_skills','cap_staffing','cap_absences','cap_reallocations','cap_scenarios','cap_daily_snapshot']))
      AND (SELECT count(*) = 6 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_command_v1','cap_setup_v1','cap_board_v1','cap_calendar_v1','cap_simulate_v1',
          'cap_setup_state_v1'))
      AND (SELECT count(*) = 3 FROM pg_trigger t WHERE t.tgname = 'cap_sync_absence' AND NOT t.tgisinternal)
      AND (SELECT count(*) = 3 FROM pg_trigger t WHERE t.tgname IN ('cap_mirror_staffing','cap_sync_assignment','cap_operator_inactive')
        AND NOT t.tgisinternal));
$function$;
NOTIFY pgrst, 'reload schema';
