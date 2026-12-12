-- Reversão da etapa 3 do motor de capacidade: tira os gatilhos e a cópia das ausências antigas e volta o calendário e o
-- marcador de release à etapa 2. As ausências copiadas das tabelas antigas (source 'legado:%') são apagadas, inclusive as que
-- foram editadas depois no calendário novo; as tabelas antigas não são tocadas.
DROP TRIGGER IF EXISTS cap_sync_absence ON public.hr_absences;
DROP TRIGGER IF EXISTS cap_sync_absence ON public.hr_vacation_requests;
DROP TRIGGER IF EXISTS cap_sync_absence ON private.manual_daily_report_absences;
DROP FUNCTION IF EXISTS private.cap_legacy_absence_trigger();
DROP FUNCTION IF EXISTS private.cap_sync_legacy_absences(text);
DROP FUNCTION IF EXISTS private.cap_legacy_absence_source(text);
DROP FUNCTION IF EXISTS private.cap_name_key(text);
DROP TABLE IF EXISTS private.cap_legacy_links;
DELETE FROM public.cap_absences WHERE source LIKE 'legado:%';

CREATE OR REPLACE FUNCTION public.cap_calendar_v1(p_from date, p_to date)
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
