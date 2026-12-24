-- Volta à etapa 5: capacidade sem lotes. Tipos (Marcenaria), habilidades e escala gravados ficam; os planos de lote saem.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
DROP FUNCTION IF EXISTS public.cap_board_v2(date,text,uuid[]), public.cap_board_suggestions_v1(date,text,uuid[]), public.cap_lot_forecast_v1(date,integer,uuid[]), public.cap_lot_pieces_v1(uuid), public.cap_lot_plan_save_v1(uuid,jsonb),
  public.cap_lot_plans_v1(uuid[]), public.cap_lot_scope_save_v1(text,uuid[],jsonb);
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
    -- 1º meta da máquina; 2º meta da célula no turno, dividida entre as máquinas da célula que rodam nele.
    -- Vale a última meta cadastrada até o dia (a mesma vigência das telas de metas), não só a do próprio dia.
    SELECT q.target, q.target / nullif(t.base_minutes / 60, 0) AS target_rate, q.src FROM (
      SELECT mg.target, 'meta_turno' AS src, 0 AS prio
      FROM machine_goal mg
      WHERE mg.machine_id = t.machine_id AND mg.shift_code = t.shift_code AND mg.unit = t.unit AND mg.target > 0
        AND t.work_date >= mg.date AND (mg.until IS NULL OR t.work_date < mg.until)
      UNION ALL
      SELECT cg.target / n.machines, 'meta_celula', 1
      FROM cell_goal cg
      CROSS JOIN LATERAL (
        SELECT count(*)::numeric AS machines FROM mach m2
        WHERE m2.cell_key = t.cell_key AND m2.unit = t.unit AND (m2.shift_codes IS NULL OR t.shift_code = ANY (m2.shift_codes))) n
      WHERE cg.cell_key = t.cell_key AND cg.shift_code = t.shift_code AND cg.unit = t.unit AND cg.target > 0 AND n.machines > 0
        AND t.work_date >= cg.date AND (cg.until IS NULL OR t.work_date < cg.until)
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
  SELECT c.work_date, c.shift_code, c.stage_code, min(c.stage_order) AS stage_order, min(c.unit) AS unit,
    sum(c.available_capacity) AS available, sum(c.nominal_capacity) AS nominal, sum(c.target) AS target,
    count(*) AS machines, bool_or(c.rate_source = 'sem_taxa') AS missing_rate,
    greatest(0.0001, coalesce((p_fractions->>c.stage_code)::numeric, 1)) AS fraction
  FROM private.cap_compute(p_sector, p_from, p_to, p_events) c
  GROUP BY 1, 2, 3
), un AS (
  -- a linha é medida em peças; sem nenhuma etapa em peças, na unidade da última etapa
  SELECT st.work_date, st.shift_code, CASE WHEN bool_or(st.unit = 'pecas') THEN 'pecas'
    ELSE (array_agg(st.unit ORDER BY st.stage_order DESC, st.stage_code DESC))[1] END AS line_unit
  FROM st GROUP BY 1, 2
), eq AS (
  SELECT st.*, st.available / st.fraction AS line_equivalent, st.unit = un.line_unit AS comparable
  FROM st JOIN un USING (work_date, shift_code)
)
SELECT e.work_date, e.shift_code,
  jsonb_agg(jsonb_build_object('stage_code', e.stage_code, 'available', round(e.available, 1), 'nominal', round(e.nominal, 1),
    'target', e.target, 'machines', e.machines, 'fraction', e.fraction, 'line_equivalent', round(e.line_equivalent, 1),
    'missing_rate', e.missing_rate, 'unit', e.unit, 'comparable', e.comparable) ORDER BY e.stage_order, e.stage_code),
  (array_agg(e.stage_code ORDER BY e.line_equivalent ASC NULLS FIRST, e.stage_order) FILTER (WHERE e.comparable))[1],
  round(min(e.line_equivalent) FILTER (WHERE e.comparable), 1)
FROM eq e GROUP BY 1, 2 ORDER BY 1, 2;
$function$;

