-- Motor de capacidade, etapa 6: a Capacidade nasce dos lotes carregados no PCP.
--   Regra: para passar a meta da Embalagem (1.500 peças no turno), cada etapa precisa atender as peças que passam por ela,
--   lidas do roteiro de cada peça do lote. Chapas e metros são só a unidade da máquina: chapas por peça vêm do plano de corte
--   do lote e metros por peça, da borda das peças. A etapa que recebe parte das peças (Marcenaria, Usinagem) entra na conta na
--   proporção dela: nem soma em outra etapa, nem limita a linha pelo número cheio.
--   1. cap_lot_plans guarda, uma vez por lote, a carga por etapa e o resumo do plano de corte. As telas leem daqui: nenhuma
--      varredura de peças a cada abertura e nenhum gatilho nas tabelas da Coleta.
--   2. O setor escolhe os lotes do cálculo (um, vários ou automático = todos os abertos).
--   3. A meta cadastrada manda: célula com meta própria usa a dela, e a eficiência não desconta mais a meta.
--   4. Marcenaria ganha etapa própria, antes da Separação, e quem está na escala leva o nível de habilidade.
-- Reversão: supabase/rollbacks/20261224213000_capacity_engine_lots_v6.sql (tipos e habilidades gravados ficam).
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.cap_settings
  ADD COLUMN IF NOT EXISTS lot_mode text NOT NULL DEFAULT 'auto' CHECK (lot_mode IN ('auto','manual')),
  ADD COLUMN IF NOT EXISTS lot_batches uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(lot_batches) <= 40),
  ADD COLUMN IF NOT EXISTS cut_settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(cut_settings) = 'object');

-- Sem chave estrangeira para promob_import_batches: a importação e a exclusão de lotes não esperam por esta tabela.
CREATE TABLE public.cap_lot_plans (
  batch_id uuid PRIMARY KEY,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  pieces integer NOT NULL CHECK (pieces >= 0),
  source_parts integer,               -- total de peças da importação quando o plano foi feito
  route_load jsonb NOT NULL,          -- peças do lote em cada operação do roteiro, metros de borda e área
  cut jsonb,                          -- resumo do plano de corte (chapas, aproveitamento, sobra e perda por material)
  computed_at timestamptz NOT NULL DEFAULT now(),
  computed_by uuid
);
CREATE INDEX cap_lot_plans_sector ON public.cap_lot_plans(sector_id);
ALTER TABLE public.cap_lot_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cap_lot_plans FROM PUBLIC;

