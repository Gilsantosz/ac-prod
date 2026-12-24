-- Motor de capacidade, etapa 5: a Capacidade vira a fonte única de jornada e fala com Células, máquinas e metas.
--   Antes havia dois cadastros de horas que nunca se falavam: cap_shift_templates (Capacidade) e cells.shift_hours
--   (Células). Quem mudava um não mudava o outro, e a máquina calculava a meta do turno com as horas erradas.
--   1. Horas: private.cap_push_shift_hours grava o tempo produtivo de cada turno (fim - início - pausas) nas células do
--      setor a cada mudança em cap_shift_templates. Turno inativo vale 0 h. Célula nova já nasce com as horas do setor,
--      e nenhuma tela consegue gravar horas diferentes (private.cap_cell_hours_guard). Setor sem capacidade configurada
--      continua com as horas digitadas na célula.
--   2. Metas por máquina: quando as horas mudam, capacidade nominal e real (valores por hora) e as metas lançadas por
--      hora acompanham, numa revisão com data de hoje. Meta lançada por turno (target_basis = 'shift') fica como está.
--   3. private.cap_compute usa a meta vigente (última revisão até o dia), como as telas de metas; antes só enxergava a
--      meta com a data exata e a máquina voltava a "sem taxa" no dia seguinte.
--   4. private.cap_line só compara etapas na mesma unidade: 150 chapas não são 150 peças. As outras continuam na lista.
--   5. Máquina ou posto novo entra no cálculo da Capacidade sozinho, no tipo da célula; mudou de célula, muda de tipo.
--   6. public.get_capacity_shift_clock_v1: horário dos turnos do setor para o relógio das outras telas (Painel, Central, apontamentos).
-- Reversão: supabase/rollbacks/20261224070000_capacity_engine_single_source_v5.sql (as horas e metas gravadas ficam).
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

-- Meta por hora (acompanha a jornada) ou por turno (compromisso fixo, como a meta da célula).
ALTER TABLE public.production_machine_goals ADD COLUMN IF NOT EXISTS target_basis text NOT NULL DEFAULT 'shift';
ALTER TABLE public.production_machine_goals DROP CONSTRAINT IF EXISTS production_machine_goals_target_basis_check;
ALTER TABLE public.production_machine_goals ADD CONSTRAINT production_machine_goals_target_basis_check CHECK (target_basis IN ('hour','shift'));
COMMENT ON COLUMN public.production_machine_goals.target_basis IS 'hour = meta lançada por hora, acompanha as horas do turno; shift = meta fixa do turno.';

