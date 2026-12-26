-- Motor de capacidade, etapa 7: impacto real e plano do turno; cadastro de posto que não duplica.
--   1. Posto novo, sem meta e sem ninguém, não divide a meta da célula até receber a primeira pessoa ou meta própria.
--      Antes, cadastrar um posto numa célula de duas máquinas derrubava a capacidade dela em um terço.
--   2. Etapa sem meta na unidade dela não aparece mais como gargalo (a linha já não contava com ela).
--   3. cap_shift_plan_v1: quem está escalado, ausente ou já remanejado no turno, para a tela montar o plano e desfazer.
--   4. A mesma pessoa não pode ser remanejada além dos minutos do turno, contando a hora extra do dia.
--   5. Máquina com o mesmo nome na mesma célula é recusada em português, mesmo com maiúscula, acento ou espaço diferente.
-- Reversão: supabase/rollbacks/20261226120000_capacity_shift_plan_v7.sql
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

-- ------------------------------------------------------------------ 1 e 2. cálculo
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
    coalesce(m.rate_per_hour, mt.rate_per_hour) AS fallback_rate,
    CASE WHEN m.rate_per_hour IS NOT NULL THEN 'maquina' WHEN mt.rate_per_hour IS NOT NULL THEN 'tipo' END AS fallback_source,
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
        private.cap_unit(goal.metric_unit) AS unit, goal.updated_at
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
    g.target, g.target_rate, g.src AS goal_src
  FROM timed t
  LEFT JOIN staffed st ON st.work_date = t.work_date AND st.shift_code = t.shift_code AND st.machine_id = t.machine_id
  LEFT JOIN moved mv ON mv.work_date = t.work_date AND mv.shift_code = t.shift_code AND mv.machine_id = t.machine_id
  LEFT JOIN LATERAL (
    -- A meta cadastrada manda. Célula com meta própria: vale a dela, repartida na proporção das metas das máquinas
    -- (máquina sem meta entra pela média das outras). Célula "por máquinas", ou sem meta própria: vale a de cada máquina.
    -- Vale a última meta cadastrada até o dia (a mesma vigência das telas de metas), não só a do próprio dia.
    SELECT q.target, q.target / nullif(t.base_minutes / 60, 0) AS target_rate, q.src FROM (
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
    CASE WHEN m.shares_goal THEN coalesce(m.target_rate, m.fallback_rate) END AS rate,
    CASE WHEN NOT m.shares_goal THEN 'sem_equipe' WHEN m.target_rate IS NOT NULL THEN m.goal_src ELSE coalesce(m.fallback_source, 'sem_taxa') END AS rate_src,
    -- a meta já é o que o posto entrega com a equipe completa: a eficiência só desconta a taxa de catálogo
    CASE WHEN m.target_rate IS NOT NULL THEN 1 ELSE coalesce(m.default_efficiency, (SELECT s.default_efficiency FROM public.cap_settings s WHERE s.sector_id = p_sector), 0.85) END AS eff
  FROM measured m
)
SELECT c.work_date, c.shift_code, c.machine_id, c.machine_name, c.machine_type_id, c.stage_code, c.stage_order, c.unit,
  round(c.m_minutes, 1), c.crew, round(c.present, 1), round(c.cov, 4), round(c.rate, 3), c.rate_src,
  c.eff, CASE WHEN c.target_rate IS NOT NULL THEN 'meta' ELSE 'estimada' END, round(c.rate * c.m_minutes / 60 * c.eff, 1), round(c.rate * c.m_minutes / 60 * c.eff * c.cov, 1), c.target
FROM covered c
ORDER BY c.work_date, c.shift_code, c.stage_order, c.stage_code, c.machine_name;
$function$;

CREATE OR REPLACE FUNCTION private.cap_line(p_sector uuid, p_from date, p_to date, p_events jsonb DEFAULT '[]', p_fractions jsonb DEFAULT NULL)
RETURNS TABLE (work_date date, shift_code text, stages jsonb, bottleneck text, line_capacity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
WITH fr AS MATERIALIZED (
  SELECT coalesce(p_fractions, private.cap_lot_fractions(p_sector)) AS f
), st AS (
  SELECT c.work_date, c.shift_code, c.stage_code, min(c.stage_order) AS stage_order, min(c.unit) AS unit,
    sum(c.available_capacity) AS available, sum(c.nominal_capacity) AS nominal, sum(c.target) AS target,
    count(*) AS machines, bool_or(c.rate_source = 'sem_taxa') AS missing_rate
  FROM private.cap_compute(p_sector, p_from, p_to, p_events) c
  GROUP BY 1, 2, 3
), un AS (
  -- sem lotes, a linha é medida em peças; sem nenhuma etapa em peças, na unidade da última etapa
  SELECT st.work_date, st.shift_code, CASE WHEN bool_or(st.unit = 'pecas') THEN 'pecas'
    ELSE (array_agg(st.unit ORDER BY st.stage_order DESC, st.stage_code DESC))[1] END AS line_unit
  FROM st GROUP BY 1, 2
), pr AS (
  SELECT st.*, fr.f <> '{}'::jsonb AS by_lot, (fr.f->>st.stage_code)::numeric AS per_piece, st.unit = un.line_unit AS same_unit
  FROM st JOIN un USING (work_date, shift_code) CROSS JOIN fr
), eq AS (
  SELECT pr.*, greatest(0.000001, coalesce(pr.per_piece, 1)) AS fraction, pr.available / greatest(0.000001, coalesce(pr.per_piece, 1)) AS line_equivalent,
    CASE WHEN pr.per_piece IS NOT NULL THEN pr.per_piece > 0 ELSE pr.same_unit AND NOT pr.by_lot END AS comparable
  FROM pr
)
SELECT e.work_date, e.shift_code,
  jsonb_agg(jsonb_build_object('stage_code', e.stage_code, 'available', round(e.available, 1), 'nominal', round(e.nominal, 1),
    'target', e.target, 'machines', e.machines, 'fraction', e.fraction, 'per_piece', e.per_piece, 'line_equivalent', round(e.line_equivalent, 1),
    'missing_rate', e.missing_rate, 'unit', e.unit, 'comparable', e.comparable) ORDER BY e.stage_order, e.stage_code),
  -- etapa sem meta não é gargalo: não há número para comparar, e ela já fica fora de line_capacity
  (array_agg(e.stage_code ORDER BY e.line_equivalent ASC NULLS LAST, e.stage_order) FILTER (WHERE e.comparable))[1],
  round(min(e.line_equivalent) FILTER (WHERE e.comparable), 1)
FROM eq e GROUP BY 1, 2 ORDER BY 1, 2;
$function$;

-- ------------------------------------------------------------------ 3. dados do plano do turno
CREATE FUNCTION public.cap_shift_plan_v1(p_date date, p_shift_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector();
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF p_date IS NULL OR p_shift_code !~ '^T[1-3]$' THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  RETURN jsonb_build_object('date', p_date, 'shift_code', p_shift_code,
    'staffing', coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'revision', st.revision, 'operator_id', st.operator_id,
        'machine_id', st.machine_id, 'fraction', st.fraction) ORDER BY st.machine_id, st.operator_id)
      FROM public.cap_staffing st JOIN public.operators o ON o.id = st.operator_id AND o.active
      WHERE st.sector_id = s AND st.shift_code = p_shift_code AND st.valid_from <= p_date
        AND (st.valid_until IS NULL OR st.valid_until >= p_date)), '[]'::jsonb),
    -- só a pessoa, sem o tipo da ausência
    'absent', coalesce((SELECT jsonb_agg(DISTINCT a.operator_id) FROM public.cap_absences a
      JOIN private.cap_shift_windows(s, p_date, p_date) w ON w.shift_code = p_shift_code AND a.period && tstzrange(w.starts_at, w.ends_at)
      WHERE a.sector_id = s AND a.status = 'confirmada'), '[]'::jsonb),
    'moves', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'revision', r.revision, 'operator_id', r.operator_id, 'operator_name', o.name,
        'from_machine_id', r.from_machine_id, 'from_machine_name', f.name, 'to_machine_id', r.to_machine_id, 'to_machine_name', d.name,
        'minutes', r.minutes) ORDER BY r.created_at, r.id)
      FROM public.cap_reallocations r JOIN public.operators o ON o.id = r.operator_id
      JOIN public.production_machines d ON d.id = r.to_machine_id LEFT JOIN public.production_machines f ON f.id = r.from_machine_id
      WHERE r.sector_id = s AND r.work_date = p_date AND r.shift_code = p_shift_code), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.cap_shift_plan_v1(date, text) FROM PUBLIC;