-- ------------------------------------------------------------------ 1. lotes e roteiro
-- Operação do roteiro atendida por cada etapa. A Montagem de módulo não existe no roteiro e
-- recebe todas as peças. Célula que o roteiro não identifica ('other') fica sem necessidade calculada e não limita a linha.
CREATE FUNCTION private.cap_route_key(p_stage text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE p_stage WHEN 'corte' THEN 'cut' WHEN 'colagem' THEN 'edge' WHEN 'furacao' THEN 'drill' WHEN 'usinagem' THEN 'machining'
    WHEN 'marcenaria' THEN 'joinery' WHEN 'separacao' THEN 'separation' WHEN 'embalagem' THEN 'packaging'
    ELSE CASE WHEN p_stage LIKE 'montagem%' THEN 'all' ELSE 'other' END END;
$function$;

-- Usinagem CNC faz canal, cavas e perfis. Peça com cava (Maranello, Sorrento) segue para a Marcenaria colar a fita na cava.
CREATE FUNCTION private.cap_lot_route_load(p_batch uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('all', count(*), 'cut', count(*) FILTER (WHERE 'cut' = ANY (x.r)), 'edge', count(*) FILTER (WHERE 'edge' = ANY (x.r)),
    'drill', count(*) FILTER (WHERE 'drill' = ANY (x.r)),
    'machining', count(*) FILTER (WHERE x.r && ARRAY['cnc','canal','maranello','portajoias','sorrento','usi_especial','rasgo_freggio']),
    'joinery', count(*) FILTER (WHERE x.r && ARRAY['joinery','maranello','sorrento'] OR x.cava),
    'separation', count(*) FILTER (WHERE 'separation' = ANY (x.r)), 'packaging', count(*) FILTER (WHERE 'packaging' = ANY (x.r)),
    -- peça de borda sem metragem no desenho entra pela média das peças medidas do lote
    'edge_measured', count(*) FILTER (WHERE 'edge' = ANY (x.r) AND x.m > 0),
    'edge_m', round(coalesce(sum(x.m) FILTER (WHERE 'edge' = ANY (x.r)) / nullif(count(*) FILTER (WHERE 'edge' = ANY (x.r) AND x.m > 0), 0)
      * count(*) FILTER (WHERE 'edge' = ANY (x.r)), 0)::numeric, 1),
    'cut_m2', round(coalesce(sum(x.a) FILTER (WHERE 'cut' = ANY (x.r)), 0)::numeric, 2))
  FROM (SELECT coalesce(p.route_steps, '{}') AS r, coalesce(p.color, '') ILIKE '%cava%' AS cava, coalesce(li.edge_meters, 0) AS m, p.width * p.height / 1000000.0 AS a
    FROM public.production_pieces p LEFT JOIN public.production_lot_items li ON li.id = p.legacy_production_lot_item_id
    WHERE p.pcp_import_batch_id = p_batch AND coalesce(p.is_active, true) AND NOT coalesce(p.is_replacement, false)) x;
$function$;

-- O que ainda falta em cada operação, pelas etapas já concluídas de cada peça. Peça embalada não deve mais nada.
CREATE FUNCTION private.cap_lot_route_pending(p_batch uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('all', count(*), 'cut', count(*) FILTER (WHERE 'cut' = ANY (x.r) AND NOT 'cut' = ANY (x.f)),
    'edge', count(*) FILTER (WHERE 'edge' = ANY (x.r) AND NOT 'edge' = ANY (x.f)), 'drill', count(*) FILTER (WHERE 'drill' = ANY (x.r) AND NOT 'drill' = ANY (x.f)),
    'machining', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest(x.r) s WHERE s = ANY (ARRAY['cnc','canal','maranello','portajoias','sorrento','usi_especial','rasgo_freggio'])
      AND NOT s = ANY (x.f))),
    'joinery', count(*) FILTER (WHERE (x.r && ARRAY['joinery','maranello','sorrento'] OR x.cava) AND NOT x.f && ARRAY['joinery','separation']),
    'separation', count(*) FILTER (WHERE 'separation' = ANY (x.r) AND NOT 'separation' = ANY (x.f)), 'packaging', count(*) FILTER (WHERE 'packaging' = ANY (x.r)))
  FROM (SELECT coalesce(p.route_steps, '{}') AS r, coalesce(p.completed_steps, '{}') AS f, coalesce(p.color, '') ILIKE '%cava%' AS cava
    FROM public.production_pieces p
    WHERE p.pcp_import_batch_id = p_batch AND coalesce(p.is_active, true) AND NOT coalesce(p.is_replacement, false)
      AND NOT 'packaging' = ANY (coalesce(p.completed_steps, '{}'))) x;
$function$;

-- Lotes do setor da sessão. "chosen" = os que entram na conta: os pedidos (p_batches), os salvos pelo setor ou, no automático,
-- todos os abertos. Escolha salva só com lotes já encerrados volta para o automático.
CREATE FUNCTION private.cap_lot_scope(p_sector uuid, p_batches uuid[] DEFAULT NULL)
RETURNS TABLE (batch_id uuid, code text, imported_on date, pieces integer, pending integer, open boolean, chosen boolean, mode text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  WITH conf AS (
    SELECT coalesce(c.lot_mode, 'auto') AS lot_mode, coalesce(c.lot_batches, '{}'::uuid[]) AS lot_batches FROM (SELECT 1) one LEFT JOIN public.cap_settings c ON c.sector_id = p_sector
  ), lot AS (
    SELECT b.id, btrim(b.general_lot_code) AS code, (b.imported_at AT TIME ZONE 'America/Sao_Paulo')::date AS imported_on,
      greatest(coalesce(b.total_parts, 0), 0) AS pieces, greatest(coalesce(b.pending_parts, b.total_parts, 0), 0) AS pending,
      b.production_closed_at IS NULL AND b.production_completed_at IS NULL AND NOT coalesce(b.production_archived, false) AND coalesce(b.status, '') = 'processed' AS open
    FROM sector_workspace.promob_import_batches b
    WHERE private.ws_requested_sector() = p_sector AND nullif(btrim(b.general_lot_code), '') IS NOT NULL
  ), want AS (
    SELECT CASE WHEN p_batches IS NOT NULL THEN 'preview'
      WHEN conf.lot_mode = 'manual' AND EXISTS (SELECT 1 FROM lot l WHERE l.open AND l.id = ANY (conf.lot_batches)) THEN 'manual' ELSE 'auto' END AS mode,
      coalesce(p_batches, conf.lot_batches) AS ids FROM conf
  )
  SELECT l.id, l.code, l.imported_on, l.pieces, l.pending, l.open,
    CASE want.mode WHEN 'auto' THEN l.open WHEN 'manual' THEN l.open AND l.id = ANY (want.ids) ELSE l.id = ANY (want.ids) END, want.mode
  FROM lot l CROSS JOIN want;
$function$;

-- Quanto cada etapa trabalha por peça embalada, na unidade dela (peças, metros ou chapas), nos lotes da conta. Lote com mais
-- peças pendentes pesa mais. Etapa sem dado (chapas antes do plano de corte, metros que não
-- são de borda, célula fora do roteiro) fica de fora; sem lotes, devolve {}.
CREATE FUNCTION private.cap_lot_fractions(p_sector uuid, p_batches uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  WITH lot AS (
    SELECT p.route_load AS load, (p.cut->>'sheets')::numeric AS sheets, p.pieces::numeric AS pieces,
      CASE WHEN sum(s.pending) OVER () > 0 THEN s.pending ELSE p.pieces END::numeric AS weight
    FROM private.cap_lot_scope(p_sector, p_batches) s JOIN public.cap_lot_plans p ON p.batch_id = s.batch_id AND p.sector_id = p_sector
    WHERE s.chosen AND p.pieces > 0
  ), stage AS (
    SELECT DISTINCT t.stage_code, t.unit, private.cap_route_key(t.stage_code) AS key FROM public.cap_machine_types t WHERE t.sector_id = p_sector AND t.active
  )
  SELECT coalesce(jsonb_object_agg(q.stage_code, q.per_piece) FILTER (WHERE q.per_piece IS NOT NULL), '{}'::jsonb) FROM (
    SELECT v.stage_code, round(sum(v.weight * v.per_piece) / nullif(sum(v.weight) FILTER (WHERE v.per_piece IS NOT NULL), 0), 6) AS per_piece
    FROM (SELECT s.stage_code, l.weight, CASE s.unit WHEN 'chapas' THEN CASE WHEN s.key = 'cut' THEN l.sheets END
        WHEN 'metros' THEN CASE WHEN s.key = 'edge' AND ((l.load->>'edge_m')::numeric > 0 OR (l.load->>'edge')::numeric = 0) THEN (l.load->>'edge_m')::numeric END
        ELSE (l.load->>s.key)::numeric END / l.pieces AS per_piece
      FROM stage s CROSS JOIN lot l) v GROUP BY 1) q;
$function$;

-- ------------------------------------------------------------------ 2. meta manda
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
    coalesce(m.crew_required, mt.crew_required)::integer AS crew, mt.crew_curve, mt.default_efficiency, m.shift_codes,
    coalesce((SELECT c.goal_mode FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id = c.id AND sc.sector_id = p_sector
      WHERE btrim(c.name) = btrim(pm.cell_name) LIMIT 1), 'cell') AS goal_mode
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
        WHERE m2.cell_key = t.cell_key AND m2.unit = t.unit AND (m2.shift_codes IS NULL OR t.shift_code = ANY (m2.shift_codes))) x
      WHERE cg.cell_key = t.cell_key AND cg.shift_code = t.shift_code AND cg.unit = t.unit AND cg.target > 0 AND x.share > 0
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
    coalesce(m.target_rate, m.fallback_rate) AS rate,
    CASE WHEN m.target_rate IS NOT NULL THEN m.goal_src ELSE coalesce(m.fallback_source, 'sem_taxa') END AS rate_src,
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

-- p_fractions: quanto cada etapa trabalha por peça da linha, na unidade dela ({"corte":0.067,"colagem":1.67,"usinagem":0.27}).
-- NULL = lotes da conta do setor; {} = sem lotes (só etapas na unidade da linha entram, uma peça para uma peça).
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
  (array_agg(e.stage_code ORDER BY e.line_equivalent ASC NULLS FIRST, e.stage_order) FILTER (WHERE e.comparable))[1],
  round(min(e.line_equivalent) FILTER (WHERE e.comparable), 1)
FROM eq e GROUP BY 1, 2 ORDER BY 1, 2;
$function$;

-- ------------------------------------------------------------------ 3. telas
-- Lotes da conta com a situação do plano, para a tela saber o que ainda precisa calcular.
CREATE FUNCTION private.cap_lot_list(p_sector uuid, p_batches uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('mode', coalesce((SELECT max(s.mode) FROM private.cap_lot_scope(p_sector, p_batches) s), 'auto'),
    'cut_settings', coalesce((SELECT c.cut_settings FROM public.cap_settings c WHERE c.sector_id = p_sector), '{}'::jsonb),
    'lots', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', s.batch_id, 'code', s.code, 'imported_on', s.imported_on, 'pieces', s.pieces, 'pending', s.pending,
        'open', s.open, 'chosen', s.chosen, 'planned', p.batch_id IS NOT NULL, 'sheets', (p.cut->>'sheets')::numeric, 'cut_yield', (p.cut->>'yield')::numeric,
        'cut_version', (p.cut->>'version')::integer, 'stale', p.source_parts IS DISTINCT FROM s.pieces, 'route_load', p.route_load) ORDER BY s.imported_on DESC, s.code DESC)
      FROM private.cap_lot_scope(p_sector, p_batches) s LEFT JOIN public.cap_lot_plans p ON p.batch_id = s.batch_id AND p.sector_id = p_sector
      WHERE s.open OR s.chosen), '[]'::jsonb));