-- ------------------------------------------------------------------ 1. horas dos turnos
-- {"source":"capacidade","shift1":7.75,"shift2":7.75,"shift3":0,"base":{"shift1":7.75,"shift2":7.75,"shift3":7.75}}
-- "base" guarda o tempo produtivo mesmo do turno inativo: é a régua das metas por hora quando ele voltar.
CREATE FUNCTION private.cap_shift_hours(p_sector uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  WITH t AS (
    SELECT s.code, s.active, trim_scale(round(greatest(0,
      extract(epoch FROM (s.ends - s.starts + CASE WHEN s.ends <= s.starts THEN interval '1 day' ELSE interval '0' END)) / 60
      - (SELECT coalesce(sum(greatest(0, (b->>'minutes')::numeric)), 0) FROM jsonb_array_elements(s.breaks) b)) / 60, 4)) AS hours
    FROM public.cap_shift_templates s WHERE s.sector_id = p_sector)
  SELECT CASE WHEN bool_or(t.active) THEN jsonb_build_object('source', 'capacidade',
    'shift1', coalesce(max(t.hours) FILTER (WHERE t.code = 'T1' AND t.active), 0),
    'shift2', coalesce(max(t.hours) FILTER (WHERE t.code = 'T2' AND t.active), 0),
    'shift3', coalesce(max(t.hours) FILTER (WHERE t.code = 'T3' AND t.active), 0),
    'base', jsonb_object_agg('shift' || substr(t.code, 2), t.hours)) END
  FROM t;
$function$;

-- A régua de um turno sem cadastro na Capacidade (ou ainda não gravado nela) continua sendo a que a célula já tinha.
CREATE FUNCTION private.cap_merge_shift_hours(p_old jsonb, p_new jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT p_new || jsonb_build_object('base', coalesce(p_old->'base', jsonb_strip_nulls(jsonb_build_object(
    'shift1', p_old->'shift1', 'shift2', p_old->'shift2', 'shift3', p_old->'shift3'))) || (p_new->'base'));
$function$;

-- Meta e capacidade por hora × horas novas, numa revisão de hoje. As revisões antigas ficam como histórico.
CREATE FUNCTION private.cap_rescale_machine_goals(p_cell text, p_old jsonb, p_new jsonb, p_today date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE g record; k text; old_hours numeric; new_hours numeric; ratio numeric; changed integer := 0;
BEGIN
  FOR g IN
    SELECT x.* FROM (
      SELECT DISTINCT ON (goal.machine_id, private.cap_shift_code(goal.shift)) goal.*
      FROM public.production_machine_goals goal JOIN public.production_machines pm ON pm.id = goal.machine_id
      WHERE goal.date <= p_today AND btrim(regexp_replace(pm.cell_name, '\s+', ' ', 'g')) = btrim(regexp_replace(p_cell, '\s+', ' ', 'g'))
      ORDER BY goal.machine_id, private.cap_shift_code(goal.shift), goal.date DESC, goal.updated_at DESC) x
    WHERE x.target_basis = 'hour' OR x.capacity IS NOT NULL OR x.nominal_capacity IS NOT NULL
    ORDER BY x.machine_id, x.shift
  LOOP
    k := 'shift' || substr(private.cap_shift_code(g.shift), 2);
    old_hours := coalesce(nullif(p_old->'base'->>k, ''), nullif(p_old->>k, ''))::numeric;
    new_hours := (p_new->'base'->>k)::numeric;
    IF old_hours IS NULL OR new_hours IS NULL OR old_hours <= 0 OR new_hours <= 0 OR old_hours = new_hours THEN CONTINUE; END IF;
    ratio := new_hours / old_hours;
    INSERT INTO public.production_machine_goals AS m (date, shift, machine_id, cell_name, metric_unit, target, capacity, nominal_capacity, target_basis)
    VALUES (p_today, g.shift, g.machine_id, g.cell_name, g.metric_unit,
      CASE g.target_basis WHEN 'hour' THEN round(g.target * ratio, 2) ELSE g.target END,
      CASE WHEN g.capacity IS NOT NULL THEN greatest(0.01, round(g.capacity * ratio, 2)) END,
      CASE WHEN g.nominal_capacity IS NOT NULL THEN greatest(0.01, round(g.nominal_capacity * ratio, 2)) END, g.target_basis)
    ON CONFLICT (date, shift, machine_id, metric_unit) DO UPDATE SET target = excluded.target, capacity = excluded.capacity,
      nominal_capacity = excluded.nominal_capacity, target_basis = excluded.target_basis;
    changed := changed + 1;
  END LOOP;
  RETURN changed;
END $function$;

CREATE FUNCTION private.cap_push_shift_hours(p_sector uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE hours jsonb := private.cap_shift_hours(p_sector); c record; merged jsonb; changed integer := 0;
BEGIN
  IF hours IS NULL THEN RETURN 0; END IF;
  FOR c IN SELECT x.id, x.name, x.shift_hours FROM public.cells x JOIN public.sector_cells sc ON sc.cell_id = x.id AND sc.sector_id = p_sector
    WHERE x.shift_hours IS DISTINCT FROM private.cap_merge_shift_hours(x.shift_hours, hours) ORDER BY x.id FOR UPDATE OF x
  LOOP
    merged := private.cap_merge_shift_hours(c.shift_hours, hours);
    UPDATE public.cells x SET shift_hours = merged WHERE x.id = c.id;
    PERFORM private.cap_rescale_machine_goals(c.name, c.shift_hours, merged, private.cap_sector_today(p_sector));
    changed := changed + 1;
  END LOOP;
  RETURN changed;
END $function$;

CREATE FUNCTION private.cap_shift_hours_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
BEGIN
  PERFORM private.cap_push_shift_hours(CASE WHEN TG_OP = 'DELETE' THEN OLD.sector_id ELSE NEW.sector_id END);
  RETURN NULL;
END $function$;
CREATE TRIGGER cap_shift_hours_push AFTER INSERT OR DELETE OR UPDATE OF starts, ends, breaks, active ON public.cap_shift_templates
  FOR EACH ROW EXECUTE FUNCTION private.cap_shift_hours_trigger();

-- Quem editar a célula em qualquer tela grava sempre as horas da Capacidade do setor dela.
CREATE FUNCTION private.cap_cell_hours_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
BEGIN
  NEW.shift_hours := coalesce((SELECT private.cap_merge_shift_hours(OLD.shift_hours, private.cap_shift_hours(sc.sector_id))
    FROM public.sector_cells sc WHERE sc.cell_id = NEW.id LIMIT 1), NEW.shift_hours);
  RETURN NEW;
END $function$;
CREATE TRIGGER cap_cell_hours_guard BEFORE UPDATE OF shift_hours ON public.cells
  FOR EACH ROW EXECUTE FUNCTION private.cap_cell_hours_guard();

-- Célula ligada a um setor (nova ou transferida) assume as horas dele.
CREATE FUNCTION private.cap_cell_hours_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
BEGIN
  IF private.cap_shift_hours(NEW.sector_id) IS NOT NULL THEN PERFORM private.cap_push_shift_hours(NEW.sector_id);
  ELSE UPDATE public.cells c SET shift_hours = c.shift_hours - 'source' - 'base' WHERE c.id = NEW.cell_id AND c.shift_hours ? 'source';
  END IF;
  RETURN NULL;
END $function$;
CREATE TRIGGER cap_cell_hours_link AFTER INSERT OR UPDATE OF sector_id, cell_id ON public.sector_cells
  FOR EACH ROW EXECUTE FUNCTION private.cap_cell_hours_link();

-- ------------------------------------------------------------------ 2. máquina ou posto novo entra no cálculo
-- Etapa da célula: a mesma lista do assistente (KNOWN_STAGES em src/lib/capacityEngineService.js); fora dela, o nome da célula.
-- A montagem de módulo fica entre a separação e a embalagem.
CREATE FUNCTION private.cap_stage_for_cell(p_cell text)
RETURNS TABLE (stage_code text, stage_order smallint) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE WHEN n.k ~ 'corte|seccion|nesting' THEN 'corte' WHEN n.k ~ 'bordo|borda|colad|colagem' THEN 'colagem' WHEN n.k ~ 'fura' THEN 'furacao'
      WHEN n.k ~ 'usinag|cnc' THEN 'usinagem' WHEN n.k ~ 'separa' THEN 'separacao' WHEN n.k ~ 'embala' THEN 'embalagem'
      WHEN length(n.slug) >= 2 THEN n.slug ELSE 'etapa' END,
    (CASE WHEN n.k ~ 'corte|seccion|nesting' THEN 1 WHEN n.k ~ 'bordo|borda|colad|colagem' THEN 2 WHEN n.k ~ 'fura' THEN 3
      WHEN n.k ~ 'usinag|cnc' THEN 4 WHEN n.k ~ 'separa' THEN 5 WHEN n.k ~ '^montagem' THEN 6 WHEN n.k ~ 'embala' THEN 7 END)::smallint
  FROM (SELECT x.k, left(btrim(regexp_replace(x.k, '[^a-z]+', '_', 'g'), '_'), 40) AS slug
    FROM (SELECT lower(translate(btrim(coalesce(p_cell, '')), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc')) AS k) x) n;
$function$;

-- Tipo da célula: o mais usado pelas outras máquinas dela; senão o da mesma etapa ou nome; senão um novo com o nome da célula.
CREATE FUNCTION private.cap_type_for_cell(p_sector uuid, p_cell text, p_unit text, p_machine uuid)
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

-- Só age em setor com a Capacidade configurada. Máquina que o líder tirou do cálculo continua fora. Nunca bloqueia o cadastro.
CREATE FUNCTION private.cap_link_machine_trigger()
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
CREATE TRIGGER cap_link_machine AFTER INSERT OR UPDATE OF cell_name ON public.production_machines
  FOR EACH ROW EXECUTE FUNCTION private.cap_link_machine_trigger();

-- ------------------------------------------------------------------ 3. horário dos turnos para as outras telas
-- Só o horário, sem pessoas nem capacidade: qualquer usuário com acesso ao setor lê (ws_requested_sector confere o acesso).
CREATE FUNCTION public.get_capacity_shift_clock_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'starts', to_char(t.starts, 'HH24:MI'), 'ends', to_char(t.ends, 'HH24:MI'),
    'breaks', t.breaks, 'active', t.active) ORDER BY t.code), '[]'::jsonb)
  FROM public.cap_shift_templates t WHERE t.sector_id = (SELECT private.ws_requested_sector());
$function$;

-- ------------------------------------------------------------------ 4. motor: meta vigente e etapas comparáveis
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
        'nominal_line', (SELECT round(min((x->>'nominal')::numeric / greatest(0.0001, (x->>'fraction')::numeric)), 1) FROM jsonb_array_elements(l.stages) x
          WHERE (x->>'comparable')::boolean),
        'target_line', (SELECT CASE WHEN bool_and(x->>'target' IS NOT NULL)
            THEN round(min((x->>'target')::numeric / greatest(0.0001, (x->>'fraction')::numeric)), 1) END
          FROM jsonb_array_elements(l.stages) x WHERE (x->>'comparable')::boolean)) ORDER BY l.work_date, l.shift_code)
      FROM private.cap_line(s, p_from, p_to) l), '[]'::jsonb));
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

