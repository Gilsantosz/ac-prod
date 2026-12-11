-- Capacidade e ausências, etapa 2 (configurar o piloto). Documento: "LeoFlow: redesenho de capacidade, máquinas e ausências".
--
-- Aditivo sobre a etapa 1 (20261210230000): nenhuma tabela muda e nada fora de cap_* é tocado.
--   1. private.cap_shift_code: '1', '1º Turno', 'T1' viram um só código de turno.
--   2. public.cap_setup_state_v1: tudo que o assistente precisa numa leitura (configuração atual, máquinas e operadores do
--      setor) e uma proposta inicial de turnos e escala tirada do que já existe (operators, operator_machine_assignments,
--      hr_allocations). A proposta só é lida: nada é gravado até o líder salvar no assistente (cap_setup_v1).
--   3. private.cap_compute: sem meta da máquina, usa a meta da célula no turno (production_daily_goals) dividida pelas
--      máquinas da célula; sem nenhuma meta, segue a taxa do tipo/máquina, como na etapa 1.
--   4. Marcador de release passa a exigir as 6 funções públicas.
-- Reversão: supabase/rollbacks/20261211160000_capacity_engine_setup_state_v2.sql (volta às funções da etapa 1).
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION private.cap_shift_code(p_shift text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE WHEN btrim(coalesce(p_shift, '')) ~* '^t?[1-3]' THEN 'T' || substring(btrim(p_shift) FROM '[1-3]') END;
$function$;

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

-- Leitura do assistente. Quem só vê capacidade recebe o mesmo retrato (sem nomes de quem não está no setor).
CREATE FUNCTION public.cap_setup_state_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); perms jsonb;
BEGIN
  perms := private.cap_require(s, 'view');
  RETURN jsonb_build_object(
    'sector_id', s,
    'permissions', perms,
    'configured', EXISTS (SELECT 1 FROM public.cap_machines m WHERE m.sector_id = s AND m.active),
    'settings', (SELECT to_jsonb(c) - 'sector_id' FROM public.cap_settings c WHERE c.sector_id = s),
    'shift_templates', coalesce((SELECT jsonb_agg(to_jsonb(t) - 'sector_id' ORDER BY t.code) FROM public.cap_shift_templates t
      WHERE t.sector_id = s), '[]'::jsonb),
    'machine_types', coalesce((SELECT jsonb_agg(to_jsonb(t) - 'sector_id' ORDER BY t.stage_order, t.name) FROM public.cap_machine_types t
      WHERE t.sector_id = s), '[]'::jsonb),
    -- todas as máquinas ativas das células do setor; as já ligadas ao motor trazem o que sobrescrevem do tipo
    'machines', coalesce((SELECT jsonb_agg(jsonb_build_object('machine_id', pm.id, 'name', pm.name, 'cell_name', btrim(pm.cell_name),
        'unit', private.cap_unit(pm.metric_unit), 'configured', cm.machine_id IS NOT NULL, 'machine_type_id', cm.machine_type_id,
        'rate_per_hour', cm.rate_per_hour, 'crew_required', cm.crew_required, 'shift_codes', cm.shift_codes,
        'active', coalesce(cm.active, false), 'revision', cm.revision) ORDER BY btrim(pm.cell_name), pm.name)
      FROM public.production_machines pm
      LEFT JOIN public.cap_machines cm ON cm.machine_id = pm.id AND cm.sector_id = s
      WHERE pm.active AND private.cap_machine_in_sector(pm.id, s)), '[]'::jsonb),
    'operators', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'registration', o.registration,
        'shift_code', private.cap_shift_code(o.shift)) ORDER BY o.name)
      FROM public.operators o JOIN public.sector_operators so ON so.operator_id = o.id AND so.sector_id = s
      WHERE o.active), '[]'::jsonb),
    'skills', coalesce((SELECT jsonb_agg(to_jsonb(k) - 'sector_id' ORDER BY k.operator_id, k.machine_type_id) FROM public.cap_skills k
      WHERE k.sector_id = s), '[]'::jsonb),
    'staffing', coalesce((SELECT jsonb_agg(to_jsonb(st) - 'sector_id' ORDER BY st.shift_code, st.machine_id, st.valid_from) FROM public.cap_staffing st
      WHERE st.sector_id = s AND (st.valid_until IS NULL OR st.valid_until >= current_date)), '[]'::jsonb),
    'proposal', jsonb_build_object(
      -- horário mais comum dos operadores do setor em cada turno (o líder confere no assistente)
      'shift_templates', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.code, 'starts', x.starts, 'ends', x.ends) ORDER BY x.code)
        FROM (SELECT DISTINCT ON (private.cap_shift_code(o.shift)) private.cap_shift_code(o.shift) AS code,
                to_char(o.shift_start_time, 'HH24:MI') AS starts, to_char(o.shift_end_time, 'HH24:MI') AS ends
              FROM public.operators o JOIN public.sector_operators so ON so.operator_id = o.id AND so.sector_id = s
              WHERE o.active AND private.cap_shift_code(o.shift) IS NOT NULL AND o.shift_start_time IS NOT NULL
                AND o.shift_end_time IS NOT NULL AND o.shift_end_time > o.shift_start_time
                AND o.shift_end_time - o.shift_start_time BETWEEN interval '4 hours' AND interval '12 hours'
              GROUP BY 1, o.shift_start_time, o.shift_end_time
              ORDER BY 1, count(*) DESC, 2) x), '[]'::jsonb),
      -- quem já trabalha em qual máquina, pela fonte mais forte: vínculo principal, vínculo ativo, alocação do RH, máquina principal
      'staffing', coalesce((SELECT jsonb_agg(jsonb_build_object('operator_id', p.operator_id, 'machine_id', p.machine_id,
          'shift_code', p.shift_code, 'source', p.source) ORDER BY p.shift_code, p.machine_id)
        FROM (SELECT DISTINCT ON (src.operator_id, src.shift_code) src.*
              FROM (
                SELECT a.operator_id, a.machine_id, private.cap_shift_code(o.shift) AS shift_code,
                  'operator_machine_assignments' AS source, CASE WHEN a.is_primary THEN 0 ELSE 1 END AS prio
                FROM public.operator_machine_assignments a JOIN public.operators o ON o.id = a.operator_id
                WHERE a.active AND a.valid_from <= now() AND (a.valid_until IS NULL OR a.valid_until > now())
                UNION ALL
                SELECT e.operator_id, h.machine_id, private.cap_shift_code(h.shift), 'hr_allocations', 2
                FROM public.hr_allocations h JOIN public.hr_employees e ON e.id = h.employee_id
                WHERE h.sector_id = s AND h.machine_id IS NOT NULL AND e.operator_id IS NOT NULL
                  AND h.valid_from <= current_date AND (h.valid_until IS NULL OR h.valid_until >= current_date)
                UNION ALL
                SELECT o.id, o.primary_machine_id, private.cap_shift_code(o.shift), 'operators', 3
                FROM public.operators o WHERE o.primary_machine_id IS NOT NULL
              ) src
              JOIN public.operators o ON o.id = src.operator_id AND o.active
              JOIN public.sector_operators so ON so.operator_id = src.operator_id AND so.sector_id = s
              JOIN public.production_machines pm ON pm.id = src.machine_id AND pm.active
              WHERE src.shift_code IS NOT NULL AND private.cap_machine_in_sector(src.machine_id, s)
              ORDER BY src.operator_id, src.shift_code, src.prio) p), '[]'::jsonb)));
END $function$;

CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261211160000', 'release_version', '20261211_capacity_engine_setup_state_v2',
    'schema_ready',
      (SELECT count(*) = 11 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
          AND c.relname = ANY (ARRAY['cap_settings','cap_shift_templates','cap_machine_types','cap_machines','cap_calendar_exceptions',
            'cap_skills','cap_staffing','cap_absences','cap_reallocations','cap_scenarios','cap_daily_snapshot']))
      AND (SELECT count(*) = 6 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_command_v1','cap_setup_v1','cap_board_v1','cap_calendar_v1','cap_simulate_v1',
          'cap_setup_state_v1')));
$function$;

REVOKE ALL ON FUNCTION private.cap_shift_code(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.cap_compute(uuid, date, date, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cap_setup_state_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_capacity_engine_release_state() FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION private.cap_shift_code(text), private.cap_compute(uuid, date, date, jsonb),
      public.cap_setup_state_v1(), public.get_capacity_engine_release_state() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.cap_setup_state_v1(), public.get_capacity_engine_release_state() TO authenticated;
  END IF;
END $grants$;