$function$;

-- Painel do turno pelos lotes. p_batches só simula (não grava): a escolha do setor muda em cap_lot_scope_save_v1.
CREATE FUNCTION public.cap_board_v2(p_date date, p_shift_code text, p_batches uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); line record; per_cover integer; fractions jsonb;
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF p_date IS NULL OR p_shift_code !~ '^T[1-3]$' OR cardinality(p_batches) > 40 THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  per_cover := coalesce((SELECT c.pieces_per_cover FROM public.cap_settings c WHERE c.sector_id = s), 380);
  fractions := private.cap_lot_fractions(s, p_batches);
  SELECT * INTO line FROM private.cap_line(s, p_date, p_date, '[]'::jsonb, fractions) l WHERE l.shift_code = p_shift_code;
  RETURN jsonb_build_object('date', p_date, 'shift_code', p_shift_code, 'pieces_per_cover', per_cover,
    'machines', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.stage_order, c.machine_name)
       FROM private.cap_compute(s, p_date, p_date) c WHERE c.shift_code = p_shift_code), '[]'::jsonb),
    'stages', coalesce(line.stages, '[]'::jsonb), 'bottleneck', line.bottleneck,
    'line_capacity', line.line_capacity, 'line_covers', round(line.line_capacity / per_cover, 2),
    'by_lot', fractions <> '{}'::jsonb, 'lots', private.cap_lot_list(s, p_batches));
