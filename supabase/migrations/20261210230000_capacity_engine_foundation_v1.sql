-- Capacidade e ausências, etapa 1 (fundação): motor único de capacidade ao lado do módulo atual.
-- Documento: "LeoFlow: redesenho de capacidade, máquinas e ausências" (10/12/2026).
--
-- Estritamente aditivo: cria só objetos cap_* (11 tabelas em public, 2 em private) e funções novas.
-- Nenhuma tabela, função, política, gatilho ou linha existente é alterada; production_machines NÃO
-- ganha colunas (as sobrescritas por máquina ficam em public.cap_machines, para não tocar numa tabela
-- quente da coleta). Reversão: supabase/rollbacks/20261210230000_capacity_engine_foundation_v1.sql.
--
-- Pronto quando: as funções respondem com dados vazios sem erro (get_capacity_engine_release_state).
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

-- ------------------------------------------------------------------ configuração (muda pouco)
CREATE TABLE public.cap_settings (
  sector_id uuid PRIMARY KEY REFERENCES public.sectors(id) ON DELETE CASCADE,
  pieces_per_cover integer NOT NULL DEFAULT 380 CHECK (pieces_per_cover BETWEEN 1 AND 100000),
  default_efficiency numeric NOT NULL DEFAULT 0.85 CHECK (default_efficiency > 0 AND default_efficiency <= 1),
  min_cover_level smallint NOT NULL DEFAULT 3 CHECK (min_cover_level BETWEEN 1 AND 4),
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo' CHECK (length(timezone) BETWEEN 3 AND 64),
  show_own_absences_in_collection boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.cap_shift_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^T[1-3]$'),            -- um só jeito de escrever turno
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  starts time NOT NULL,
  ends time NOT NULL CHECK (ends <> starts),
  breaks jsonb NOT NULL DEFAULT '[{"minutes":45}]' CHECK (jsonb_typeof(breaks) = 'array'),
  weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5}' CHECK (weekdays <@ '{1,2,3,4,5,6,7}'::smallint[] AND cardinality(weekdays) >= 1),
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sector_id, code)
);

CREATE TABLE public.cap_machine_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  stage_code text NOT NULL CHECK (stage_code ~ '^[a-z_]{2,40}$'),   -- etapa do roteiro: corte, colagem, furacao...
  stage_order smallint NOT NULL DEFAULT 0,
  unit text NOT NULL DEFAULT 'pecas' CHECK (unit IN ('pecas','metros','chapas')),
  rate_per_hour numeric CHECK (rate_per_hour > 0),          -- reserva: só vale em dia sem meta de turno
  crew_required smallint NOT NULL DEFAULT 1 CHECK (crew_required BETWEEN 1 AND 20),
  crew_curve jsonb CHECK (crew_curve IS NULL OR jsonb_typeof(crew_curve) = 'array'),  -- [{"pessoas":1,"fator":0.6}]
  default_efficiency numeric CHECK (default_efficiency > 0 AND default_efficiency <= 1),
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sector_id, name)
);

-- Máquina no motor: liga uma production_machines existente a um tipo e guarda só o que difere do tipo.
CREATE TABLE public.cap_machines (
  machine_id uuid PRIMARY KEY REFERENCES public.production_machines(id) ON DELETE CASCADE,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  machine_type_id uuid NOT NULL REFERENCES public.cap_machine_types(id),
  rate_per_hour numeric CHECK (rate_per_hour > 0),          -- null = herda do tipo
  crew_required smallint CHECK (crew_required BETWEEN 1 AND 20),
  shift_codes text[] CHECK (shift_codes <@ ARRAY['T1','T2','T3']::text[]),   -- null = todos os turnos do setor
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cap_machines_sector_v1 ON public.cap_machines(sector_id, machine_type_id);

CREATE TABLE public.cap_calendar_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  shift_code text CHECK (shift_code ~ '^T[1-3]$'),           -- null = todos os turnos
  machine_id uuid REFERENCES public.production_machines(id) ON DELETE CASCADE,   -- null = setor inteiro
  kind text NOT NULL CHECK (kind IN ('feriado','parada_programada','manutencao','hora_extra')),
  closes boolean NOT NULL DEFAULT false,                     -- true = turno inteiro sem produção
  minutes_delta integer NOT NULL DEFAULT 0 CHECK (minutes_delta BETWEEN -1440 AND 1440),
  note text CHECK (length(note) <= 280),
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (closes OR minutes_delta <> 0),
  CHECK (kind <> 'hora_extra' OR (NOT closes AND minutes_delta > 0)),
  CHECK (kind = 'hora_extra' OR closes OR minutes_delta < 0)
);
CREATE INDEX cap_calendar_exceptions_day_v1 ON public.cap_calendar_exceptions(sector_id, work_date);

