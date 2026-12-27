-- Verificações da etapa 8 (a capacidade vem da máquina, a meta é só o alvo). Roda depois de assertions-v7.sql e da migração v8.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
CREATE FUNCTION pg_temp.day(p_offset integer) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date + p_offset $$;
-- Linha do motor de uma máquina no 1º turno, daqui a 5 dias (sem exceção de calendário).
CREATE FUNCTION pg_temp.calc(p_machine uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT to_jsonb(x) FROM private.cap_compute('33333333-3333-3333-3333-333333333333', pg_temp.day(5), pg_temp.day(5)) x
  WHERE x.machine_id = p_machine AND x.shift_code = 'T1' $$;
-- Grava uma revisão de hoje no cadastro da máquina (meta, capacidade real e nominal por turno).
CREATE FUNCTION pg_temp.revise(p_machine uuid, p_cell text, p_target numeric, p_real numeric, p_nominal numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.production_machine_goals(date, shift, machine_id, cell_name, metric_unit, target, capacity, nominal_capacity, target_basis)
  VALUES (current_date, '1º Turno', p_machine, p_cell, 'pieces', p_target, p_real, p_nominal, 'shift')
  ON CONFLICT (date, shift, machine_id, metric_unit) DO UPDATE SET target = excluded.target, capacity = excluded.capacity, nominal_capacity = excluded.nominal_capacity $$;

DO $$ BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261227_capacity_engine_machine_rate_v8', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v8';
END $$;

-- 1. A capacidade real do cadastro é o ritmo, sem desconto; a meta continua a meta.
DO $$ DECLARE c jsonb; real_turno numeric; hours numeric; BEGIN
  c := pg_temp.calc('e3000000-0000-0000-0000-000000000001');
  SELECT g.capacity INTO real_turno FROM public.production_machine_goals g
  WHERE g.machine_id = 'e3000000-0000-0000-0000-000000000001' AND g.shift = '1º Turno' AND g.date <= pg_temp.day(5) ORDER BY g.date DESC, g.updated_at DESC LIMIT 1;
  hours := (c->>'scheduled_minutes')::numeric / 60;
  ASSERT c->>'rate_source' = 'capacidade_real' AND (c->>'efficiency')::numeric = 1 AND c->>'efficiency_source' = 'medida', 'capacidade real: ' || c::text;
  ASSERT abs((c->>'nominal_capacity')::numeric - real_turno) <= 1, 'com a equipe completa, a máquina faz a capacidade real do turno: ' || c::text || ' real ' || real_turno;
  ASSERT abs((c->>'rate_per_hour')::numeric * hours - real_turno) <= 1, 'ritmo por hora: ' || c::text;
  ASSERT (c->>'target')::numeric > 0 AND abs((c->>'target')::numeric - real_turno) > 1, 'meta separada da capacidade: ' || c::text;
END $$;

-- As revisões de hoje que já existirem (a etapa 5 cria uma quando as horas mudam) voltam no fim de cada bloco.
CREATE TEMP TABLE kept_goals AS SELECT * FROM public.production_machine_goals
WHERE date = current_date AND machine_id IN ('e3000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000002');
CREATE FUNCTION pg_temp.restore(p_machine uuid) RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.production_machine_goals WHERE machine_id = p_machine AND date = current_date;
  INSERT INTO public.production_machine_goals SELECT * FROM kept_goals WHERE machine_id = p_machine $$;

-- 2. Máquina mais lenta que a meta: mudar só a meta não muda a capacidade, e a falta aparece.
DO $$ DECLARE before jsonb; slow jsonb; raised jsonb; BEGIN
  before := pg_temp.calc('e3000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.revise('e3000000-0000-0000-0000-000000000001', 'Embalagem', 1500, 900, 1200);
  slow := pg_temp.calc('e3000000-0000-0000-0000-000000000001');
  ASSERT abs((slow->>'nominal_capacity')::numeric - 900) <= 1, 'capacidade nova: ' || slow::text;
  PERFORM pg_temp.revise('e3000000-0000-0000-0000-000000000001', 'Embalagem', 4000, 900, 1200);
  raised := pg_temp.calc('e3000000-0000-0000-0000-000000000001');
  ASSERT raised->>'nominal_capacity' = slow->>'nominal_capacity' AND raised->>'available_capacity' = slow->>'available_capacity', 'a meta mexeu na capacidade: ' || slow::text || ' > ' || raised::text;
  ASSERT (raised->>'nominal_capacity')::numeric < (raised->>'target')::numeric, 'a máquina não alcança a meta e isso aparece: ' || raised::text;
  PERFORM pg_temp.restore('e3000000-0000-0000-0000-000000000001');
  ASSERT pg_temp.calc('e3000000-0000-0000-0000-000000000001')->>'nominal_capacity' = before->>'nominal_capacity', 'volta ao cadastro anterior';
END $$;

-- 3. Só meta, sem capacidade: a meta não vira capacidade. Depois, taxa do tipo, capacidade nominal e taxa própria antiga, nessa ordem.
DO $$ DECLARE c jsonb; eff numeric; BEGIN
  c := pg_temp.calc('e3000000-0000-0000-0000-000000000002');
  ASSERT c->>'rate_source' = 'sem_taxa' AND c->>'nominal_capacity' IS NULL AND c->>'available_capacity' IS NULL AND (c->>'target')::numeric > 0, 'só meta: ' || c::text;
  UPDATE public.cap_machine_types SET rate_per_hour = 50 WHERE id = (SELECT machine_type_id FROM public.cap_machines WHERE machine_id = 'e3000000-0000-0000-0000-000000000002');
  c := pg_temp.calc('e3000000-0000-0000-0000-000000000002');
  eff := (c->>'efficiency')::numeric;
  ASSERT c->>'rate_source' = 'tipo' AND (c->>'rate_per_hour')::numeric = 50 AND eff < 1 AND c->>'efficiency_source' = 'estimada', 'taxa do tipo: ' || c::text;
  PERFORM pg_temp.revise('e3000000-0000-0000-0000-000000000002', 'Embalagem', 1500, NULL, 1000);
  c := pg_temp.calc('e3000000-0000-0000-0000-000000000002');
  ASSERT c->>'rate_source' = 'capacidade_nominal' AND abs((c->>'nominal_capacity')::numeric - 1000 * eff) <= 1, 'nominal com desconto da eficiência: ' || c::text;
  UPDATE public.cap_machines SET rate_per_hour = 77 WHERE machine_id = 'e3000000-0000-0000-0000-000000000002';
  c := pg_temp.calc('e3000000-0000-0000-0000-000000000002');
  ASSERT c->>'rate_source' = 'maquina' AND (c->>'rate_per_hour')::numeric = 77, 'taxa própria antiga vem antes do catálogo: ' || c::text;
  PERFORM pg_temp.revise('e3000000-0000-0000-0000-000000000002', 'Embalagem', 1500, 700, 1000);
  c := pg_temp.calc('e3000000-0000-0000-0000-000000000002');
  ASSERT c->>'rate_source' = 'capacidade_real' AND abs((c->>'nominal_capacity')::numeric - 700) <= 1, 'capacidade real vem primeiro: ' || c::text;
  UPDATE public.cap_machines SET rate_per_hour = NULL WHERE machine_id = 'e3000000-0000-0000-0000-000000000002';
  UPDATE public.cap_machine_types SET rate_per_hour = NULL WHERE id = (SELECT machine_type_id FROM public.cap_machines WHERE machine_id = 'e3000000-0000-0000-0000-000000000002');
  PERFORM pg_temp.restore('e3000000-0000-0000-0000-000000000002');
END $$;

-- 4. A linha do turno soma a capacidade das máquinas; a meta da etapa continua a soma das metas.
DO $$ DECLARE l record; s jsonb; total numeric; goal numeric; BEGIN
  SELECT * INTO l FROM private.cap_line('33333333-3333-3333-3333-333333333333', pg_temp.day(5), pg_temp.day(5), '[]', '{}') x WHERE x.shift_code = 'T1';
  SELECT e INTO s FROM jsonb_array_elements(l.stages) e WHERE e->>'stage_code' = 'embalagem';
  SELECT sum(x.nominal_capacity), sum(x.target) INTO total, goal FROM private.cap_compute('33333333-3333-3333-3333-333333333333', pg_temp.day(5), pg_temp.day(5)) x
  WHERE x.stage_code = 'embalagem' AND x.shift_code = 'T1';
  ASSERT abs((s->>'nominal')::numeric - total) <= 0.2 AND (s->>'target')::numeric = goal, 'etapa: ' || s::text;
END $$;