CREATE OR REPLACE FUNCTION private.cap_stage_for_cell(p_cell text)
RETURNS TABLE (stage_code text, stage_order smallint) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE WHEN n.k ~ 'corte|seccion|nesting' THEN 'corte' WHEN n.k ~ 'bordo|borda|colad|colagem' THEN 'colagem' WHEN n.k ~ 'fura' THEN 'furacao'
      WHEN n.k ~ 'usinag|cnc' THEN 'usinagem' WHEN n.k ~ 'separa' THEN 'separacao' WHEN n.k ~ 'embala' THEN 'embalagem'
      WHEN length(n.slug) >= 2 THEN n.slug ELSE 'etapa' END,
    (CASE WHEN n.k ~ 'corte|seccion|nesting' THEN 1 WHEN n.k ~ 'bordo|borda|colad|colagem' THEN 2 WHEN n.k ~ 'fura' THEN 3
      WHEN n.k ~ 'usinag|cnc' THEN 4 WHEN n.k ~ 'separa' THEN 5 WHEN n.k ~ '^montagem' THEN 6 WHEN n.k ~ 'embala' THEN 7 END)::smallint
  FROM (SELECT x.k, left(btrim(regexp_replace(x.k, '[^a-z]+', '_', 'g'), '_'), 40) AS slug
    FROM (SELECT lower(translate(btrim(coalesce(p_cell, '')), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc')) AS k) x) n;
$function$;

CREATE OR REPLACE FUNCTION private.cap_type_for_cell(p_sector uuid, p_cell text, p_unit text, p_machine uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE found_id uuid; st record; new_order smallint;
BEGIN
  SELECT m.machine_type_id INTO found_id FROM public.cap_machines m
    JOIN public.production_machines pm ON pm.id = m.machine_id AND pm.active
    JOIN public.cap_machine_types t ON t.id = m.machine_type_id AND t.active
    WHERE m.sector_id = p_sector AND m.active AND m.machine_id <> p_machine AND btrim(pm.cell_name) = btrim(p_cell)
    GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1;
  IF found_id IS NOT NULL THEN RETURN found_id; END IF;
  SELECT * INTO st FROM private.cap_stage_for_cell(p_cell);
  SELECT t.id INTO found_id FROM public.cap_machine_types t
    WHERE t.sector_id = p_sector AND (lower(btrim(t.name)) = lower(btrim(p_cell)) OR t.stage_code = st.stage_code)
    ORDER BY (lower(btrim(t.name)) = lower(btrim(p_cell))) DESC, t.active DESC, t.stage_order LIMIT 1;
  IF found_id IS NOT NULL THEN
    UPDATE public.cap_machine_types t SET active = true, revision = t.revision + 1, updated_at = now() WHERE t.id = found_id AND NOT t.active;
    RETURN found_id;
  END IF;
  new_order := coalesce(st.stage_order, (SELECT coalesce(max(t.stage_order), 0) + 1 FROM public.cap_machine_types t WHERE t.sector_id = p_sector));
  -- lugar ocupado por outra etapa: abre espaço, sem mudar a ordem entre as que já existem
  IF EXISTS (SELECT 1 FROM public.cap_machine_types t WHERE t.sector_id = p_sector AND t.stage_order = new_order) THEN
    UPDATE public.cap_machine_types t SET stage_order = t.stage_order + 1, revision = t.revision + 1, updated_at = now()
    WHERE t.sector_id = p_sector AND t.stage_order >= new_order;
  END IF;
  INSERT INTO public.cap_machine_types(sector_id, name, stage_code, stage_order, unit, created_by)
  VALUES (p_sector, left(btrim(regexp_replace(p_cell, '\s+', ' ', 'g')), 60), st.stage_code, new_order,
    coalesce(private.cap_unit(p_unit), 'pecas'), auth.uid())
  RETURNING id INTO found_id;
  RETURN found_id;
END $function$;

CREATE OR REPLACE FUNCTION private.cap_link_machine_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE target uuid; type_id uuid; before_row jsonb; after_row jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF btrim(regexp_replace(NEW.cell_name, '\s+', ' ', 'g')) IS NOT DISTINCT FROM btrim(regexp_replace(OLD.cell_name, '\s+', ' ', 'g'))
      -- célula renomeada (o nome antigo não existe mais): a máquina não mudou de lugar
      OR NOT EXISTS (SELECT 1 FROM public.cells c WHERE btrim(regexp_replace(c.name, '\s+', ' ', 'g')) = btrim(regexp_replace(OLD.cell_name, '\s+', ' ', 'g')))
    THEN RETURN NULL; END IF;
    SELECT to_jsonb(m) INTO before_row FROM public.cap_machines m WHERE m.machine_id = NEW.id;
    IF before_row IS NULL THEN RETURN NULL; END IF;
  ELSIF NOT NEW.active THEN RETURN NULL;
  END IF;
  SELECT sc.sector_id INTO target FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id = c.id
    WHERE btrim(regexp_replace(c.name, '\s+', ' ', 'g')) = btrim(regexp_replace(NEW.cell_name, '\s+', ' ', 'g')) LIMIT 1;
  IF target IS NULL OR NOT EXISTS (SELECT 1 FROM public.cap_machines m WHERE m.sector_id = target AND m.active) THEN RETURN NULL; END IF;
  type_id := private.cap_type_for_cell(target, NEW.cell_name, NEW.metric_unit, NEW.id);
  IF before_row IS NULL THEN
    INSERT INTO public.cap_machines AS m (machine_id, sector_id, machine_type_id, created_by) VALUES (NEW.id, target, type_id, auth.uid())
    ON CONFLICT (machine_id) DO NOTHING RETURNING to_jsonb(m) INTO after_row;
  ELSE
    UPDATE public.cap_machines m SET machine_type_id = type_id, sector_id = target, revision = m.revision + 1, updated_at = now()
    WHERE m.machine_id = NEW.id AND (m.machine_type_id <> type_id OR m.sector_id <> target) RETURNING to_jsonb(m) INTO after_row;
  END IF;
  IF after_row IS NOT NULL THEN
    INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, before, after)
    VALUES (target, 'machine', NEW.id::text, 'save', (after_row->>'revision')::integer, auth.uid(), before_row, after_row);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cap: máquina % não entrou no cálculo da capacidade: %', NEW.id, SQLERRM;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261224070000', 'release_version', '20261224_capacity_engine_single_source_v5',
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
        AND NOT t.tgisinternal)
      AND (SELECT count(*) = 4 FROM pg_trigger t WHERE t.tgname IN ('cap_shift_hours_push','cap_cell_hours_guard','cap_cell_hours_link','cap_link_machine')
        AND NOT t.tgisinternal));
$function$;

DROP FUNCTION IF EXISTS private.cap_lot_list(uuid,uuid[]), private.cap_lot_fractions(uuid,uuid[]), private.cap_lot_scope(uuid,uuid[]), private.cap_lot_route_pending(uuid),
  private.cap_lot_route_load(uuid), private.cap_route_key(text), private.cap_carry_skills(uuid,uuid,uuid), private.cap_stage_type(uuid,text,text);
DROP TABLE IF EXISTS public.cap_lot_plans;
ALTER TABLE public.cap_settings DROP COLUMN IF EXISTS lot_mode, DROP COLUMN IF EXISTS lot_batches, DROP COLUMN IF EXISTS cut_settings;
NOTIFY pgrst, 'reload schema';
