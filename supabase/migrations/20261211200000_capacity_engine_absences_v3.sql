-- Motor de capacidade, etapa 3: um só cadastro de ausências.
--   1. private.cap_legacy_absence_source: lê as três fontes antigas (hr_absences, hr_vacation_requests e as ausências do
--      relatório diário manual) já no formato de cap_absences. Atestado e justificativas nunca são copiados como texto:
--      a justificativa só serve para reconhecer "atestado" no relatório manual.
--   2. private.cap_sync_legacy_absences: cópia idempotente (source_key). Linha já editada no calendário novo não é mais
--      tocada pela cópia; fonte apagada cancela a cópia que ninguém editou; sobreposição entra como cancelada com aviso.
--   3. Gatilhos nas três tabelas antigas mantêm a cópia em dia enquanto as telas antigas ainda forem usadas. O gatilho
--      nunca bloqueia a gravação antiga: erro na cópia vira aviso no log.
--   4. cap_calendar_v1 passa a devolver, por dia, a linha com todos presentes e a linha da meta, e a origem de cada ausência.
--   5. Marcador de release v3. Ao final, a cópia inicial roda uma vez.

CREATE TABLE private.cap_legacy_links (
  absence_id uuid PRIMARY KEY REFERENCES public.cap_absences(id) ON DELETE CASCADE,
  source_key text NOT NULL UNIQUE,
  synced_revision integer NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.cap_legacy_links FROM PUBLIC;

CREATE FUNCTION private.cap_name_key(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT nullif(regexp_replace(lower(translate(btrim(p_name),
    'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc')), '\s+', ' ', 'g'), '');
$function$;

CREATE FUNCTION private.cap_legacy_absence_source(p_key text DEFAULT NULL)
RETURNS TABLE (source_key text, sector_id uuid, operator_id uuid, kind text, period tstzrange, days smallint, status text,
  note text, source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
WITH tz AS (
  SELECT s.id AS sector_id, coalesce(c.timezone, 'America/Sao_Paulo') AS tz
  FROM public.sectors s LEFT JOIN public.cap_settings c ON c.sector_id = s.id
)
-- Faltas e afastamentos do RH
SELECT 'hr_absences:' || h.id, h.sector_id, e.operator_id, h.type,
  tstzrange(h.starts_at, coalesce(h.ends_at, h.expected_return_at, h.starts_at + interval '365 days'), '[)'),
  NULL::smallint,
  CASE h.status WHEN 'draft' THEN 'previa' WHEN 'cancelled' THEN 'cancelada' ELSE 'confirmada' END,
  CASE WHEN h.ends_at IS NULL AND h.expected_return_at IS NULL THEN 'Sem data de retorno: fim provisório em 1 ano' END,
  'legado:hr_absences'
FROM public.hr_absences h
LEFT JOIN public.hr_employees e ON e.id = h.employee_id
WHERE (p_key IS NULL OR p_key = 'hr_absences:' || h.id)
  AND coalesce(h.ends_at, h.expected_return_at, h.starts_at + interval '365 days') > h.starts_at
UNION ALL
-- Férias: aprovadas, em andamento ou concluídas viram confirmadas; recusadas e canceladas, canceladas; o resto, prévia
SELECT 'hr_vacation_requests:' || v.id, v.sector_id, e.operator_id, 'ferias',
  tstzrange(v.start_date::timestamp AT TIME ZONE tz.tz, (v.end_date + 1)::timestamp AT TIME ZONE tz.tz, '[)'),
  (v.end_date - v.start_date + 1)::smallint,
  CASE WHEN v.status IN ('approved','in_progress','completed') THEN 'confirmada'
       WHEN v.status IN ('rejected','cancelled') THEN 'cancelada' ELSE 'previa' END,
  NULL, 'legado:hr_vacation_requests'
FROM public.hr_vacation_requests v
JOIN tz ON tz.sector_id = v.sector_id
LEFT JOIN public.hr_employees e ON e.id = v.employee_id
WHERE (p_key IS NULL OR p_key = 'hr_vacation_requests:' || v.id)
UNION ALL
-- Ausências do relatório diário manual (o fim guardado lá é a data de retorno, exclusiva)
SELECT 'manual_daily_report_absences:' || m.id, m.sector_id, op.operator_id,
  CASE WHEN m.body->>'type' = 'afastamento' THEN 'afastamento'
       WHEN m.body->>'type' = 'parcial' THEN 'falta_parcial'
       WHEN m.body->>'reason' ~* 'atestad' THEN 'atestado' ELSE 'falta' END,
  CASE WHEN m.body->>'type' = 'parcial' THEN
         tstzrange((m.started_on + sh.starts)::timestamp AT TIME ZONE tz.tz,
           (m.started_on + sh.starts)::timestamp AT TIME ZONE tz.tz + make_interval(mins => round(hrs.h * 60)::integer), '[)')
       ELSE tstzrange(m.started_on::timestamp AT TIME ZONE tz.tz,
         (CASE WHEN m.ended_on > m.started_on THEN m.ended_on
               WHEN m.body->>'type' = 'afastamento' AND m.ended_on IS NULL THEN m.started_on + 365
               ELSE m.started_on + 1 END)::timestamp AT TIME ZONE tz.tz, '[)') END,
  NULL::smallint, 'confirmada',
  CASE WHEN m.body->>'type' = 'afastamento' AND m.ended_on IS NULL THEN 'Sem data de retorno: fim provisório em 1 ano' END,
  'legado:relatorio_diario'
FROM private.manual_daily_report_absences m
JOIN tz ON tz.sector_id = m.sector_id
CROSS JOIN LATERAL (SELECT greatest(0.25, least(24, coalesce(nullif(regexp_replace(m.body->>'hours', ',', '.'), '')::numeric, 1))) AS h) hrs
CROSS JOIN LATERAL (SELECT coalesce(
    (SELECT t.starts FROM public.cap_shift_templates t WHERE t.sector_id = m.sector_id AND t.code = private.cap_shift_code(m.body->>'shift') LIMIT 1),
    CASE private.cap_shift_code(m.body->>'shift') WHEN 'T2' THEN time '14:30' WHEN 'T3' THEN time '22:30' ELSE time '06:00' END) AS starts) sh
LEFT JOIN LATERAL (
  -- operador direto, depois o cadastro do RH, depois matrícula ou nome completo idêntico e único no setor
  SELECT coalesce(
    (SELECT o.id FROM public.operators o WHERE o.id::text = m.body->>'operator_id'),
    (SELECT e.operator_id FROM public.hr_employees e WHERE e.id::text = m.body->>'employee_id' AND e.operator_id IS NOT NULL),
    (SELECT min(o.id::text)::uuid FROM public.operators o JOIN public.sector_operators so ON so.operator_id = o.id AND so.sector_id = m.sector_id
      WHERE nullif(btrim(m.body->>'registration'), '') IS NOT NULL AND o.registration = btrim(m.body->>'registration')
      HAVING count(*) = 1),
    (SELECT min(o.id::text)::uuid FROM public.operators o JOIN public.sector_operators so ON so.operator_id = o.id AND so.sector_id = m.sector_id
      WHERE private.cap_name_key(o.name) = private.cap_name_key(m.body->>'name')
      HAVING count(*) = 1)) AS operator_id
) op ON true
WHERE (p_key IS NULL OR p_key = 'manual_daily_report_absences:' || m.id);
$function$;

CREATE FUNCTION private.cap_sync_legacy_absences(p_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE r record; a public.cap_absences%ROWTYPE; l private.cap_legacy_links%ROWTYPE; eff_status text; eff_note text; new_id uuid;
  created integer := 0; updated integer := 0; kept integer := 0; unchanged integer := 0; skipped integer := 0;
  overlapped integer := 0; cancelled integer := 0; seen text[] := '{}';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('cap/legacy-absences', 0));
  FOR r IN SELECT * FROM private.cap_legacy_absence_source(p_key) ORDER BY source, lower(period), source_key LOOP
    seen := seen || r.source_key;
    SELECT * INTO l FROM private.cap_legacy_links k WHERE k.source_key = r.source_key;
    a := NULL;
    IF l.absence_id IS NOT NULL THEN SELECT * INTO a FROM public.cap_absences x WHERE x.id = l.absence_id FOR UPDATE; END IF;
    -- pessoa sem operador ou fora do setor: não entra (o motor só conta operadores do setor)
    IF r.operator_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sector_operators so WHERE so.operator_id = r.operator_id AND so.sector_id = r.sector_id) THEN
      skipped := skipped + 1;
      IF a.id IS NOT NULL AND a.revision = l.synced_revision AND a.status <> 'cancelada' THEN
        UPDATE public.cap_absences x SET status = 'cancelada', revision = x.revision + 1, updated_at = now() WHERE x.id = a.id;
        UPDATE private.cap_legacy_links k SET synced_revision = a.revision + 1, synced_at = now() WHERE k.absence_id = a.id;
      END IF;
      CONTINUE;
    END IF;
    IF a.id IS NOT NULL AND a.revision <> l.synced_revision THEN kept := kept + 1; CONTINUE; END IF;  -- editada no calendário novo
    eff_status := r.status; eff_note := r.note;
    IF r.status <> 'cancelada' AND EXISTS (SELECT 1 FROM public.cap_absences x WHERE x.operator_id = r.operator_id
         AND x.status <> 'cancelada' AND x.period && r.period AND x.id IS DISTINCT FROM a.id) THEN
      eff_status := 'cancelada'; eff_note := left(concat_ws(' · ', 'Sobreposta a outra ausência já lançada', r.note), 280);
      overlapped := overlapped + 1;
    END IF;
    IF a.id IS NULL THEN
      INSERT INTO public.cap_absences (sector_id, operator_id, kind, period, days, status, note, source, source_key, approved_at)
      VALUES (r.sector_id, r.operator_id, r.kind, r.period, r.days, eff_status, eff_note, r.source, r.source_key,
        CASE WHEN eff_status = 'confirmada' AND r.kind IN ('ferias','folga') THEN now() END)
      ON CONFLICT ON CONSTRAINT cap_absences_source_key_key DO NOTHING
      RETURNING id INTO new_id;
      IF new_id IS NULL THEN kept := kept + 1; CONTINUE; END IF;  -- source_key já usada sem vínculo: nunca sobrescreve
      INSERT INTO private.cap_legacy_links (absence_id, source_key, synced_revision) VALUES (new_id, r.source_key, 1);
      created := created + 1;
    ELSIF (a.sector_id, a.operator_id, a.kind, a.period, a.days, a.status, a.note) IS DISTINCT FROM
          (r.sector_id, r.operator_id, r.kind, r.period, r.days, eff_status, eff_note) THEN
      UPDATE public.cap_absences x SET sector_id = r.sector_id, operator_id = r.operator_id, kind = r.kind, period = r.period,
        days = r.days, status = eff_status, note = eff_note, revision = x.revision + 1, updated_at = now()
      WHERE x.id = a.id;
      UPDATE private.cap_legacy_links k SET synced_revision = a.revision + 1, synced_at = now() WHERE k.absence_id = a.id;
      updated := updated + 1;
    ELSE
      unchanged := unchanged + 1;
    END IF;
  END LOOP;
  -- Fonte apagada: cancela a cópia que ninguém editou
  FOR l IN SELECT k.* FROM private.cap_legacy_links k
      WHERE (p_key IS NULL OR k.source_key = p_key) AND NOT (k.source_key = ANY (seen)) LOOP
    UPDATE public.cap_absences x SET status = 'cancelada', revision = x.revision + 1, updated_at = now()
    WHERE x.id = l.absence_id AND x.revision = l.synced_revision AND x.status <> 'cancelada';
    IF FOUND THEN
      UPDATE private.cap_legacy_links k SET synced_revision = l.synced_revision + 1, synced_at = now() WHERE k.absence_id = l.absence_id;
      cancelled := cancelled + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('created', created, 'updated', updated, 'unchanged', unchanged, 'kept_edited', kept,
    'skipped_without_operator', skipped, 'overlapped', overlapped, 'cancelled_missing_source', cancelled);
END $function$;

CREATE FUNCTION private.cap_legacy_absence_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE k text := TG_TABLE_NAME || ':' || coalesce(NEW.id, OLD.id)::text;
BEGIN
  BEGIN
    PERFORM private.cap_sync_legacy_absences(k);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'cap: cópia da ausência % não foi feita: %', k, SQLERRM;
  END;
  RETURN NULL;
END $function$;

CREATE TRIGGER cap_sync_absence AFTER INSERT OR UPDATE OR DELETE ON public.hr_absences
  FOR EACH ROW EXECUTE FUNCTION private.cap_legacy_absence_trigger();
CREATE TRIGGER cap_sync_absence AFTER INSERT OR UPDATE OR DELETE ON public.hr_vacation_requests
  FOR EACH ROW EXECUTE FUNCTION private.cap_legacy_absence_trigger();
CREATE TRIGGER cap_sync_absence AFTER INSERT OR UPDATE OR DELETE ON private.manual_daily_report_absences
  FOR EACH ROW EXECUTE FUNCTION private.cap_legacy_absence_trigger();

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
  SELECT jsonb_build_object('migration_version', '20261211200000', 'release_version', '20261211_capacity_engine_absences_v3',
    'schema_ready',
      (SELECT count(*) = 11 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
          AND c.relname = ANY (ARRAY['cap_settings','cap_shift_templates','cap_machine_types','cap_machines','cap_calendar_exceptions',
            'cap_skills','cap_staffing','cap_absences','cap_reallocations','cap_scenarios','cap_daily_snapshot']))
      AND (SELECT count(*) = 6 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('cap_command_v1','cap_setup_v1','cap_board_v1','cap_calendar_v1','cap_simulate_v1',
          'cap_setup_state_v1'))
      AND (SELECT count(*) = 3 FROM pg_trigger t WHERE t.tgname = 'cap_sync_absence' AND NOT t.tgisinternal));
$function$;

REVOKE ALL ON FUNCTION private.cap_name_key(text), private.cap_legacy_absence_source(text), private.cap_sync_legacy_absences(text),
  private.cap_legacy_absence_trigger() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cap_calendar_v1(date, date), public.get_capacity_engine_release_state() FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION private.cap_name_key(text), private.cap_legacy_absence_source(text), private.cap_sync_legacy_absences(text),
      private.cap_legacy_absence_trigger(), public.cap_calendar_v1(date, date), public.get_capacity_engine_release_state() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION private.cap_name_key(text), private.cap_legacy_absence_source(text), private.cap_sync_legacy_absences(text),
      private.cap_legacy_absence_trigger() FROM authenticated;
    GRANT EXECUTE ON FUNCTION public.cap_calendar_v1(date, date), public.get_capacity_engine_release_state() TO authenticated;
  END IF;
END $grants$;

-- Cópia inicial
DO $import$
BEGIN
  RAISE NOTICE 'cap: cópia das ausências antigas %', private.cap_sync_legacy_absences();
END $import$;
