-- Motor de capacidade, etapa 4: uma página só ("Capacidade") e escala integrada ao resto do sistema.
--   A página antiga "Capacidade e cobertura" deixa de existir; a escala passa a ser editada só no assistente da página nova.
--   Quem ainda lê as tabelas antigas (lista do relatório diário manual, cobertura do PCP, checagem de cobertura das férias)
--   continua vendo a mesma equipe, porque a escala nova é espelhada nelas. Nada é apagado: alocação antiga só ganha fim.
--   1. Espelho cap_staffing → hr_allocations (private.cap_mirror_staffing), por operador, a cada mudança da escala:
--      - reconhece a alocação antiga igual (mesma pessoa, turno e participação; a da mesma máquina antes da que vale para a
--        célula inteira; se a escala não tem fim, a antiga mantém o fim que já tinha);
--      - cria a alocação que falta (pessoa com cadastro de RH e vínculo ativo; sem isso não há onde espelhar);
--      - encerra a alocação espelhada quando a escala muda ou sai (só apaga a que ela mesma criou hoje e ninguém usa);
--      - encerra alocações antigas abertas da pessoa nas células que o motor cobre (as que têm máquinas configuradas):
--        quem está na escala nova tem lá o seu lugar. Alocações futuras e de células fora do motor ficam como estão.
--      Cada mudança fica em private.cap_allocation_changes, para a reversão desfazer.
--   2. Tela Operadores → escala: trocar a máquina principal de um operador move a escala dele naquele turno para a nova
--      máquina (a última decisão vale); desligar ou apagar o vínculo encerra a escala que veio dele e ninguém editou.
--   3. Operador desativado sai da escala a partir de hoje.
--   4. Marcador de release v4. Os gatilhos nunca bloqueiam a gravação: erro vira aviso no log.