-- Matriz de habilidades: 0 não opera, 1 em treino, 2 opera com apoio, 3 autônomo, 4 ensina.
CREATE TABLE public.cap_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  machine_type_id uuid NOT NULL REFERENCES public.cap_machine_types(id) ON DELETE CASCADE,
  machine_id uuid REFERENCES public.production_machines(id) ON DELETE CASCADE,   -- só quando vale para uma máquina
  level smallint NOT NULL CHECK (level BETWEEN 0 AND 4),
  valid_until date,
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cap_skills_unique_v1 ON public.cap_skills
  (operator_id, machine_type_id, coalesce(machine_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX cap_skills_type_v1 ON public.cap_skills(sector_id, machine_type_id, level);

-- Escala padrão: vale todos os dias do turno-modelo enquanto estiver vigente (nada de linha por pessoa por dia).
CREATE TABLE public.cap_staffing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  machine_id uuid NOT NULL REFERENCES public.production_machines(id) ON DELETE CASCADE,
  shift_code text NOT NULL CHECK (shift_code ~ '^T[1-3]$'),
  fraction numeric NOT NULL DEFAULT 1 CHECK (fraction > 0 AND fraction <= 1),
  valid_from date NOT NULL DEFAULT current_date,
  valid_until date CHECK (valid_until IS NULL OR valid_until >= valid_from),
  source text NOT NULL DEFAULT 'manual' CHECK (length(source) <= 80),
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cap_staffing_machine_v1 ON public.cap_staffing(sector_id, shift_code, machine_id, valid_from);
CREATE INDEX cap_staffing_operator_v1 ON public.cap_staffing(operator_id, shift_code, valid_from);

-- ------------------------------------------------------------------ dia a dia
-- Toda ausência de pessoa num só formato. Atestado guarda só tipo e datas: nunca CID, diagnóstico ou anexo.
CREATE TABLE public.cap_absences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('falta','falta_parcial','atraso','saida_antecipada',
        'atestado','ferias','folga','afastamento','treinamento')),
  period tstzrange NOT NULL CHECK (NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)),
  days smallint CHECK (days BETWEEN 1 AND 366),              -- férias: data inicial + dias; o fim é calculado
  status text NOT NULL DEFAULT 'confirmada' CHECK (status IN ('previa','confirmada','cancelada')),
  justified boolean GENERATED ALWAYS AS (kind IN ('atestado','ferias','folga','afastamento','treinamento')) STORED,
  note text CHECK (length(note) <= 280),
  source text NOT NULL DEFAULT 'manual' CHECK (length(source) <= 80),
  source_key text UNIQUE,                                    -- cópia idempotente das tabelas antigas (etapa 3)
  approved_by uuid,
  approved_at timestamptz,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cap_absences_operator_v1 ON public.cap_absences(operator_id, lower(period));
CREATE INDEX cap_absences_sector_period_v1 ON public.cap_absences USING gist (period);
CREATE INDEX cap_absences_sector_v1 ON public.cap_absences(sector_id, lower(period));

CREATE TABLE public.cap_reallocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  shift_code text NOT NULL CHECK (shift_code ~ '^T[1-3]$'),
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE CASCADE,
  from_machine_id uuid REFERENCES public.production_machines(id) ON DELETE CASCADE,
  to_machine_id uuid NOT NULL REFERENCES public.production_machines(id) ON DELETE CASCADE,
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  note text CHECK (length(note) <= 280),
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_machine_id IS DISTINCT FROM to_machine_id)
);
CREATE INDEX cap_reallocations_day_v1 ON public.cap_reallocations(sector_id, work_date, shift_code);

CREATE TABLE public.cap_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  date_from date NOT NULL,
  date_to date NOT NULL CHECK (date_to >= date_from AND date_to - date_from <= 62),
  events jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(events) = 'array'),
  result jsonb,
  archived boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Fechamento de cada turno (etapa 4 grava; metas diárias/mensais viram views dele na etapa 6).
CREATE TABLE public.cap_daily_snapshot (
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  shift_code text NOT NULL CHECK (shift_code ~ '^T[1-3]$'),
  machine_id uuid NOT NULL REFERENCES public.production_machines(id) ON DELETE CASCADE,
  stage_code text NOT NULL,
  scheduled_minutes numeric NOT NULL,
  coverage numeric NOT NULL,
  nominal_capacity numeric,
  available_capacity numeric,
  target numeric,
  realized numeric,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_date, shift_code, machine_id)
);
CREATE INDEX cap_daily_snapshot_sector_v1 ON public.cap_daily_snapshot(sector_id, work_date);

-- ------------------------------------------------------------------ recibos e revisões (padrão do hr_command)
CREATE TABLE private.cap_command_receipts (
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  sector_id uuid NOT NULL,
  payload_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, request_id)
);

CREATE TABLE private.cap_record_revisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sector_id uuid NOT NULL,
  entity text NOT NULL,
  record_key text NOT NULL,
  operation text NOT NULL,
  revision integer NOT NULL,
  actor_id uuid,
  request_id uuid,
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cap_record_revisions_record_v1 ON private.cap_record_revisions(entity, record_key, id);

-- Nenhuma leitura ou escrita direta: tudo passa pelas funções abaixo (RLS ligada e sem políticas).
DO $acl$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cap_settings','cap_shift_templates','cap_machine_types','cap_machines','cap_calendar_exceptions',
    'cap_skills','cap_staffing','cap_absences','cap_reallocations','cap_scenarios','cap_daily_snapshot'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['cap_command_receipts','cap_record_revisions'] LOOP
    EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE private.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE private.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE private.%I FROM authenticated', t); END IF;
  END LOOP;
END $acl$;