REVOKE ALL ON FUNCTION private.cap_shift_hours(uuid), private.cap_merge_shift_hours(jsonb, jsonb), private.cap_rescale_machine_goals(text, jsonb, jsonb, date),
  private.cap_push_shift_hours(uuid), private.cap_shift_hours_trigger(), private.cap_cell_hours_guard(), private.cap_cell_hours_link(),
  private.cap_stage_for_cell(text), private.cap_type_for_cell(uuid, text, text, uuid), private.cap_link_machine_trigger(),
  public.get_capacity_shift_clock_v1() FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION private.cap_shift_hours(uuid), private.cap_merge_shift_hours(jsonb, jsonb), private.cap_rescale_machine_goals(text, jsonb, jsonb, date),
      private.cap_push_shift_hours(uuid), private.cap_shift_hours_trigger(), private.cap_cell_hours_guard(), private.cap_cell_hours_link(),
      private.cap_stage_for_cell(text), private.cap_type_for_cell(uuid, text, text, uuid), private.cap_link_machine_trigger(),
      public.get_capacity_shift_clock_v1() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION private.cap_shift_hours(uuid), private.cap_merge_shift_hours(jsonb, jsonb), private.cap_rescale_machine_goals(text, jsonb, jsonb, date),
      private.cap_push_shift_hours(uuid), private.cap_shift_hours_trigger(), private.cap_cell_hours_guard(), private.cap_cell_hours_link(),
      private.cap_stage_for_cell(text), private.cap_type_for_cell(uuid, text, text, uuid), private.cap_link_machine_trigger() FROM authenticated;
    GRANT EXECUTE ON FUNCTION public.get_capacity_shift_clock_v1() TO authenticated;
  END IF;