DO $grants$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON FUNCTION public.cap_shift_plan_v1(date, text) FROM anon; END IF;
  GRANT EXECUTE ON FUNCTION public.cap_shift_plan_v1(date, text) TO authenticated;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN GRANT EXECUTE ON FUNCTION public.cap_shift_plan_v1(date, text) TO service_role; END IF;
END $grants$;

-- ------------------------------------------------------------------ 4. uma pessoa, um turno
CREATE FUNCTION private.cap_reallocation_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE available numeric; used numeric;
BEGIN
  -- o turno mais a hora extra do dia: a do setor e a maior entre as duas máquinas da troca
  SELECT greatest(0, w.window_minutes - w.break_minutes) + coalesce((SELECT sum(e.minutes_delta) FROM public.cap_calendar_exceptions e
        WHERE e.sector_id = NEW.sector_id AND e.work_date = NEW.work_date AND e.kind = 'hora_extra' AND (e.shift_code IS NULL OR e.shift_code = NEW.shift_code) AND e.machine_id IS NULL), 0)
      + coalesce((SELECT max(x.extra) FROM (SELECT sum(e.minutes_delta) AS extra FROM public.cap_calendar_exceptions e
        WHERE e.sector_id = NEW.sector_id AND e.work_date = NEW.work_date AND e.kind = 'hora_extra' AND (e.shift_code IS NULL OR e.shift_code = NEW.shift_code)
          AND e.machine_id IN (NEW.from_machine_id, NEW.to_machine_id) GROUP BY e.machine_id) x), 0)
    INTO available FROM private.cap_shift_windows(NEW.sector_id, NEW.work_date, NEW.work_date) w WHERE w.shift_code = NEW.shift_code LIMIT 1;
  IF available IS NULL THEN RETURN NEW; END IF;
  SELECT coalesce(sum(r.minutes), 0) INTO used FROM public.cap_reallocations r
    WHERE r.sector_id = NEW.sector_id AND r.work_date = NEW.work_date AND r.shift_code = NEW.shift_code AND r.operator_id = NEW.operator_id AND r.id <> NEW.id;
  -- um minuto de folga por arredondamento
  IF NEW.minutes > available + 1 THEN RAISE EXCEPTION 'CAP_MOVE_TOO_LONG'; END IF;
  IF used + NEW.minutes > available + 1 THEN RAISE EXCEPTION 'CAP_ALREADY_MOVED'; END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION private.cap_reallocation_guard() FROM PUBLIC;
