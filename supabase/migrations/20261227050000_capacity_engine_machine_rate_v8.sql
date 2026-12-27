-- Motor de capacidade, etapa 8: a capacidade vem da máquina, a meta é só o alvo.
--   Até a etapa 7 o ritmo de cada máquina saía da meta (meta do turno ÷ horas). A capacidade ficava sempre igual à
--   meta e só caía por falta de gente: uma máquina mais lenta que a meta nunca aparecia.
--   1. Ritmo da máquina, nesta ordem: capacidade real do cadastro (Células, máquinas e metas), taxa própria antiga do
--      motor, capacidade nominal (catálogo) e taxa do tipo. Sem nenhuma, fica "sem capacidade", fora da conta.
--   2. A capacidade real não leva desconto de eficiência (já é medida na rotina); as outras levam a do tipo ou do setor.
--   3. A meta continua por posto (repartida como antes) e só serve de comparação: capacidade com a equipe do dia × meta.
-- Reversão: supabase/rollbacks/20261227050000_capacity_engine_machine_rate_v8.sql
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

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
  -- shares_goal: o posto divide a meta da célula. Posto recém-cadastrado, sem meta e sem ninguém, espera a primeira pessoa:
  -- cadastrar um posto não pode diminuir a capacidade da célula. Se nenhum posto da célula tem equipe, todos dividem.
  SELECT q.*, q.in_team OR NOT bool_or(q.in_team) OVER (PARTITION BY q.cell_key, q.unit) AS shares_goal FROM (
  SELECT m.machine_id, pm.name AS machine_name, btrim(pm.cell_name) AS cell_key, mt.id AS machine_type_id, mt.stage_code, mt.stage_order, mt.unit,
    m.rate_per_hour AS own_rate, mt.rate_per_hour AS type_rate,
    coalesce(m.crew_required, mt.crew_required)::integer AS crew, mt.crew_curve, mt.default_efficiency, m.shift_codes,
    coalesce((SELECT c.goal_mode FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id = c.id AND sc.sector_id = p_sector
      WHERE btrim(c.name) = btrim(pm.cell_name) LIMIT 1), 'cell') AS goal_mode,
    EXISTS (SELECT 1 FROM public.cap_staffing s WHERE s.sector_id = p_sector AND s.machine_id = m.machine_id AND s.valid_from <= p_to)
      OR EXISTS (SELECT 1 FROM public.production_machine_goals g WHERE g.machine_id = m.machine_id AND g.date <= p_to AND g.target > 0)
      OR EXISTS (SELECT 1 FROM public.cap_reallocations r WHERE r.sector_id = p_sector AND r.to_machine_id = m.machine_id AND r.work_date BETWEEN p_from AND p_to)
      OR EXISTS (SELECT 1 FROM ev v WHERE v.e->>'type' = 'move' AND (v.e->>'to_machine_id')::uuid = m.machine_id) AS in_team
  FROM public.cap_machines m
  JOIN public.cap_machine_types mt ON mt.id = m.machine_type_id AND mt.active
  JOIN public.production_machines pm ON pm.id = m.machine_id AND pm.active
  WHERE m.sector_id = p_sector AND m.active) q
), machine_goal AS (
  -- cada revisão vale da data dela até a véspera da próxima (mesmo que a unidade mude)
  SELECT d.*, lead(d.date) OVER (PARTITION BY d.machine_id, d.shift_code ORDER BY d.date) AS until
  FROM (SELECT DISTINCT ON (x.machine_id, x.shift_code, x.date) x.* FROM (
      SELECT goal.machine_id, private.cap_shift_code(goal.shift) AS shift_code, goal.date, goal.target,
        goal.capacity, goal.nominal_capacity, private.cap_unit(goal.metric_unit) AS unit, goal.updated_at
      FROM public.production_machine_goals goal
      WHERE goal.date <= p_to AND goal.machine_id IN (SELECT mc.machine_id FROM mach mc)) x
    ORDER BY x.machine_id, x.shift_code, x.date, x.updated_at DESC) d
), cell_goal AS (
  SELECT d.*, min(d.date) OVER (PARTITION BY d.cell_key, d.shift_code ORDER BY d.date
      RANGE BETWEEN interval '1 day' FOLLOWING AND UNBOUNDED FOLLOWING) AS until
  FROM (SELECT DISTINCT ON (x.cell_key, x.shift_code, x.date, x.unit) x.* FROM (
      SELECT btrim(dg.cell_name) AS cell_key, private.cap_shift_code(dg.shift) AS shift_code, dg.date, dg.target,
        private.cap_unit(dg.metric_unit) AS unit, dg.updated_at
      FROM public.production_daily_goals dg
      WHERE dg.date <= p_to AND btrim(dg.cell_name) IN (SELECT mc.cell_key FROM mach mc)) x
    ORDER BY x.cell_key, x.shift_code, x.date, x.unit, x.updated_at DESC) d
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
    g.target, mc.capacity / nullif(t.base_minutes / 60, 0) AS real_rate, mc.nominal_capacity / nullif(t.base_minutes / 60, 0) AS nominal_rate
  FROM timed t
  LEFT JOIN staffed st ON st.work_date = t.work_date AND st.shift_code = t.shift_code AND st.machine_id = t.machine_id
  LEFT JOIN moved mv ON mv.work_date = t.work_date AND mv.shift_code = t.shift_code AND mv.machine_id = t.machine_id
  LEFT JOIN LATERAL (
    -- Capacidade da máquina: a do cadastro vigente no dia (Células, máquinas e metas), no turno e na unidade da etapa.
    -- Gravada por turno; vira ritmo por hora pelas horas produtivas do turno, como a tela de cadastro faz.
    SELECT mg.capacity, mg.nominal_capacity FROM machine_goal mg
    WHERE mg.machine_id = t.machine_id AND mg.shift_code = t.shift_code AND mg.unit = t.unit
      AND t.work_date >= mg.date AND (mg.until IS NULL OR t.work_date < mg.until)
    ORDER BY mg.date DESC LIMIT 1
  ) mc ON true
  LEFT JOIN LATERAL (
    -- Meta de cada posto, só para comparar com a capacidade (não é o ritmo da máquina). Célula com meta própria: vale a
    -- dela, repartida na proporção das metas das máquinas (máquina sem meta entra pela média das outras). Célula "por
    -- máquinas", ou sem meta própria: vale a de cada máquina. Vale a última meta cadastrada até o dia.
    SELECT q.target FROM (
      SELECT x.share AS target, CASE WHEN x.own = x.share THEN 'meta_turno' ELSE 'meta_celula' END AS src, CASE WHEN t.goal_mode = 'machines' THEN 2 ELSE 0 END AS prio
      FROM cell_goal cg
      CROSS JOIN LATERAL (
        SELECT cg.target / count(*) * coalesce(max(mg.target) FILTER (WHERE m2.machine_id = t.machine_id) / avg(mg.target), 1) AS share,
          max(mg.target) FILTER (WHERE m2.machine_id = t.machine_id) AS own
        FROM mach m2
        LEFT JOIN machine_goal mg ON mg.machine_id = m2.machine_id AND mg.shift_code = t.shift_code AND mg.unit = t.unit AND mg.target > 0
          AND t.work_date >= mg.date AND (mg.until IS NULL OR t.work_date < mg.until)
        WHERE m2.cell_key = t.cell_key AND m2.unit = t.unit AND m2.shares_goal AND (m2.shift_codes IS NULL OR t.shift_code = ANY (m2.shift_codes))) x
      WHERE t.shares_goal AND cg.cell_key = t.cell_key AND cg.shift_code = t.shift_code AND cg.unit = t.unit AND cg.target > 0 AND x.share > 0
        AND t.work_date >= cg.date AND (cg.until IS NULL OR t.work_date < cg.until)
      UNION ALL
      SELECT mg.target, 'meta_turno', 1
      FROM machine_goal mg
      WHERE mg.machine_id = t.machine_id AND mg.shift_code = t.shift_code AND mg.unit = t.unit AND mg.target > 0
        AND t.work_date >= mg.date AND (mg.until IS NULL OR t.work_date < mg.until)
    ) q ORDER BY q.prio LIMIT 1
  ) g ON true
), covered AS (
  SELECT m.*,
    CASE WHEN m.m_minutes = 0 THEN 0
      WHEN m.crew_curve IS NOT NULL THEN coalesce((
        SELECT (k->>'fator')::numeric FROM jsonb_array_elements(m.crew_curve) k
        WHERE (k->>'pessoas')::numeric <= round(m.present / m.m_minutes, 2)
        ORDER BY (k->>'pessoas')::numeric DESC LIMIT 1), 0)
      ELSE least(1, m.present / (m.m_minutes * m.crew)) END AS cov,
    -- Ritmo = o que a máquina faz por hora, nunca a meta: capacidade real do cadastro; taxa própria antiga do motor;
    -- capacidade nominal (catálogo); taxa do tipo. Sem nenhuma, a máquina fica sem capacidade e fora da conta.
    CASE WHEN m.shares_goal THEN coalesce(m.real_rate, m.own_rate, m.nominal_rate, m.type_rate) END AS rate,
    CASE WHEN NOT m.shares_goal THEN 'sem_equipe' WHEN m.real_rate IS NOT NULL THEN 'capacidade_real' WHEN m.own_rate IS NOT NULL THEN 'maquina'
      WHEN m.nominal_rate IS NOT NULL THEN 'capacidade_nominal' WHEN m.type_rate IS NOT NULL THEN 'tipo' ELSE 'sem_taxa' END AS rate_src,
    -- A capacidade real já é medida na rotina (troca de chapa, ajustes, pequenas paradas): não leva desconto. Catálogo e
    -- taxas estimadas levam a eficiência do tipo ou do setor.
    CASE WHEN m.real_rate IS NOT NULL THEN 1 ELSE coalesce(m.default_efficiency, (SELECT s.default_efficiency FROM public.cap_settings s WHERE s.sector_id = p_sector), 0.85) END AS eff
  FROM measured m
)
SELECT c.work_date, c.shift_code, c.machine_id, c.machine_name, c.machine_type_id, c.stage_code, c.stage_order, c.unit,
  round(c.m_minutes, 1), c.crew, round(c.present, 1), round(c.cov, 4), round(c.rate, 3), c.rate_src,
  c.eff, CASE WHEN c.real_rate IS NOT NULL AND c.rate_src = 'capacidade_real' THEN 'medida' ELSE 'estimada' END, round(c.rate * c.m_minutes / 60 * c.eff, 1), round(c.rate * c.m_minutes / 60 * c.eff * c.cov, 1), c.target