END $function$;

-- Remanejamentos refazem a linha uma vez por candidato: consulta à parte, para os números do turno aparecerem antes.
CREATE FUNCTION public.cap_board_suggestions_v1(p_date date, p_shift_code text, p_batches uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector();
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF p_date IS NULL OR p_shift_code !~ '^T[1-3]$' OR cardinality(p_batches) > 40 THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  RETURN private.cap_suggest(s, p_date, p_shift_code, '[]'::jsonb, private.cap_lot_fractions(s, p_batches));
END $function$;

-- Prazo dos lotes: o que falta em cada etapa e o que ela tem disponível em cada turno (com férias, ausências e feriados).
-- A tela faz a conta do dia em que termina. Consulta à parte, para o painel não esperar por ela.
CREATE FUNCTION public.cap_lot_forecast_v1(p_from date, p_days integer DEFAULT 14, p_batches uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); pending jsonb;
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF p_from IS NULL OR p_days IS NULL OR p_days NOT BETWEEN 1 AND 31 OR cardinality(p_batches) > 40 THEN RAISE EXCEPTION 'CAP_INVALID_RANGE'; END IF;
  WITH lot AS MATERIALIZED (
    SELECT p.route_load AS load, (p.cut->>'sheets')::numeric AS sheets, private.cap_lot_route_pending(x.batch_id) AS miss
    FROM private.cap_lot_scope(s, p_batches) x JOIN public.cap_lot_plans p ON p.batch_id = x.batch_id AND p.sector_id = s WHERE x.chosen
  ), stage AS (
    SELECT t.stage_code, min(t.unit) AS unit, min(t.stage_order) AS stage_order FROM public.cap_machine_types t
    WHERE t.sector_id = s AND t.active AND EXISTS (SELECT 1 FROM public.cap_machines m WHERE m.machine_type_id = t.id AND m.active) GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object('stage_code', q.stage_code, 'unit', q.unit, 'required_pieces', q.req, 'pending_pieces', q.miss,
      'required', q.req_units, 'pending', q.miss_units) ORDER BY q.stage_order, q.stage_code) INTO pending
  FROM (SELECT st.stage_code, st.unit, st.stage_order, sum((l.load->>k.key)::numeric) AS req, sum((l.miss->>k.key)::numeric) AS miss,
      round(sum(u.total), 1) AS req_units, round(sum(u.total * coalesce((l.miss->>k.key)::numeric / nullif((l.load->>k.key)::numeric, 0), 0)), 1) AS miss_units
    FROM stage st CROSS JOIN lot l CROSS JOIN LATERAL (SELECT private.cap_route_key(st.stage_code) AS key) k
    CROSS JOIN LATERAL (SELECT CASE st.unit WHEN 'metros' THEN CASE WHEN k.key = 'edge' THEN (l.load->>'edge_m')::numeric END
        WHEN 'chapas' THEN CASE WHEN k.key = 'cut' THEN l.sheets END ELSE (l.load->>k.key)::numeric END AS total) u
    GROUP BY 1, 2, 3) q;
  RETURN jsonb_build_object('from', p_from, 'days', p_days, 'stages', coalesce(pending, '[]'::jsonb),
    'shifts', CASE WHEN pending IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('date', l.work_date, 'shift_code', l.shift_code,
        'available', (SELECT jsonb_object_agg(x->>'stage_code', (x->>'available')::numeric) FROM jsonb_array_elements(l.stages) x),
        'full', (SELECT jsonb_object_agg(x->>'stage_code', (x->>'nominal')::numeric) FROM jsonb_array_elements(l.stages) x)) ORDER BY l.work_date, l.shift_code)
      FROM private.cap_line(s, p_from, p_from + p_days - 1, '[]'::jsonb, '{}'::jsonb) l), '[]'::jsonb) END);