-- ------------------------------------------------------------------ permissões
-- Reaproveita private.hr_permissions (mesma regra do módulo atual; lança HR_ACCESS_DENIED sem acesso ao setor).
CREATE FUNCTION private.cap_permissions(p_sector uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE hr jsonb;
BEGIN
  hr := private.hr_permissions(p_sector);
  RETURN jsonb_build_object(
    'view', coalesce((hr->>'view_capacity')::boolean, false),
    'manage', coalesce((hr->>'manage_hr_records')::boolean, false) OR coalesce((hr->>'manage_schedules')::boolean, false),
    'approve', coalesce((hr->>'approve_vacations')::boolean, false),
    'configure', coalesce((hr->>'manage_configuration')::boolean, false) OR coalesce((hr->>'manage_hr_records')::boolean, false));
END $function$;

CREATE FUNCTION private.cap_require(p_sector uuid, p_permission text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE perms jsonb;
BEGIN
  IF p_sector IS NULL THEN RAISE EXCEPTION 'CAP_SECTOR_REQUIRED' USING ERRCODE = '42501'; END IF;
  perms := private.cap_permissions(p_sector);
  IF NOT coalesce((perms->>p_permission)::boolean, false) THEN
    RAISE EXCEPTION 'CAP_ACCESS_DENIED' USING ERRCODE = '42501', DETAIL = p_permission;
  END IF;
  RETURN perms;
END $function$;

-- Máquina do setor: célula da production_machines ligada ao setor por sector_cells (nome sem espaços nas pontas).
CREATE FUNCTION private.cap_machine_in_sector(p_machine uuid, p_sector uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.production_machines pm
    JOIN public.cells c ON btrim(c.name) = btrim(pm.cell_name)
    JOIN public.sector_cells sc ON sc.cell_id = c.id AND sc.sector_id = p_sector
    WHERE pm.id = p_machine);
$function$;

-- ------------------------------------------------------------------ motor de capacidade
-- Unidade escrita de vários jeitos nas tabelas atuais (peças, pecas, meters, metros...) vira pecas/metros/chapas.
CREATE FUNCTION private.cap_unit(p_unit text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE translate(lower(btrim(coalesce(p_unit, ''))), 'çã', 'ca')
    WHEN 'pecas' THEN 'pecas' WHEN 'peca' THEN 'pecas' WHEN 'pieces' THEN 'pecas' WHEN 'pcs' THEN 'pecas' WHEN 'pc' THEN 'pecas'
    WHEN 'metros' THEN 'metros' WHEN 'metro' THEN 'metros' WHEN 'meters' THEN 'metros' WHEN 'm' THEN 'metros'
    WHEN 'chapas' THEN 'chapas' WHEN 'chapa' THEN 'chapas' WHEN 'sheets' THEN 'chapas' END;
$function$;

-- Janelas de turno do setor no intervalo: início/fim reais (fuso do setor) e pausas.
CREATE FUNCTION private.cap_shift_windows(p_sector uuid, p_from date, p_to date)
RETURNS TABLE (work_date date, shift_code text, starts_at timestamptz, ends_at timestamptz, window_minutes numeric, break_minutes numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  WITH cfg AS (SELECT coalesce((SELECT s.timezone FROM public.cap_settings s WHERE s.sector_id = p_sector), 'America/Sao_Paulo') AS tz)
  SELECT d::date, t.code,
    (d::date + t.starts) AT TIME ZONE cfg.tz,
    (d::date + t.ends + CASE WHEN t.ends <= t.starts THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE cfg.tz,
    extract(epoch FROM (t.ends - t.starts + CASE WHEN t.ends <= t.starts THEN interval '1 day' ELSE interval '0' END)) / 60,
    (SELECT coalesce(sum(greatest(0, (b->>'minutes')::numeric)), 0) FROM jsonb_array_elements(t.breaks) b)
  FROM generate_series(p_from, p_to, interval '1 day') d
  CROSS JOIN cfg
  JOIN public.cap_shift_templates t ON t.sector_id = p_sector AND t.active
   AND extract(isodow FROM d)::smallint = ANY (t.weekdays);
$function$;

-- Uma linha por máquina, turno e dia. p_events são eventos hipotéticos (simulador) somados aos reais:
--   {"type":"absence","operator_id":..,"starts_at":..,"ends_at":..}
--   {"type":"machine_stop","machine_id":..,"work_date":..,"shift_code":..,"minutes":n|null(turno inteiro)}
--   {"type":"overtime","machine_id":..,"work_date":..,"shift_code":..,"minutes":n}
--   {"type":"move","operator_id":..,"from_machine_id":..,"to_machine_id":..,"work_date":..,"shift_code":..,"minutes":n}
-- Taxa: meta do turno da máquina (production_machine_goals, LSM) ÷ horas programadas; sem meta, taxa da máquina/tipo.
-- Eficiência: do tipo ou do setor, marcada como estimada (histórico de coletas entra na etapa 4).
CREATE FUNCTION private.cap_compute(p_sector uuid, p_from date, p_to date, p_events jsonb DEFAULT '[]')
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

-- Linha por dia e turno: soma das máquinas de cada etapa ÷ fração das peças que passam por ela; a linha é a etapa mais fraca.
-- p_fractions: {"furacao":0.57,"usinagem":0.03}; etapa sem fração = 1 (a leitura do plano de corte do dia entra na etapa 4).
CREATE FUNCTION private.cap_line(p_sector uuid, p_from date, p_to date, p_events jsonb DEFAULT '[]', p_fractions jsonb DEFAULT '{}')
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

-- Sugestões de remanejamento: para cada máquina do gargalo com cobertura < 1, operadores presentes nível 3+ naquele tipo,
-- com o ganho calculado refazendo a linha com o movimento hipotético. Nível 2 entra como "com apoio".
CREATE FUNCTION private.cap_suggest(p_sector uuid, p_date date, p_shift text, p_events jsonb DEFAULT '[]', p_fractions jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE base record; cand record; moved record; acc jsonb := '[]'::jsonb; mv jsonb;
BEGIN
  SELECT * INTO base FROM private.cap_line(p_sector, p_date, p_date, p_events, p_fractions) l WHERE l.shift_code = p_shift;
  IF NOT FOUND OR base.bottleneck IS NULL THEN RETURN acc; END IF;
  FOR cand IN
    WITH comp AS (SELECT * FROM private.cap_compute(p_sector, p_date, p_date, p_events) c WHERE c.shift_code = p_shift)
    SELECT tgt.machine_id AS to_machine, tgt.machine_name AS to_name, tgt.scheduled_minutes,
      s.operator_id, o.name AS operator_name, s.machine_id AS from_machine, s.fraction, src.machine_name AS from_name, src.stage_code AS from_stage,
      lv.level
    FROM comp tgt
    JOIN public.cap_skills sk ON sk.sector_id = p_sector AND sk.machine_type_id = tgt.machine_type_id
      AND (sk.machine_id IS NULL OR sk.machine_id = tgt.machine_id)
    -- habilidade vencida conta como nível 2 (com apoio)
    CROSS JOIN LATERAL (SELECT CASE WHEN sk.valid_until < p_date THEN least(sk.level, 2) ELSE sk.level END::smallint AS level) lv
    JOIN public.cap_staffing s ON s.sector_id = p_sector AND s.operator_id = sk.operator_id AND s.shift_code = p_shift
      AND s.valid_from <= p_date AND (s.valid_until IS NULL OR s.valid_until >= p_date) AND s.machine_id <> tgt.machine_id
    JOIN comp src ON src.machine_id = s.machine_id AND src.stage_code <> base.bottleneck
    JOIN public.operators o ON o.id = s.operator_id AND o.active
    WHERE lv.level >= 2 AND tgt.stage_code = base.bottleneck AND tgt.coverage < 1 AND tgt.scheduled_minutes > 0
      AND NOT EXISTS (SELECT 1 FROM public.cap_absences a, private.cap_shift_windows(p_sector, p_date, p_date) w
        WHERE w.shift_code = p_shift AND a.operator_id = s.operator_id AND a.status = 'confirmada'
          AND a.period && tstzrange(w.starts_at, w.ends_at))
    ORDER BY lv.level DESC
    LIMIT 40
  LOOP
    mv := jsonb_build_object('type','move','operator_id',cand.operator_id,'from_machine_id',cand.from_machine,
      'to_machine_id',cand.to_machine,'work_date',p_date,'shift_code',p_shift,'minutes',round(cand.scheduled_minutes * cand.fraction, 1));
    SELECT * INTO moved FROM private.cap_line(p_sector, p_date, p_date, coalesce(p_events, '[]'::jsonb) || jsonb_build_array(mv), p_fractions) l
      WHERE l.shift_code = p_shift;
    IF moved.line_capacity > base.line_capacity THEN
      acc := acc || jsonb_build_array(jsonb_build_object('operator_id', cand.operator_id, 'operator_name', cand.operator_name,
        'from_machine_id', cand.from_machine, 'from_machine_name', cand.from_name, 'to_machine_id', cand.to_machine,
        'to_machine_name', cand.to_name, 'level', cand.level, 'with_support', cand.level < 3,
        'gain_pieces', round(moved.line_capacity - base.line_capacity, 1), 'line_after', moved.line_capacity, 'event', mv));
    END IF;
  END LOOP;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY (x->>'with_support')::boolean, (x->>'gain_pieces')::numeric DESC) FROM jsonb_array_elements(acc) x), '[]'::jsonb);
END $function$;

-- ------------------------------------------------------------------ porta única de escrita
CREATE FUNCTION private.cap_command(p_sector uuid, p_request_id uuid, p_entity text, p_operation text, p_payload jsonb, p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
#variable_conflict use_variable
DECLARE
  actor uuid := auth.uid();
  perms jsonb; spec jsonb; tbl text; key_col text; allowed text[]; body jsonb; payload_hash text;
  receipt record; record_key text; old_row jsonb; new_row jsonb; cols text; n integer; result jsonb; warnings jsonb := '[]'::jsonb;
  tz text; start_day date; mt_sector uuid; required_perm text;
BEGIN
  IF p_sector IS NULL THEN RAISE EXCEPTION 'CAP_SECTOR_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'CAP_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' OR length(p_payload::text) > 65536 THEN
    RAISE EXCEPTION 'CAP_INVALID_COMMAND';
  END IF;
  spec := ($spec${
    "settings":           {"table":"cap_settings","key":"sector_id","perm":"configure","keys":["pieces_per_cover","default_efficiency","min_cover_level","timezone","show_own_absences_in_collection"]},
    "shift_template":     {"table":"cap_shift_templates","key":"id","perm":"configure","keys":["code","name","starts","ends","breaks","weekdays","active"]},
    "machine_type":       {"table":"cap_machine_types","key":"id","perm":"configure","keys":["name","stage_code","stage_order","unit","rate_per_hour","crew_required","crew_curve","default_efficiency","active"]},
    "machine":            {"table":"cap_machines","key":"machine_id","perm":"configure","keys":["machine_id","machine_type_id","rate_per_hour","crew_required","shift_codes","active"]},
    "calendar_exception": {"table":"cap_calendar_exceptions","key":"id","perm":"configure","keys":["work_date","shift_code","machine_id","kind","closes","minutes_delta","note"]},
    "skill":              {"table":"cap_skills","key":"id","perm":"manage","keys":["operator_id","machine_type_id","machine_id","level","valid_until"]},
    "staffing":           {"table":"cap_staffing","key":"id","perm":"manage","keys":["operator_id","machine_id","shift_code","fraction","valid_from","valid_until","source"]},
    "absence":            {"table":"cap_absences","key":"id","perm":"manage","keys":["operator_id","kind","period","days","status","note"]},
    "reallocation":       {"table":"cap_reallocations","key":"id","perm":"manage","keys":["work_date","shift_code","operator_id","from_machine_id","to_machine_id","minutes","note"]},
    "scenario":           {"table":"cap_scenarios","key":"id","perm":"manage","keys":["name","date_from","date_to","events","result","archived"]}
  }$spec$)::jsonb -> p_entity;
  IF spec IS NULL THEN RAISE EXCEPTION 'CAP_INVALID_ENTITY'; END IF;
  IF p_operation NOT IN ('save','delete','cancel') OR p_operation = 'cancel' AND p_entity <> 'absence'
     OR p_operation = 'delete' AND p_entity IN ('settings','absence','scenario') THEN
    RAISE EXCEPTION 'CAP_INVALID_OPERATION';
  END IF;
  tbl := spec->>'table'; key_col := spec->>'key';
  SELECT array_agg(x) INTO allowed FROM jsonb_array_elements_text(spec->'keys') x;

  -- Idempotência: mesmo pedido devolve o mesmo recibo; mesmo id com outro conteúdo é conflito.
  payload_hash := encode(sha256(convert_to(jsonb_build_array(p_sector, p_entity, p_operation, p_payload, p_expected_revision)::text, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended('cap/request/' || actor::text || '/' || p_request_id::text, 0));
  -- Permissão lida depois da espera e antes do recibo: quem perdeu o acesso não recebe nem a repetição.
  required_perm := spec->>'perm';
  IF p_entity = 'absence' AND p_payload->>'kind' IN ('ferias','folga') AND p_payload->>'status' = 'confirmada' THEN required_perm := 'approve'; END IF;
  perms := private.cap_require(p_sector, required_perm);
  SELECT * INTO receipt FROM private.cap_command_receipts r WHERE r.actor_id = actor AND r.request_id = p_request_id;
  IF FOUND THEN
    IF receipt.payload_hash <> payload_hash OR receipt.sector_id <> p_sector THEN RAISE EXCEPTION 'CAP_IDEMPOTENCY_CONFLICT' USING ERRCODE = '40001'; END IF;
    RETURN receipt.response;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cap/sector/' || p_sector::text, 0));

  body := (SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(p_payload) AS j(k, v) WHERE k = ANY (allowed));
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k <> ALL (allowed) AND k NOT IN ('id','start_date','starts_at','ends_at')) THEN
    RAISE EXCEPTION 'CAP_UNKNOWN_FIELD';
  END IF;

  -- Regras por entidade antes de gravar
  IF p_entity = 'settings' THEN
    record_key := p_sector::text;
    IF body ? 'timezone' THEN PERFORM now() AT TIME ZONE (body->>'timezone'); END IF;
  ELSIF p_entity = 'machine' THEN
    record_key := coalesce(p_payload->>'machine_id', p_payload->>'id');
    IF record_key IS NULL OR NOT private.cap_machine_in_sector(record_key::uuid, p_sector) THEN RAISE EXCEPTION 'CAP_MACHINE_OUTSIDE_SECTOR'; END IF;
    body := body || jsonb_build_object('machine_id', record_key);
  ELSE
    record_key := nullif(p_payload->>'id', '');
  END IF;

  IF p_entity = 'shift_template' AND body ? 'breaks' THEN
    IF jsonb_typeof(body->'breaks') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(body->'breaks') b
      WHERE jsonb_typeof(b) <> 'object' OR jsonb_typeof(b->'minutes') <> 'number' OR (b->>'minutes')::numeric NOT BETWEEN 0 AND 240) THEN
      RAISE EXCEPTION 'CAP_INVALID_BREAKS';
    END IF;
  END IF;
  IF body ? 'machine_type_id' AND body->>'machine_type_id' IS NOT NULL THEN
    SELECT t.sector_id INTO mt_sector FROM public.cap_machine_types t WHERE t.id = (body->>'machine_type_id')::uuid;
    IF mt_sector IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'CAP_TYPE_OUTSIDE_SECTOR'; END IF;
  END IF;
  IF p_entity IN ('staffing','calendar_exception','skill') AND nullif(body->>'machine_id', '') IS NOT NULL
     AND NOT private.cap_machine_in_sector((body->>'machine_id')::uuid, p_sector) THEN RAISE EXCEPTION 'CAP_MACHINE_OUTSIDE_SECTOR'; END IF;
  IF p_entity = 'reallocation' AND (NOT private.cap_machine_in_sector((body->>'to_machine_id')::uuid, p_sector)
     OR nullif(body->>'from_machine_id', '') IS NOT NULL AND NOT private.cap_machine_in_sector((body->>'from_machine_id')::uuid, p_sector)) THEN
    RAISE EXCEPTION 'CAP_MACHINE_OUTSIDE_SECTOR';
  END IF;
  IF p_entity IN ('skill','staffing','absence','reallocation') AND body ? 'operator_id'
     AND NOT EXISTS (SELECT 1 FROM public.operators o JOIN public.sector_operators so ON so.operator_id = o.id AND so.sector_id = p_sector
       WHERE o.id = (body->>'operator_id')::uuid) THEN RAISE EXCEPTION 'CAP_UNKNOWN_OPERATOR'; END IF;

  IF p_entity = 'absence' AND p_operation = 'save' THEN
    -- Férias/folga/atestado: data inicial + dias (fim calculado no fuso do setor). Demais: starts_at/ends_at.
    tz := coalesce((SELECT s.timezone FROM public.cap_settings s WHERE s.sector_id = p_sector), 'America/Sao_Paulo');
    IF p_payload ? 'start_date' THEN
      IF nullif(p_payload->>'days', '') IS NULL THEN RAISE EXCEPTION 'CAP_ABSENCE_DAYS_REQUIRED'; END IF;
      start_day := (p_payload->>'start_date')::date;
      body := body || jsonb_build_object('period', tstzrange(start_day::timestamp AT TIME ZONE tz,
        (start_day + (p_payload->>'days')::integer)::timestamp AT TIME ZONE tz, '[)')::text);
    ELSIF p_payload ? 'starts_at' THEN
      body := body || jsonb_build_object('period', tstzrange((p_payload->>'starts_at')::timestamptz, (p_payload->>'ends_at')::timestamptz, '[)')::text);
    END IF;
    IF record_key IS NULL AND NOT body ? 'period' THEN RAISE EXCEPTION 'CAP_ABSENCE_PERIOD_REQUIRED'; END IF;
    IF p_payload->>'kind' IN ('ferias','folga') AND NOT (body ? 'status') AND record_key IS NULL THEN
      body := body || jsonb_build_object('status', CASE WHEN (perms->>'approve')::boolean THEN 'confirmada' ELSE 'previa' END);
    END IF;
    IF body ? 'note' AND body->>'note' ~* '(\mcid\M|\mdiagn)' THEN RAISE EXCEPTION 'CAP_HEALTH_DATA_NOT_ALLOWED'; END IF;
  END IF;

  -- Gravação genérica por lista branca de colunas (padrão do hr_command)
  IF p_operation IN ('delete','cancel') THEN
    IF record_key IS NULL THEN RAISE EXCEPTION 'CAP_ID_REQUIRED'; END IF;
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.%I = $1::uuid AND t.sector_id = $2 FOR UPDATE', tbl, key_col)
      INTO old_row USING record_key, p_sector;
    IF old_row IS NULL THEN RAISE EXCEPTION 'CAP_NOT_FOUND'; END IF;
    IF p_expected_revision IS DISTINCT FROM (old_row->>'revision')::integer THEN RAISE EXCEPTION 'CAP_STALE_REVISION' USING ERRCODE = '40001'; END IF;
    IF p_operation = 'cancel' THEN
      UPDATE public.cap_absences a SET status = 'cancelada', revision = a.revision + 1, updated_at = now()
        WHERE a.id = record_key::uuid RETURNING to_jsonb(a) INTO new_row;
    ELSE
      EXECUTE format('DELETE FROM public.%I t WHERE t.%I = $1::uuid', tbl, key_col) USING record_key;
    END IF;
  ELSE
    IF p_entity = 'settings' THEN
      EXECUTE format('SELECT to_jsonb(t) FROM public.cap_settings t WHERE t.sector_id = $1 FOR UPDATE') INTO old_row USING p_sector;
    ELSIF p_entity = 'machine' THEN
      SELECT to_jsonb(t) INTO old_row FROM public.cap_machines t WHERE t.machine_id = record_key::uuid FOR UPDATE;
      IF old_row IS NOT NULL AND (old_row->>'sector_id')::uuid <> p_sector THEN RAISE EXCEPTION 'CAP_MACHINE_OUTSIDE_SECTOR'; END IF;
    ELSIF record_key IS NOT NULL THEN
      EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1::uuid AND t.sector_id = $2 FOR UPDATE', tbl)
        INTO old_row USING record_key, p_sector;
      -- id novo escolhido pelo cliente cria; id de outro setor nunca é sobrescrito
      IF old_row IS NULL AND EXISTS (SELECT 1 FROM private.cap_record_revisions r WHERE r.entity = p_entity AND r.record_key = record_key AND r.sector_id <> p_sector) THEN
        RAISE EXCEPTION 'CAP_NOT_FOUND';
      END IF;
    END IF;
    IF old_row IS NULL THEN
      IF coalesce(p_expected_revision, 0) <> 0 THEN RAISE EXCEPTION 'CAP_STALE_REVISION' USING ERRCODE = '40001'; END IF;
      body := body || jsonb_build_object('sector_id', p_sector);
      IF p_entity NOT IN ('settings','machine') THEN body := body || jsonb_build_object('id', coalesce(record_key, gen_random_uuid()::text)); END IF;
      IF p_entity IN ('settings','skill') THEN body := body || jsonb_build_object('updated_by', actor);
      ELSE body := body || jsonb_build_object('created_by', actor); END IF;
      SELECT string_agg(format('%I', k), ',') INTO cols FROM jsonb_object_keys(body) k;
      EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) RETURNING to_jsonb(%I.*)',
        tbl, cols, cols, tbl, tbl) INTO new_row USING body;
    ELSE
      IF p_expected_revision IS DISTINCT FROM (old_row->>'revision')::integer THEN RAISE EXCEPTION 'CAP_STALE_REVISION' USING ERRCODE = '40001'; END IF;
      IF p_entity = 'machine' THEN body := body - 'machine_id'; END IF;
      IF body = '{}'::jsonb THEN RAISE EXCEPTION 'CAP_NOTHING_TO_SAVE'; END IF;
      SELECT string_agg(format('%I', k), ',') INTO cols FROM jsonb_object_keys(body) k;
      EXECUTE format('UPDATE public.%I t SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1)), revision = t.revision + 1, %s = now() WHERE t.%I = $2::uuid RETURNING to_jsonb(t.*)',
        tbl, cols, cols, tbl, 'updated_at', key_col)
        INTO new_row USING body, coalesce(record_key, p_sector::text);
    END IF;
  END IF;

  -- Regras que dependem da linha gravada
  IF p_entity = 'absence' AND new_row->>'status' <> 'cancelada' THEN
    IF EXISTS (SELECT 1 FROM public.cap_absences a WHERE a.operator_id = (new_row->>'operator_id')::uuid AND a.id <> (new_row->>'id')::uuid
      AND a.status <> 'cancelada' AND a.period && (new_row->>'period')::tstzrange) THEN RAISE EXCEPTION 'CAP_ABSENCE_OVERLAP'; END IF;
    IF new_row->>'kind' IN ('ferias','folga') AND new_row->>'status' = 'confirmada' AND old_row IS DISTINCT FROM NULL
       AND old_row->>'status' <> 'confirmada' AND NOT (perms->>'approve')::boolean THEN RAISE EXCEPTION 'CAP_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
    IF new_row->>'status' = 'confirmada' AND new_row->>'kind' IN ('ferias','folga') AND new_row->>'approved_by' IS NULL THEN
      UPDATE public.cap_absences a SET approved_by = actor, approved_at = now() WHERE a.id = (new_row->>'id')::uuid RETURNING to_jsonb(a) INTO new_row;
    END IF;
  ELSIF p_entity = 'staffing' AND new_row IS NOT NULL THEN
    -- maior soma de frações no mesmo dia: o pico sempre cai no início de alguma das linhas que se sobrepõem
    IF (WITH ov AS (SELECT s.fraction, s.valid_from, coalesce(s.valid_until, 'infinity'::date) AS valid_until FROM public.cap_staffing s
          WHERE s.operator_id = (new_row->>'operator_id')::uuid AND s.shift_code = new_row->>'shift_code'
            AND s.valid_from <= coalesce((new_row->>'valid_until')::date, 'infinity'::date) AND coalesce(s.valid_until, 'infinity'::date) >= (new_row->>'valid_from')::date)
        SELECT max(x.total) FROM (SELECT (SELECT sum(o2.fraction) FROM ov o2 WHERE o2.valid_from <= d.day AND o2.valid_until >= d.day) AS total
          FROM (SELECT greatest(ov.valid_from, (new_row->>'valid_from')::date) AS day FROM ov) d) x) > 1 THEN
      RAISE EXCEPTION 'CAP_STAFFING_OVERLAP';
    END IF;
  ELSIF p_entity = 'shift_template' AND new_row IS NOT NULL THEN
    IF (SELECT coalesce(sum((b->>'minutes')::numeric), 0) FROM jsonb_array_elements(new_row->'breaks') b)
       >= extract(epoch FROM ((new_row->>'ends')::time - (new_row->>'starts')::time
          + CASE WHEN (new_row->>'ends')::time <= (new_row->>'starts')::time THEN interval '1 day' ELSE interval '0' END)) / 60 THEN
      RAISE EXCEPTION 'CAP_INVALID_BREAKS';
    END IF;
  END IF;

  record_key := coalesce(record_key, new_row->>key_col);
  INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, request_id, before, after)
  VALUES (p_sector, p_entity, record_key, p_operation, coalesce((new_row->>'revision')::integer, (old_row->>'revision')::integer + 1), actor, p_request_id, old_row, new_row);
  result := jsonb_build_object('entity', p_entity, 'operation', p_operation, 'record', new_row,
    'revision', (new_row->>'revision')::integer, 'request_id', p_request_id);
  IF warnings <> '[]'::jsonb THEN result := result || jsonb_build_object('warnings', warnings); END IF;
  INSERT INTO private.cap_command_receipts(actor_id, request_id, sector_id, payload_hash, response)
  VALUES (actor, p_request_id, p_sector, payload_hash, result);
  RETURN result;
END $function$;

-- ------------------------------------------------------------------ funções expostas ao frontend
CREATE FUNCTION public.cap_command_v1(p_request_id uuid, p_entity text, p_operation text, p_payload jsonb, p_expected_revision integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $function$
  SELECT private.cap_command(private.ws_requested_sector(), p_request_id, p_entity, p_operation, p_payload, p_expected_revision);
$function$;

-- Assistente: grava vários comandos numa transação (tudo ou nada). {"items":[{"entity","operation","payload","expected_revision"}]}
CREATE FUNCTION public.cap_setup_v1(p_request_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); item jsonb; i integer := 0; results jsonb := '[]'::jsonb;
BEGIN
  PERFORM private.cap_require(s, 'configure');
  IF p_request_id IS NULL OR jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'CAP_INVALID_COMMAND';
  END IF;
  FOR item IN SELECT x FROM jsonb_array_elements(p_payload->'items') x LOOP
    i := i + 1;
    results := results || jsonb_build_array(private.cap_command(s,
      md5(p_request_id::text || '/' || i::text)::uuid, item->>'entity', coalesce(item->>'operation', 'save'),
      item->'payload', nullif(item->>'expected_revision', '')::integer));
  END LOOP;
  RETURN jsonb_build_object('request_id', p_request_id, 'count', i, 'results', results);
END $function$;

CREATE FUNCTION public.cap_board_v1(p_date date, p_shift_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); line record; per_cover integer;
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF p_date IS NULL OR p_shift_code !~ '^T[1-3]$' THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  per_cover := coalesce((SELECT c.pieces_per_cover FROM public.cap_settings c WHERE c.sector_id = s), 380);
  SELECT * INTO line FROM private.cap_line(s, p_date, p_date) l WHERE l.shift_code = p_shift_code;
  RETURN jsonb_build_object('date', p_date, 'shift_code', p_shift_code, 'pieces_per_cover', per_cover,
    'machines', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.stage_order, c.machine_name)
       FROM private.cap_compute(s, p_date, p_date) c WHERE c.shift_code = p_shift_code), '[]'::jsonb),
    'stages', coalesce(line.stages, '[]'::jsonb), 'bottleneck', line.bottleneck,
    'line_capacity', line.line_capacity, 'line_covers', round(line.line_capacity / per_cover, 2),
    'suggestions', private.cap_suggest(s, p_date, p_shift_code));