END $grants$;

-- ------------------------------------------------------------------ 5. acerto inicial
-- Metas vigentes com o mesmo valor por hora em todos os turnos foram lançadas por hora na janela da máquina.
WITH vigente AS (
  SELECT DISTINCT ON (g.machine_id, private.cap_shift_code(g.shift)) g.id, g.machine_id,
    g.target / nullif((c.shift_hours->>('shift' || substr(private.cap_shift_code(g.shift), 2)))::numeric, 0) AS per_hour
  FROM public.production_machine_goals g JOIN public.production_machines pm ON pm.id = g.machine_id
  JOIN public.cells c ON btrim(regexp_replace(c.name, '\s+', ' ', 'g')) = btrim(regexp_replace(pm.cell_name, '\s+', ' ', 'g'))
  ORDER BY g.machine_id, private.cap_shift_code(g.shift), g.date DESC, g.updated_at DESC
), por_hora AS (
  SELECT v.machine_id FROM vigente v GROUP BY 1
  HAVING count(*) > 1 AND count(v.per_hour) = count(*) AND max(v.per_hour) > 0 AND max(v.per_hour) - min(v.per_hour) <= 0.005 * max(v.per_hour)
)
UPDATE public.production_machine_goals g SET target_basis = 'hour'
FROM vigente v JOIN por_hora p ON p.machine_id = v.machine_id WHERE g.id = v.id;

DO $sync$
DECLARE s record;
BEGIN
  FOR s IN SELECT DISTINCT t.sector_id FROM public.cap_shift_templates t WHERE t.active LOOP
    RAISE NOTICE 'cap: % célula(s) do setor % com as horas da Capacidade', private.cap_push_shift_hours(s.sector_id), s.sector_id;
  END LOOP;
END $sync$;
NOTIFY pgrst, 'reload schema';