END $function$;

-- Peças do lote agrupadas por material, espessura e medida, para o plano de corte. Sem cliente, pedido ou código.
CREATE FUNCTION public.cap_lot_pieces_v1(p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector();
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF NOT EXISTS (SELECT 1 FROM private.cap_lot_scope(s) x WHERE x.batch_id = p_batch) THEN RAISE EXCEPTION 'CAP_NOT_FOUND'; END IF;
  RETURN jsonb_build_object('batch_id', p_batch, 'cut_settings', coalesce((SELECT c.cut_settings FROM public.cap_settings c WHERE c.sector_id = s), '{}'::jsonb),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('material', g.material, 'thickness', g.thickness, 'pieces', g.pieces) ORDER BY g.material, g.thickness) FROM (
      SELECT z.material, z.thickness, jsonb_agg(jsonb_build_array(z.width, z.height, z.n) ORDER BY z.width DESC, z.height DESC) AS pieces FROM (
        SELECT btrim(coalesce(p.material, '')) AS material, p.thickness, p.width, p.height, count(*) AS n FROM public.production_pieces p
        WHERE p.pcp_import_batch_id = p_batch AND coalesce(p.is_active, true) AND NOT coalesce(p.is_replacement, false) AND 'cut' = ANY (coalesce(p.route_steps, '{}'))
        GROUP BY 1, 2, 3, 4) z GROUP BY 1, 2) g), '[]'::jsonb));
END $function$;

-- Guarda o plano do lote. A carga por etapa é sempre contada aqui; do plano de corte (calculado no computador de quem abriu)
-- só entra o resumo, e só se bater com as peças e a área que o banco conhece.
CREATE FUNCTION public.cap_lot_plan_save_v1(p_batch uuid, p_cut jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); load jsonb; cut jsonb; parts integer; saved public.cap_lot_plans;
BEGIN
  PERFORM private.cap_require(s, 'view');
  SELECT x.pieces INTO parts FROM private.cap_lot_scope(s) x WHERE x.batch_id = p_batch;
  IF NOT FOUND THEN RAISE EXCEPTION 'CAP_NOT_FOUND'; END IF;
  load := private.cap_lot_route_load(p_batch);
  IF p_cut IS NOT NULL THEN
    IF jsonb_typeof(p_cut) <> 'object' OR length(p_cut::text) > 200000 OR jsonb_typeof(p_cut->'materials') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
    SELECT jsonb_build_object('version', (p_cut->>'version')::integer, 'pieces', sum(m.pieces), 'sheets', sum(m.sheets),
        'area_m2', round(sum(m.area_m2), 2), 'offcut_m2', round(sum(m.offcut_m2), 2), 'scrap_m2', round(sum(m.scrap_m2), 2),
        'offcut_pieces', coalesce(sum(m.pieces) FILTER (WHERE m.from_offcut), 0),
        'yield', round(sum(m.area_m2) FILTER (WHERE NOT m.from_offcut) / nullif(sum(m.sheets * m.sheet_m2), 0), 4),
        'materials', jsonb_agg(jsonb_build_object('material', left(m.material, 120), 'thickness', m.thickness, 'pieces', m.pieces, 'sheets', m.sheets, 'sheet_m2', m.sheet_m2,
          'area_m2', m.area_m2, 'offcut_m2', m.offcut_m2, 'scrap_m2', m.scrap_m2, 'grain', m.grain, 'from_offcut', m.from_offcut) ORDER BY m.sheets DESC, m.area_m2 DESC))
      INTO cut
      FROM jsonb_to_recordset(p_cut->'materials') m(material text, thickness numeric, pieces integer, sheets integer, sheet_m2 numeric, area_m2 numeric, offcut_m2 numeric,
        scrap_m2 numeric, grain boolean, from_offcut boolean)
      HAVING bool_and(m.pieces > 0 AND m.sheets BETWEEN 0 AND m.pieces AND m.sheet_m2 BETWEEN 1 AND 20 AND m.area_m2 >= 0 AND m.offcut_m2 >= 0 AND m.scrap_m2 >= 0
        AND (m.from_offcut OR m.area_m2 <= m.sheets * m.sheet_m2 * 1.0001) AND NOT (m.from_offcut AND m.sheets > 0));
    IF cut IS NULL OR (cut->>'pieces')::integer IS DISTINCT FROM (load->>'cut')::integer
      OR abs((cut->>'area_m2')::numeric - (load->>'cut_m2')::numeric) > greatest(0.5, (load->>'cut_m2')::numeric * 0.005) THEN RAISE EXCEPTION 'CAP_CUT_MISMATCH'; END IF;
  END IF;
  INSERT INTO public.cap_lot_plans AS n (batch_id, sector_id, pieces, source_parts, route_load, cut, computed_by) VALUES (p_batch, s, (load->>'all')::integer, parts, load, cut, auth.uid())
  ON CONFLICT (batch_id) DO UPDATE SET sector_id = s, pieces = excluded.pieces, source_parts = excluded.source_parts, route_load = excluded.route_load,
    cut = coalesce(excluded.cut, CASE WHEN n.route_load->'cut' = excluded.route_load->'cut' THEN n.cut END), computed_at = now(), computed_by = excluded.computed_by
  RETURNING * INTO saved;
  RETURN jsonb_build_object('batch_id', saved.batch_id, 'pieces', saved.pieces, 'route_load', saved.route_load, 'sheets', (saved.cut->>'sheets')::integer);