FROM covered c
ORDER BY c.work_date, c.shift_code, c.stage_order, c.stage_code, c.machine_name;
$function$;

-- ------------------------------------------------------------------ versão
CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261227050000', 'release_version', '20261227_capacity_engine_machine_rate_v8',
    'schema_ready',
      (SELECT count(*) = 12 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
          AND c.relname = ANY (ARRAY['cap_settings','cap_shift_templates','cap_machine_types','cap_machines','cap_calendar_exceptions',
            'cap_skills','cap_staffing','cap_absences','cap_reallocations','cap_scenarios','cap_daily_snapshot','cap_lot_plans']))
      AND (SELECT count(*) = 6 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_command_v1','cap_setup_v1','cap_board_v1','cap_calendar_v1','cap_simulate_v1',
          'cap_setup_state_v1'))
      AND (SELECT count(*) = 3 FROM pg_trigger t WHERE t.tgname = 'cap_sync_absence' AND NOT t.tgisinternal)
      AND (SELECT count(*) = 3 FROM pg_trigger t WHERE t.tgname IN ('cap_mirror_staffing','cap_sync_assignment','cap_operator_inactive')
        AND NOT t.tgisinternal)
      AND (SELECT count(*) = 4 FROM pg_trigger t WHERE t.tgname IN ('cap_shift_hours_push','cap_cell_hours_guard','cap_cell_hours_link','cap_link_machine')
        AND NOT t.tgisinternal)
      AND (SELECT count(*) = 8 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_board_v2','cap_board_suggestions_v1','cap_lot_pieces_v1','cap_lot_plan_save_v1','cap_lot_scope_save_v1','cap_lot_forecast_v1','cap_lot_plans_v1','cap_shift_plan_v1')));
$function$;
NOTIFY pgrst, 'reload schema';