CREATE TABLE private.cap_staffing_allocations (
  staffing_id uuid PRIMARY KEY,                     -- sem FK: a linha da escala pode sumir e o vínculo ainda é lido
  allocation_id uuid NOT NULL UNIQUE REFERENCES public.hr_allocations(id) ON DELETE CASCADE,
  adopted boolean NOT NULL DEFAULT false,           -- alocação antiga reconhecida (não foi criada pelo espelho)
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE private.cap_allocation_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  allocation_id uuid NOT NULL,
  staffing_id uuid,
  action text NOT NULL CHECK (action IN ('criada','encerrada','apagada','prazo')),
  before jsonb,
  after jsonb,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cap_allocation_changes_allocation_v4 ON private.cap_allocation_changes(allocation_id);
CREATE TABLE private.cap_assignment_staffing (
  assignment_id uuid PRIMARY KEY,                   -- operator_machine_assignments.id
  staffing_id uuid NOT NULL UNIQUE REFERENCES public.cap_staffing(id) ON DELETE CASCADE,
  synced_revision integer NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.cap_staffing_allocations, private.cap_allocation_changes, private.cap_assignment_staffing FROM PUBLIC;

CREATE FUNCTION private.cap_sector_today(p_sector uuid)
RETURNS date LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT (now() AT TIME ZONE coalesce((SELECT c.timezone FROM public.cap_settings c WHERE c.sector_id = p_sector), 'America/Sao_Paulo'))::date;
$function$;

-- Tira uma alocação de uso a partir de hoje: apaga a que o espelho criou hoje e ninguém referencia; senão só põe o fim.
CREATE FUNCTION private.cap_retire_allocation(p_allocation uuid, p_today date, p_staffing uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE a public.hr_allocations%ROWTYPE; adopted boolean; new_end date;
BEGIN
  SELECT * INTO a FROM public.hr_allocations x WHERE x.id = p_allocation FOR UPDATE;
  IF a.id IS NULL THEN RETURN; END IF;
  adopted := coalesce((SELECT k.adopted FROM private.cap_staffing_allocations k WHERE k.allocation_id = a.id), true);
  IF NOT adopted AND a.valid_from >= p_today
     AND NOT EXISTS (SELECT 1 FROM public.hr_schedules s WHERE s.allocation_id = a.id)
     AND NOT EXISTS (SELECT 1 FROM public.hr_absences h WHERE h.allocation_id = a.id) THEN
    DELETE FROM public.hr_allocations x WHERE x.id = a.id;
    INSERT INTO private.cap_allocation_changes(allocation_id, staffing_id, action, before, actor_id)
    VALUES (a.id, p_staffing, 'apagada', to_jsonb(a), auth.uid());
    RETURN;
  END IF;
  new_end := greatest(a.valid_from, p_today - 1);
  IF a.valid_until IS NULL OR a.valid_until > new_end THEN
    UPDATE public.hr_allocations x SET valid_until = new_end, revision = x.revision + 1, updated_at = now() WHERE x.id = a.id;
    INSERT INTO private.cap_allocation_changes(allocation_id, staffing_id, action, before, after, actor_id)
    VALUES (a.id, p_staffing, 'encerrada', jsonb_build_object('valid_until', a.valid_until),
      jsonb_build_object('valid_until', new_end), auth.uid());
  END IF;
  DELETE FROM private.cap_staffing_allocations k WHERE k.allocation_id = a.id;
END $function$;

CREATE FUNCTION private.cap_mirror_staffing(p_sector uuid, p_operator uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE today date := private.cap_sector_today(p_sector); emp uuid; employment uuid; r record; st public.cap_staffing%ROWTYPE;
  cell_row record; found_id uuid; start_on date; shift_no text; created integer := 0; adopted integer := 0;
  retired integer := 0; closed integer := 0; extended integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('cap/staffing-mirror/' || p_operator, 0));
  SELECT e.id INTO emp FROM public.hr_employees e WHERE e.operator_id = p_operator AND e.active;
  IF emp IS NULL THEN RETURN jsonb_build_object('skipped', 'sem_cadastro_rh'); END IF;
  SELECT m.id INTO employment FROM public.hr_employments m
  WHERE m.employee_id = emp AND m.status IN ('active','pending') AND (m.termination_date IS NULL OR m.termination_date >= today)
  ORDER BY (m.sector_id = p_sector) DESC, (m.status = 'active') DESC, m.admission_date DESC NULLS LAST, m.created_at DESC
  LIMIT 1;

  -- 1. Alocações espelhadas cuja escala sumiu ou mudou
  FOR r IN SELECT k.staffing_id, k.adopted, a.* FROM private.cap_staffing_allocations k
      JOIN public.hr_allocations a ON a.id = k.allocation_id
      WHERE a.employee_id = emp AND a.sector_id = p_sector LOOP
    st := NULL;
    SELECT * INTO st FROM public.cap_staffing s WHERE s.id = r.staffing_id AND s.sector_id = p_sector AND s.operator_id = p_operator;
    IF st.id IS NOT NULL AND coalesce(st.valid_until, 'infinity'::date) >= today
       AND split_part(btrim(r.shift), 'º', 1) = substr(st.shift_code, 2)
       AND r.allocation_fraction = st.fraction
       AND (r.machine_id = st.machine_id OR (r.machine_id IS NULL AND r.adopted AND r.cell_id IN (
         SELECT c.id FROM public.production_machines pm JOIN public.cells c ON btrim(c.name) = btrim(pm.cell_name)
         JOIN public.sector_cells sc ON sc.cell_id = c.id AND sc.sector_id = p_sector WHERE pm.id = st.machine_id))) THEN
      -- mesma escala: só acompanha o fim, se mudou (a antiga reconhecida guarda o fim dela enquanto a escala não tiver fim)
      IF r.valid_until IS DISTINCT FROM st.valid_until AND coalesce(st.valid_until, 'infinity'::date) >= r.valid_from
         AND NOT (r.adopted AND st.valid_until IS NULL) THEN
        UPDATE public.hr_allocations x SET valid_until = st.valid_until, revision = x.revision + 1, updated_at = now() WHERE x.id = r.id;
        INSERT INTO private.cap_allocation_changes(allocation_id, staffing_id, action, before, after, actor_id)
        VALUES (r.id, st.id, 'prazo', jsonb_build_object('valid_until', r.valid_until), jsonb_build_object('valid_until', st.valid_until), auth.uid());
        extended := extended + 1;
      END IF;
      CONTINUE;
    END IF;
    PERFORM private.cap_retire_allocation(r.id, today, r.staffing_id);
    retired := retired + 1;
  END LOOP;

  IF employment IS NULL THEN RETURN jsonb_build_object('skipped', 'sem_vinculo_ativo', 'retired', retired); END IF;

  -- 2. Escala sem alocação espelhada: reconhece a igual ou cria
  FOR st IN SELECT s.* FROM public.cap_staffing s
      WHERE s.sector_id = p_sector AND s.operator_id = p_operator AND coalesce(s.valid_until, 'infinity'::date) >= today
        AND NOT EXISTS (SELECT 1 FROM private.cap_staffing_allocations k WHERE k.staffing_id = s.id)
      ORDER BY s.valid_from, s.id LOOP
    cell_row := NULL;
    SELECT c.id, c.name INTO cell_row FROM public.production_machines pm
      JOIN public.cells c ON btrim(c.name) = btrim(pm.cell_name) AND c.active
      JOIN public.sector_cells sc ON sc.cell_id = c.id AND sc.sector_id = p_sector
    WHERE pm.id = st.machine_id ORDER BY c.name = pm.cell_name DESC, c.id LIMIT 1;
    IF cell_row.id IS NULL THEN CONTINUE; END IF;
    start_on := greatest(st.valid_from, today);
    shift_no := substr(st.shift_code, 2);
    found_id := NULL;
    SELECT a.id INTO found_id FROM public.hr_allocations a
    WHERE a.employee_id = emp AND a.sector_id = p_sector AND split_part(btrim(a.shift), 'º', 1) = shift_no
      AND a.allocation_fraction = st.fraction AND a.valid_from <= start_on
      AND coalesce(a.valid_until, 'infinity'::date) >= start_on
      AND (st.valid_until IS NULL OR a.valid_until IS NOT DISTINCT FROM st.valid_until)
      AND (a.machine_id = st.machine_id OR (a.machine_id IS NULL AND a.cell_id = cell_row.id))
      AND NOT EXISTS (SELECT 1 FROM private.cap_staffing_allocations k WHERE k.allocation_id = a.id)
    ORDER BY (a.machine_id IS NOT NULL) DESC, a.valid_from DESC, a.id LIMIT 1;
    IF found_id IS NOT NULL THEN
      INSERT INTO private.cap_staffing_allocations(staffing_id, allocation_id, adopted) VALUES (st.id, found_id, true);
      adopted := adopted + 1;
      CONTINUE;
    END IF;
    INSERT INTO public.hr_allocations(sector_id, employee_id, employment_id, cell_id, cell_name, shift, machine_id, valid_from,
      valid_until, allocation_fraction)
    VALUES (p_sector, emp, employment, cell_row.id, cell_row.name, shift_no || 'º Turno', st.machine_id, start_on,
      st.valid_until, st.fraction)
    RETURNING id INTO found_id;
    INSERT INTO private.cap_staffing_allocations(staffing_id, allocation_id, adopted) VALUES (st.id, found_id, false);
    INSERT INTO private.cap_allocation_changes(allocation_id, staffing_id, action, after, actor_id)
    VALUES (found_id, st.id, 'criada', (SELECT to_jsonb(a) FROM public.hr_allocations a WHERE a.id = found_id), auth.uid());
    created := created + 1;
  END LOOP;

  -- 3. Quem está na escala nova tem lá o seu lugar: alocações antigas abertas nas células do motor terminam ontem
  IF EXISTS (SELECT 1 FROM public.cap_staffing s WHERE s.sector_id = p_sector AND s.operator_id = p_operator
             AND coalesce(s.valid_until, 'infinity'::date) >= today) THEN
    FOR r IN SELECT a.id FROM public.hr_allocations a
        WHERE a.employee_id = emp AND a.sector_id = p_sector AND a.valid_from < today
          AND coalesce(a.valid_until, 'infinity'::date) >= today
          AND NOT EXISTS (SELECT 1 FROM private.cap_staffing_allocations k WHERE k.allocation_id = a.id)
          AND a.cell_id IN (SELECT c.id FROM public.cap_machines m
            JOIN public.production_machines pm ON pm.id = m.machine_id AND pm.active
            JOIN public.cells c ON btrim(c.name) = btrim(pm.cell_name)
            JOIN public.sector_cells sc ON sc.cell_id = c.id AND sc.sector_id = p_sector
            WHERE m.sector_id = p_sector AND m.active) LOOP
      PERFORM private.cap_retire_allocation(r.id, today, NULL);
      closed := closed + 1;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('created', created, 'adopted', adopted, 'retired', retired, 'closed_old', closed, 'end_changed', extended);
END $function$;

CREATE FUNCTION private.cap_staffing_mirror_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
BEGIN
  BEGIN
    IF TG_OP <> 'INSERT' THEN PERFORM private.cap_mirror_staffing(OLD.sector_id, OLD.operator_id); END IF;
    IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR (NEW.sector_id, NEW.operator_id) IS DISTINCT FROM (OLD.sector_id, OLD.operator_id)) THEN
      PERFORM private.cap_mirror_staffing(NEW.sector_id, NEW.operator_id);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'cap: escala do operador % não foi espelhada nas alocações: %', coalesce(NEW.operator_id, OLD.operator_id), SQLERRM;
  END;
  RETURN NULL;
END $function$;

CREATE TRIGGER cap_mirror_staffing AFTER INSERT OR UPDATE OR DELETE ON public.cap_staffing
  FOR EACH ROW EXECUTE FUNCTION private.cap_staffing_mirror_trigger();

-- Fim de uma linha da escala a partir de hoje (apaga a que começaria hoje ou depois), com registro de revisão.
CREATE FUNCTION private.cap_end_staffing(p_staffing uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE st public.cap_staffing%ROWTYPE; today date; after_row jsonb;
BEGIN
  SELECT * INTO st FROM public.cap_staffing s WHERE s.id = p_staffing FOR UPDATE;
  IF st.id IS NULL THEN RETURN; END IF;
  today := private.cap_sector_today(st.sector_id);
  IF coalesce(st.valid_until, 'infinity'::date) < today THEN RETURN; END IF;
  IF st.valid_from >= today THEN
    DELETE FROM public.cap_staffing s WHERE s.id = st.id;
    after_row := NULL;
  ELSE
    UPDATE public.cap_staffing s SET valid_until = today - 1, revision = s.revision + 1, updated_at = now()
    WHERE s.id = st.id RETURNING to_jsonb(s.*) INTO after_row;
  END IF;
  INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, before, after)
  VALUES (st.sector_id, 'staffing', st.id::text, CASE WHEN after_row IS NULL THEN 'delete' ELSE 'save' END, st.revision + 1,
    auth.uid(), to_jsonb(st) || jsonb_build_object('motivo', p_reason), after_row);
END $function$;

-- Tela Operadores → escala. p_old/p_new são as linhas de operator_machine_assignments (null em inserção/remoção).
CREATE FUNCTION private.cap_sync_assignment(p_old jsonb, p_new jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE r jsonb := coalesce(p_new, p_old); link private.cap_assignment_staffing%ROWTYPE; st public.cap_staffing%ROWTYPE;
  live boolean; sector uuid; shift text; today date; start_on date; target uuid; n integer; new_row jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('cap/staffing-mirror/' || (r->>'operator_id'), 0));
  SELECT * INTO link FROM private.cap_assignment_staffing k WHERE k.assignment_id = (r->>'id')::uuid;
  live := p_new IS NOT NULL AND (p_new->>'active')::boolean AND (p_new->>'is_primary')::boolean
    AND (p_new->>'valid_until' IS NULL OR (p_new->>'valid_until')::timestamptz > now());
  IF NOT live THEN
    -- vínculo desligado ou apagado: encerra a escala que veio dele, se ninguém editou e ela ainda está nessa máquina
    IF link.staffing_id IS NOT NULL THEN
      SELECT * INTO st FROM public.cap_staffing s WHERE s.id = link.staffing_id;
      IF st.id IS NOT NULL AND st.revision = link.synced_revision AND st.machine_id = (r->>'machine_id')::uuid THEN
        PERFORM private.cap_end_staffing(st.id, 'vínculo de máquina encerrado na tela Operadores');
      END IF;
      DELETE FROM private.cap_assignment_staffing k WHERE k.assignment_id = link.assignment_id;
    END IF;
    RETURN jsonb_build_object('action', 'ended');
  END IF;
  -- só muda algo quando a máquina principal mudou de fato
  IF p_old IS NOT NULL AND (p_old->>'active')::boolean AND (p_old->>'is_primary')::boolean
     AND (p_old->>'valid_until' IS NULL OR (p_old->>'valid_until')::timestamptz > now())
     AND p_old->>'machine_id' = p_new->>'machine_id' THEN
    RETURN jsonb_build_object('action', 'unchanged');
  END IF;
  SELECT m.sector_id INTO sector FROM public.cap_machines m
    JOIN public.sector_operators so ON so.sector_id = m.sector_id AND so.operator_id = (p_new->>'operator_id')::uuid
  WHERE m.machine_id = (p_new->>'machine_id')::uuid AND m.active;
  IF sector IS NULL THEN RETURN jsonb_build_object('action', 'outside_engine'); END IF;
  SELECT private.cap_shift_code(o.shift) INTO shift FROM public.operators o WHERE o.id = (p_new->>'operator_id')::uuid AND o.active;
  IF shift IS NULL OR NOT EXISTS (SELECT 1 FROM public.cap_shift_templates t WHERE t.sector_id = sector AND t.code = shift AND t.active) THEN
    RETURN jsonb_build_object('action', 'no_shift');
  END IF;
  today := private.cap_sector_today(sector);
  start_on := greatest(today, ((p_new->>'valid_from')::timestamptz AT TIME ZONE
    coalesce((SELECT c.timezone FROM public.cap_settings c WHERE c.sector_id = sector), 'America/Sao_Paulo'))::date);
  -- já está escalado nessa máquina: só guarda o vínculo
  SELECT s.id INTO target FROM public.cap_staffing s
  WHERE s.sector_id = sector AND s.operator_id = (p_new->>'operator_id')::uuid AND s.shift_code = shift
    AND s.machine_id = (p_new->>'machine_id')::uuid AND coalesce(s.valid_until, 'infinity'::date) >= today
  ORDER BY s.valid_from DESC LIMIT 1;
  IF target IS NULL THEN
    SELECT count(*) INTO n FROM public.cap_staffing s
    WHERE s.sector_id = sector AND s.operator_id = (p_new->>'operator_id')::uuid AND s.shift_code = shift
      AND coalesce(s.valid_until, 'infinity'::date) >= today;
    IF n > 1 THEN RETURN jsonb_build_object('action', 'ambiguous'); END IF;   -- dividido entre máquinas: o líder decide
    IF n = 1 THEN
      SELECT * INTO st FROM public.cap_staffing s
      WHERE s.sector_id = sector AND s.operator_id = (p_new->>'operator_id')::uuid AND s.shift_code = shift
        AND coalesce(s.valid_until, 'infinity'::date) >= today FOR UPDATE;
      IF st.valid_from >= today THEN
        -- começou hoje (ou depois): troca a máquina na mesma linha
        UPDATE public.cap_staffing s SET machine_id = (p_new->>'machine_id')::uuid, revision = s.revision + 1, updated_at = now()
        WHERE s.id = st.id RETURNING to_jsonb(s.*) INTO new_row;
        INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, before, after)
        VALUES (sector, 'staffing', st.id::text, 'save', st.revision + 1, auth.uid(),
          to_jsonb(st) || jsonb_build_object('motivo', 'máquina principal trocada na tela Operadores'), new_row);
        target := st.id;
      ELSE
        PERFORM private.cap_end_staffing(st.id, 'máquina principal trocada na tela Operadores');
      END IF;
    END IF;
    IF target IS NULL THEN
      INSERT INTO public.cap_staffing(sector_id, operator_id, machine_id, shift_code, fraction, valid_from, source, created_by)
      VALUES (sector, (p_new->>'operator_id')::uuid, (p_new->>'machine_id')::uuid, shift, coalesce(st.fraction, 1), start_on,
        'operadores', auth.uid())
      RETURNING id, to_jsonb(cap_staffing.*) INTO target, new_row;
      INSERT INTO private.cap_record_revisions(sector_id, entity, record_key, operation, revision, actor_id, before, after)
      VALUES (sector, 'staffing', target::text, 'save', 1, auth.uid(), NULL, new_row || jsonb_build_object('motivo', 'tela Operadores'));
    END IF;
  END IF;
  DELETE FROM private.cap_assignment_staffing k WHERE k.assignment_id = (p_new->>'id')::uuid OR k.staffing_id = target;
  INSERT INTO private.cap_assignment_staffing(assignment_id, staffing_id, synced_revision)
  SELECT (p_new->>'id')::uuid, s.id, s.revision FROM public.cap_staffing s WHERE s.id = target;
  RETURN jsonb_build_object('action', 'staffed', 'staffing_id', target);
END $function$;

CREATE FUNCTION private.cap_assignment_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
BEGIN
  BEGIN
    PERFORM private.cap_sync_assignment(CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END, CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'cap: vínculo de máquina % não foi levado à escala: %', coalesce(NEW.id, OLD.id), SQLERRM;
  END;
  RETURN NULL;
END $function$;

CREATE TRIGGER cap_sync_assignment AFTER INSERT OR DELETE OR UPDATE OF machine_id, is_primary, active, valid_until
  ON public.operator_machine_assignments FOR EACH ROW EXECUTE FUNCTION private.cap_assignment_trigger();

CREATE FUNCTION private.cap_operator_inactive_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE s uuid;
BEGIN
  BEGIN
    FOR s IN SELECT x.id FROM public.cap_staffing x WHERE x.operator_id = NEW.id LOOP
      PERFORM private.cap_end_staffing(s, 'operador desativado');
    END LOOP;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'cap: escala do operador desativado % não foi encerrada: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $function$;

CREATE TRIGGER cap_operator_inactive AFTER UPDATE OF active ON public.operators
  FOR EACH ROW WHEN (OLD.active AND NOT NEW.active) EXECUTE FUNCTION private.cap_operator_inactive_trigger();

CREATE OR REPLACE FUNCTION public.get_capacity_engine_release_state()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
  SELECT jsonb_build_object('migration_version', '20261212160000', 'release_version', '20261212_capacity_engine_single_page_v4',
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
        AND NOT t.tgisinternal));
$function$;

REVOKE ALL ON FUNCTION private.cap_sector_today(uuid), private.cap_retire_allocation(uuid, date, uuid),
  private.cap_mirror_staffing(uuid, uuid), private.cap_staffing_mirror_trigger(), private.cap_end_staffing(uuid, text),
  private.cap_sync_assignment(jsonb, jsonb), private.cap_assignment_trigger(), private.cap_operator_inactive_trigger(),
  public.get_capacity_engine_release_state() FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION private.cap_sector_today(uuid), private.cap_retire_allocation(uuid, date, uuid),
      private.cap_mirror_staffing(uuid, uuid), private.cap_staffing_mirror_trigger(), private.cap_end_staffing(uuid, text),
      private.cap_sync_assignment(jsonb, jsonb), private.cap_assignment_trigger(), private.cap_operator_inactive_trigger(),
      public.get_capacity_engine_release_state() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION private.cap_sector_today(uuid), private.cap_retire_allocation(uuid, date, uuid),
      private.cap_mirror_staffing(uuid, uuid), private.cap_staffing_mirror_trigger(), private.cap_end_staffing(uuid, text),
      private.cap_sync_assignment(jsonb, jsonb), private.cap_assignment_trigger(), private.cap_operator_inactive_trigger() FROM authenticated;
    GRANT EXECUTE ON FUNCTION public.get_capacity_engine_release_state() TO authenticated;
  END IF;
END $grants$;

-- Espelho inicial da escala já salva (se houver)
DO $mirror$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT s.sector_id, s.operator_id FROM public.cap_staffing s LOOP
    RAISE NOTICE 'cap: espelho da escala % → %', r.operator_id, private.cap_mirror_staffing(r.sector_id, r.operator_id);
  END LOOP;
END $mirror$;