CREATE TRIGGER cap_reallocation_guard BEFORE INSERT OR UPDATE ON public.cap_reallocations FOR EACH ROW EXECUTE FUNCTION private.cap_reallocation_guard();

-- ------------------------------------------------------------------ 5. nome da máquina
CREATE FUNCTION private.production_machine_key_v1(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT lower(translate(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'));
$function$;
REVOKE ALL ON FUNCTION private.production_machine_key_v1(text) FROM PUBLIC;

CREATE FUNCTION private.production_machine_name_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE same record; key text;
BEGIN
  NEW.name := btrim(regexp_replace(NEW.name, '\s+', ' ', 'g'));
  key := private.production_machine_key_v1(NEW.cell_name) || '/' || private.production_machine_key_v1(NEW.name);
  -- Repetição antiga continua editável: só confere quando o nome ou a célula mudam de fato.
  IF TG_OP = 'UPDATE' AND key = private.production_machine_key_v1(OLD.cell_name) || '/' || private.production_machine_key_v1(OLD.name) THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('production-machine/' || key, 0));
  SELECT m.name, btrim(m.cell_name) AS cell_name, m.active INTO same FROM public.production_machines m
    WHERE m.id IS DISTINCT FROM NEW.id AND private.production_machine_key_v1(m.cell_name) || '/' || private.production_machine_key_v1(m.name) = key LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION '% já está cadastrada em %.%', same.name, same.cell_name, CASE WHEN same.active THEN '' ELSE ' Está fora de uso: abra o cadastro dela e ponha em uso.' END
      USING ERRCODE = '23505', HINT = 'MACHINE_NAME_TAKEN';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION private.production_machine_name_guard_v1() FROM PUBLIC;
CREATE TRIGGER production_machine_name_guard_v1 BEFORE INSERT OR UPDATE OF name, cell_name ON public.production_machines
  FOR EACH ROW EXECUTE FUNCTION private.production_machine_name_guard_v1();

-- ------------------------------------------------------------------ versão
CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261226120000', 'release_version', '20261226_capacity_shift_plan_v7',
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