END $function$;

CREATE FUNCTION public.cap_calendar_v1(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); tz text; perms jsonb; full_detail boolean;
BEGIN
  perms := private.cap_require(s, 'view');
  -- Quem só vê capacidade enxerga "ausencia", sem tipo nem nota (mesma regra do hr_workspace_snapshot).
  full_detail := (perms->>'manage')::boolean;
  tz := coalesce((SELECT c.timezone FROM public.cap_settings c WHERE c.sector_id = s), 'America/Sao_Paulo');
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN RAISE EXCEPTION 'CAP_INVALID_RANGE'; END IF;
  RETURN jsonb_build_object('from', p_from, 'to', p_to,
    'absences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'operator_id', a.operator_id, 'operator_name', o.name,
        'kind', CASE WHEN full_detail THEN a.kind ELSE 'ausencia' END, 'starts_at', lower(a.period), 'ends_at', upper(a.period),
        'days', a.days, 'status', a.status, 'justified', CASE WHEN full_detail THEN a.justified END,
        'note', CASE WHEN full_detail THEN a.note END, 'revision', a.revision) ORDER BY lower(a.period), o.name)
      FROM public.cap_absences a JOIN public.operators o ON o.id = a.operator_id
      WHERE a.sector_id = s AND a.status <> 'cancelada'
        AND a.period && tstzrange(p_from::timestamp AT TIME ZONE tz, (p_to + 1)::timestamp AT TIME ZONE tz)), '[]'::jsonb),
    'days', coalesce((SELECT jsonb_agg(jsonb_build_object('date', l.work_date, 'shift_code', l.shift_code,
        'line_capacity', l.line_capacity, 'bottleneck', l.bottleneck) ORDER BY l.work_date, l.shift_code)
      FROM private.cap_line(s, p_from, p_to) l), '[]'::jsonb));
