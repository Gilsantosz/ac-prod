-- Reversão da etapa 2 do motor de capacidade (20261211160000_capacity_engine_setup_state_v2).
-- Volta cap_compute e o marcador de release ao que a etapa 1 criou e remove as duas funções novas.
-- Não apaga dados: a configuração gravada pelo assistente fica nas tabelas cap_* da etapa 1.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

DROP FUNCTION IF EXISTS public.cap_setup_state_v1();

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
  SELECT m.machine_id, pm.name AS machine_name, mt.id AS machine_type_id, mt.stage_code, mt.stage_order, mt.unit,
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
    g.target, g.target_rate
  FROM timed t
  LEFT JOIN staffed st ON st.work_date = t.work_date AND st.shift_code = t.shift_code AND st.machine_id = t.machine_id
  LEFT JOIN moved mv ON mv.work_date = t.work_date AND mv.shift_code = t.shift_code AND mv.machine_id = t.machine_id
  LEFT JOIN LATERAL (
    SELECT goal.target, goal.target / nullif(t.base_minutes / 60, 0) AS target_rate
    FROM public.production_machine_goals goal
    WHERE goal.machine_id = t.machine_id AND goal.date = t.work_date
      AND split_part(btrim(goal.shift), 'º', 1) = substr(t.shift_code, 2) AND goal.target > 0
      AND private.cap_unit(goal.metric_unit) = t.unit
    ORDER BY goal.updated_at DESC LIMIT 1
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
    CASE WHEN m.target_rate IS NOT NULL THEN 'meta_turno' ELSE coalesce(m.fallback_source, 'sem_taxa') END AS rate_src,
    coalesce(m.default_efficiency, (SELECT s.default_efficiency FROM public.cap_settings s WHERE s.sector_id = p_sector), 0.85) AS eff
  FROM measured m
)
SELECT c.work_date, c.shift_code, c.machine_id, c.machine_name, c.machine_type_id, c.stage_code, c.stage_order, c.unit,
  round(c.m_minutes, 1), c.crew, round(c.present, 1), round(c.cov, 4), round(c.rate, 3), c.rate_src,
  c.eff, 'estimada', round(c.rate * c.m_minutes / 60 * c.eff, 1), round(c.rate * c.m_minutes / 60 * c.eff * c.cov, 1), c.target
FROM covered c
ORDER BY c.work_date, c.shift_code, c.stage_order, c.stage_code, c.machine_name;
$function$;

CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261210230000', 'release_version', '20261210_capacity_engine_foundation_v1',
    'schema_ready',
      (SELECT count(*) = 11 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
          AND c.relname = ANY (ARRAY['cap_settings','cap_shift_templates','cap_machine_types','cap_machines','cap_calendar_exceptions',
            'cap_skills','cap_staffing','cap_absences','cap_reallocations','cap_scenarios','cap_daily_snapshot']))
      AND (SELECT count(*) = 5 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_command_v1','cap_setup_v1','cap_board_v1','cap_calendar_v1','cap_simulate_v1')));
$function$;

DROP FUNCTION IF EXISTS private.cap_shift_code(text);
