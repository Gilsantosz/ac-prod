-- Reversão da etapa 4 do motor de capacidade: tira os gatilhos que ligam a escala nova às alocações antigas e à tela
-- Operadores, e desfaz o espelho: as alocações antigas voltam ao fim que tinham antes e as criadas pelo espelho são apagadas
-- (as que já têm jornada ou ausência apontando para elas ficam). A escala nova (cap_staffing) não é tocada.
DROP TRIGGER IF EXISTS cap_mirror_staffing ON public.cap_staffing;
DROP TRIGGER IF EXISTS cap_sync_assignment ON public.operator_machine_assignments;
DROP TRIGGER IF EXISTS cap_operator_inactive ON public.operators;

DO $undo$
DECLARE r record;
BEGIN
  -- primeiro registro de cada alocação antiga que o espelho encerrou ou ajustou guarda o fim original
  FOR r IN SELECT DISTINCT ON (c.allocation_id) c.allocation_id, c.before FROM private.cap_allocation_changes c
      WHERE c.action IN ('encerrada','prazo')
        AND NOT EXISTS (SELECT 1 FROM private.cap_allocation_changes x WHERE x.allocation_id = c.allocation_id AND x.action = 'criada')
      ORDER BY c.allocation_id, c.id LOOP
    UPDATE public.hr_allocations a SET valid_until = (r.before->>'valid_until')::date, revision = a.revision + 1, updated_at = now()
    WHERE a.id = r.allocation_id AND a.valid_until IS DISTINCT FROM (r.before->>'valid_until')::date;
  END LOOP;
  DELETE FROM public.hr_allocations a
  WHERE a.id IN (SELECT c.allocation_id FROM private.cap_allocation_changes c WHERE c.action = 'criada')
    AND NOT EXISTS (SELECT 1 FROM public.hr_schedules s WHERE s.allocation_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM public.hr_absences h WHERE h.allocation_id = a.id);
END $undo$;

DROP FUNCTION IF EXISTS private.cap_operator_inactive_trigger();
DROP FUNCTION IF EXISTS private.cap_assignment_trigger();
DROP FUNCTION IF EXISTS private.cap_sync_assignment(jsonb, jsonb);
DROP FUNCTION IF EXISTS private.cap_end_staffing(uuid, text);
DROP FUNCTION IF EXISTS private.cap_staffing_mirror_trigger();
DROP FUNCTION IF EXISTS private.cap_mirror_staffing(uuid, uuid);
DROP FUNCTION IF EXISTS private.cap_retire_allocation(uuid, date, uuid);
DROP FUNCTION IF EXISTS private.cap_sector_today(uuid);
DROP TABLE IF EXISTS private.cap_assignment_staffing;
DROP TABLE IF EXISTS private.cap_allocation_changes;
DROP TABLE IF EXISTS private.cap_staffing_allocations;

-- Marcador de release da etapa 3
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
REVOKE ALL ON FUNCTION public.get_capacity_engine_release_state() FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.get_capacity_engine_release_state() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.get_capacity_engine_release_state() TO authenticated;
  END IF;
END $grants$;