END $function$;

CREATE FUNCTION public.cap_simulate_v1(p_from date, p_to date, p_events jsonb, p_fractions jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector();
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 31 THEN RAISE EXCEPTION 'CAP_INVALID_RANGE'; END IF;
  IF jsonb_typeof(coalesce(p_events, '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_events, '[]'::jsonb)) > 200
     OR jsonb_typeof(coalesce(p_fractions, '{}'::jsonb)) <> 'object' THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  RETURN jsonb_build_object('from', p_from, 'to', p_to,
    'days', coalesce((SELECT jsonb_agg(jsonb_build_object('date', b.work_date, 'shift_code', b.shift_code,
        'before', jsonb_build_object('line_capacity', b.line_capacity, 'bottleneck', b.bottleneck, 'stages', b.stages),
        'after', jsonb_build_object('line_capacity', a.line_capacity, 'bottleneck', a.bottleneck, 'stages', a.stages),
        'loss_pieces', round(b.line_capacity - a.line_capacity, 1)) ORDER BY b.work_date, b.shift_code)
      FROM private.cap_line(s, p_from, p_to, '[]'::jsonb, coalesce(p_fractions, '{}'::jsonb)) b
      JOIN private.cap_line(s, p_from, p_to, coalesce(p_events, '[]'::jsonb), coalesce(p_fractions, '{}'::jsonb)) a
        ON a.work_date = b.work_date AND a.shift_code = b.shift_code), '[]'::jsonb));
END $function$;

-- Marcador de release: o frontend só mostra telas novas quando o esquema estiver completo.
CREATE FUNCTION public.get_capacity_engine_release_state()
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

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['private.cap_unit(text)','private.cap_permissions(uuid)','private.cap_require(uuid,text)','private.cap_machine_in_sector(uuid,uuid)',
    'private.cap_shift_windows(uuid,date,date)','private.cap_compute(uuid,date,date,jsonb)','private.cap_line(uuid,date,date,jsonb,jsonb)',
    'private.cap_suggest(uuid,date,text,jsonb,jsonb)','private.cap_command(uuid,uuid,text,text,jsonb,integer)',
    'public.cap_command_v1(uuid,text,text,jsonb,integer)','public.cap_setup_v1(uuid,jsonb)','public.cap_board_v1(date,text)',
    'public.cap_calendar_v1(date,date)','public.cap_simulate_v1(date,date,jsonb,jsonb)','public.get_capacity_engine_release_state()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.cap_command_v1(uuid,text,text,jsonb,integer), public.cap_setup_v1(uuid,jsonb),
      public.cap_board_v1(date,text), public.cap_calendar_v1(date,date), public.cap_simulate_v1(date,date,jsonb,jsonb),
      public.get_capacity_engine_release_state() TO authenticated;
  END IF;
END $grants$;