END $function$;

-- Resumo do corte por material dos lotes da conta (aberto só quando a pessoa pede o detalhe).
CREATE FUNCTION public.cap_lot_plans_v1(p_batches uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector();
BEGIN
  PERFORM private.cap_require(s, 'view');
  IF cardinality(p_batches) > 40 THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', x.batch_id, 'code', x.code, 'pieces', p.pieces, 'route_load', p.route_load, 'cut', p.cut, 'computed_at', p.computed_at) ORDER BY x.code)
    FROM private.cap_lot_scope(s, p_batches) x JOIN public.cap_lot_plans p ON p.batch_id = x.batch_id AND p.sector_id = s WHERE x.chosen), '[]'::jsonb);
END $function$;

-- Escolha dos lotes e ajustes do corte, válidos para o setor inteiro.
CREATE FUNCTION public.cap_lot_scope_save_v1(p_mode text, p_batches uuid[] DEFAULT '{}', p_cut jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid := private.ws_requested_sector(); before_row jsonb; after_row jsonb; ids uuid[]; k record;
BEGIN
  PERFORM private.cap_require(s, 'manage');
  IF p_mode IS NULL OR p_mode NOT IN ('auto','manual') OR cardinality(p_batches) > 40 THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
  SELECT coalesce(array_agg(DISTINCT x.batch_id), '{}') INTO ids FROM private.cap_lot_scope(s) x WHERE x.open AND x.batch_id = ANY (coalesce(p_batches, '{}'));
  IF p_mode = 'manual' AND cardinality(ids) = 0 THEN RAISE EXCEPTION 'CAP_LOTS_REQUIRED'; END IF;
  IF p_cut IS NOT NULL THEN
    IF jsonb_typeof(p_cut) <> 'object' THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
    FOR k IN SELECT * FROM jsonb_each(p_cut) LOOP
      IF jsonb_typeof(k.value) <> 'number' OR NOT (CASE k.key WHEN 'kerf' THEN (k.value)::text::numeric BETWEEN 0 AND 12 WHEN 'trim' THEN (k.value)::text::numeric BETWEEN 0 AND 60
        WHEN 'offcutLength' THEN (k.value)::text::numeric BETWEEN 50 AND 2750 WHEN 'offcutWidth' THEN (k.value)::text::numeric BETWEEN 50 AND 1850 ELSE false END)
      THEN RAISE EXCEPTION 'CAP_INVALID_COMMAND'; END IF;
    END LOOP;
  END IF;
  SELECT to_jsonb(c) INTO before_row FROM public.cap_settings c WHERE c.sector_id = s FOR UPDATE;
  INSERT INTO public.cap_settings AS c (sector_id, lot_mode, lot_batches, cut_settings, updated_by) VALUES (s, p_mode, ids, coalesce(p_cut, '{}'), auth.uid())
  ON CONFLICT (sector_id) DO UPDATE SET lot_mode = excluded.lot_mode, lot_batches = excluded.lot_batches, cut_settings = coalesce(p_cut, c.cut_settings),
    updated_by = excluded.updated_by, updated_at = now() RETURNING to_jsonb(c) INTO after_row;
  -- serra ou refilo diferentes: os planos guardados deixam de valer e são refeitos na próxima abertura
  IF before_row->'cut_settings' IS DISTINCT FROM after_row->'cut_settings' THEN UPDATE public.cap_lot_plans SET cut = NULL WHERE sector_id = s; END IF;
  INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, before, after)
  VALUES (s, 'lot_scope', s::text, 'save', (after_row->>'revision')::integer, auth.uid(), before_row, after_row);
  RETURN private.cap_lot_list(s);
END $function$;

-- ------------------------------------------------------------------ 4. Marcenaria com etapa própria
CREATE OR REPLACE FUNCTION private.cap_stage_for_cell(p_cell text)
RETURNS TABLE (stage_code text, stage_order smallint) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE WHEN n.k ~ 'corte|seccion|nesting' THEN 'corte' WHEN n.k ~ 'bordo|borda|colad|colagem' THEN 'colagem' WHEN n.k ~ 'fura' THEN 'furacao'
      WHEN n.k ~ 'usinag|cnc' THEN 'usinagem' WHEN n.k ~ 'separa' THEN 'separacao' WHEN n.k ~ 'embala' THEN 'embalagem'
      WHEN length(n.slug) >= 2 THEN n.slug ELSE 'etapa' END,
    (CASE WHEN n.k ~ 'corte|seccion|nesting' THEN 1 WHEN n.k ~ 'bordo|borda|colad|colagem' THEN 2 WHEN n.k ~ 'fura' THEN 3
      WHEN n.k ~ 'usinag|cnc' THEN 4 WHEN n.k ~ '^marcenaria' THEN 5 WHEN n.k ~ 'separa' THEN 6 WHEN n.k ~ '^montagem' THEN 7 WHEN n.k ~ 'embala' THEN 8 END)::smallint
  FROM (SELECT x.k, left(btrim(regexp_replace(x.k, '[^a-z]+', '_', 'g'), '_'), 40) AS slug
    FROM (SELECT lower(translate(btrim(coalesce(p_cell, '')), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc')) AS k) x) n;
$function$;

-- Tipo da mesma etapa ou nome; senão um novo com o nome da célula.
CREATE FUNCTION private.cap_stage_type(p_sector uuid, p_cell text, p_unit text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE found_id uuid; st record; new_order smallint;
BEGIN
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

-- O mais usado pelas outras máquinas da célula; senão o da etapa.
CREATE OR REPLACE FUNCTION private.cap_type_for_cell(p_sector uuid, p_cell text, p_unit text, p_machine uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE found_id uuid;
BEGIN
  SELECT m.machine_type_id INTO found_id FROM public.cap_machines m
    JOIN public.production_machines pm ON pm.id = m.machine_id AND pm.active
    JOIN public.cap_machine_types t ON t.id = m.machine_type_id AND t.active
    WHERE m.sector_id = p_sector AND m.active AND m.machine_id <> p_machine AND btrim(pm.cell_name) = btrim(p_cell)
    GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1;
  IF found_id IS NOT NULL THEN RETURN found_id; END IF;
  RETURN private.cap_stage_type(p_sector, p_cell, p_unit);
END $function$;

-- ------------------------------------------------------------------ 3. habilidades de quem está na escala da máquina
CREATE FUNCTION private.cap_carry_skills(p_machine uuid, p_from uuid, p_to uuid)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $function$
  WITH moved AS (
    INSERT INTO public.cap_skills AS n (sector_id, operator_id, machine_type_id, level, valid_until, updated_by)
    SELECT DISTINCT ON (k.operator_id) k.sector_id, k.operator_id, p_to, k.level, k.valid_until, auth.uid()
    FROM public.cap_skills k
    WHERE k.machine_type_id = p_from AND p_from <> p_to AND (k.machine_id IS NULL OR k.machine_id = p_machine)
      AND EXISTS (SELECT 1 FROM public.cap_staffing s WHERE s.machine_id = p_machine AND s.operator_id = k.operator_id AND s.sector_id = k.sector_id
        AND (s.valid_until IS NULL OR s.valid_until >= private.cap_sector_today(s.sector_id)))
      AND NOT EXISTS (SELECT 1 FROM public.cap_skills x WHERE x.operator_id = k.operator_id AND x.machine_type_id = p_to)
    ORDER BY k.operator_id, (k.machine_id IS NOT NULL) DESC
    ON CONFLICT DO NOTHING RETURNING n.*
  ), logged AS (
    INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, after)
    SELECT m.sector_id, 'skill', m.id::text, 'save', m.revision, auth.uid(), to_jsonb(m) FROM moved m RETURNING 1
  )
  SELECT count(*)::integer FROM logged;
$function$;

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
    PERFORM private.cap_carry_skills(NEW.id, (before_row->>'machine_type_id')::uuid, type_id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cap: máquina % não entrou no cálculo da capacidade: %', NEW.id, SQLERRM;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261224213000', 'release_version', '20261224_capacity_engine_lots_v6',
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
      AND (SELECT count(*) = 7 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_board_v2','cap_board_suggestions_v1','cap_lot_pieces_v1','cap_lot_plan_save_v1','cap_lot_scope_save_v1','cap_lot_forecast_v1','cap_lot_plans_v1')));
$function$;

DO $grants$
DECLARE f text; internal constant text[] := ARRAY['private.cap_route_key(text)','private.cap_lot_route_load(uuid)','private.cap_lot_route_pending(uuid)','private.cap_lot_scope(uuid,uuid[])',
    'private.cap_lot_fractions(uuid,uuid[])','private.cap_lot_list(uuid,uuid[])','private.cap_stage_type(uuid,text,text)','private.cap_carry_skills(uuid,uuid,uuid)'];
  screens constant text[] := ARRAY['public.cap_board_v2(date,text,uuid[])','public.cap_board_suggestions_v1(date,text,uuid[])','public.cap_lot_forecast_v1(date,integer,uuid[])','public.cap_lot_pieces_v1(uuid)','public.cap_lot_plan_save_v1(uuid,jsonb)',
    'public.cap_lot_plans_v1(uuid[])','public.cap_lot_scope_save_v1(text,uuid[],jsonb)'];
BEGIN
  FOREACH f IN ARRAY internal || screens LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    FOREACH f IN ARRAY internal || screens LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f); END LOOP;
    REVOKE ALL ON public.cap_lot_plans FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    FOREACH f IN ARRAY internal LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', f); END LOOP;
    REVOKE ALL ON public.cap_lot_plans FROM authenticated;
    FOREACH f IN ARRAY screens LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f); END LOOP;
  END IF;
END $grants$;

-- ------------------------------------------------------------------ 5. acerto inicial
-- Máquina da Marcenaria no tipo de outra etapa vai para o tipo dela. Escala, pessoas por máquina e metas ficam.
DO $move$
DECLARE m record; new_type uuid; after_row jsonb;
BEGIN
  FOR m IN SELECT c.*, pm.cell_name, pm.metric_unit, to_jsonb(c) AS before_row FROM public.cap_machines c
      JOIN public.production_machines pm ON pm.id = c.machine_id JOIN public.cap_machine_types t ON t.id = c.machine_type_id
      WHERE t.stage_code <> 'marcenaria' AND (SELECT s.stage_code FROM private.cap_stage_for_cell(pm.cell_name) s) = 'marcenaria' LOOP
    new_type := private.cap_stage_type(m.sector_id, m.cell_name, m.metric_unit);
    UPDATE public.cap_machines c SET machine_type_id = new_type, revision = c.revision + 1, updated_at = now()
      WHERE c.machine_id = m.machine_id RETURNING to_jsonb(c) INTO after_row;
    INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, before, after)
    VALUES (m.sector_id, 'machine', m.machine_id::text, 'save', (after_row->>'revision')::integer, m.before_row, after_row);
    PERFORM private.cap_carry_skills(m.machine_id, m.machine_type_id, new_type);
  END LOOP;
END $move$;

-- Quem já estava na escala de uma máquina que mudou de etapa antes desta migração.
DO $carry$ BEGIN
  PERFORM private.cap_carry_skills(c.machine_id, (r.before->>'machine_type_id')::uuid, c.machine_type_id)
  FROM public.cap_machines c JOIN LATERAL (
    SELECT x.before, x.after FROM private.cap_record_revisions x WHERE x.entity = 'machine' AND x.record_key = c.machine_id::text
      AND x.before IS NOT NULL AND x.before->>'machine_type_id' <> x.after->>'machine_type_id' ORDER BY x.id DESC LIMIT 1) r ON true
  WHERE (r.after->>'machine_type_id')::uuid = c.machine_type_id;
END $carry$;
NOTIFY pgrst, 'reload schema';
