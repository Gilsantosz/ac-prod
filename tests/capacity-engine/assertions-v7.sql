-- Verificações da etapa 7 (impacto real, plano do turno e nome de máquina). Roda depois de assertions-v6.sql e da migração v7.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '33333333-3333-3333-3333-333333333333';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';
CREATE FUNCTION pg_temp.day(p_offset integer) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date + p_offset $$;
CREATE FUNCTION pg_temp.packing(p_offset integer, p_events jsonb DEFAULT '[]') RETURNS TABLE (available numeric, nominal numeric, target numeric) LANGUAGE sql AS $$
  SELECT sum(x.available_capacity), sum(x.nominal_capacity), sum(x.target) FROM private.cap_compute('33333333-3333-3333-3333-333333333333', pg_temp.day(p_offset), pg_temp.day(p_offset), p_events) x
  WHERE x.stage_code = 'embalagem' AND x.shift_code = 'T1' $$;

DO $$ BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261226_capacity_shift_plan_v7', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v7';
END $$;

-- 1. Cadastrar um posto sem meta e sem ninguém não muda a capacidade da célula.
DO $$ DECLARE d date := pg_temp.day(5); m uuid; before_row record; after_row record; c record; move jsonb; BEGIN
  SELECT x.machine_id INTO m FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d, d) x WHERE x.stage_code = 'embalagem' AND x.shift_code = 'T1' ORDER BY x.machine_name LIMIT 1;
  INSERT INTO public.cap_staffing(sector_id, operator_id, machine_id, shift_code, valid_from) VALUES
    ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a3', m, 'T1', current_date - 5);
  SELECT * INTO before_row FROM pg_temp.packing(5);
  ASSERT before_row.available > 0 AND before_row.target > 0, 'base: ' || row_to_json(before_row)::text;
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000071', 'Posto novo', 'Embalagem');
  ASSERT EXISTS (SELECT 1 FROM public.cap_machines WHERE machine_id = 'e3000000-0000-0000-0000-000000000071' AND active), 'posto novo entra no motor';
  SELECT * INTO after_row FROM pg_temp.packing(5);
  ASSERT after_row = before_row, 'posto novo mudou a célula: ' || row_to_json(before_row)::text || ' > ' || row_to_json(after_row)::text;
  SELECT * INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d, d) x WHERE x.machine_id = 'e3000000-0000-0000-0000-000000000071' AND x.shift_code = 'T1';
  ASSERT c.rate_source = 'sem_equipe' AND c.target IS NULL AND c.available_capacity IS NULL AND c.coverage = 0, 'posto sem equipe: ' || row_to_json(c)::text;
  -- simular alguém nele, ou escalar de verdade, faz o posto dividir a meta com os outros: a soma continua a meta da célula
  move := jsonb_build_array(jsonb_build_object('type', 'move', 'operator_id', 'a0000000-0000-0000-0000-0000000000a2', 'to_machine_id', 'e3000000-0000-0000-0000-000000000071',
    'work_date', d, 'shift_code', 'T1', 'minutes', 60));
  SELECT * INTO after_row FROM pg_temp.packing(5, move);
  ASSERT round(after_row.target) = round(before_row.target), 'a meta da célula não muda com mais um posto: ' || row_to_json(after_row)::text;
  INSERT INTO public.cap_staffing(sector_id, operator_id, machine_id, shift_code, valid_from) VALUES
    ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a2', 'e3000000-0000-0000-0000-000000000071', 'T2', current_date);
  SELECT * INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d, d) x WHERE x.machine_id = 'e3000000-0000-0000-0000-000000000071' AND x.shift_code = 'T1';
  ASSERT c.rate_source <> 'sem_equipe', 'com equipe em algum turno, entra na divisão: ' || row_to_json(c)::text;
END $$;

-- 2. Etapa sem meta não vira gargalo.
DO $$ DECLARE l record; BEGIN
  INSERT INTO public.cells(id, name) VALUES ('c3000000-0000-0000-0000-000000000071', 'Verniz');
  INSERT INTO public.sector_cells VALUES ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000071');
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000072', 'Estufa', 'Verniz');
  SELECT * INTO l FROM private.cap_line('33333333-3333-3333-3333-333333333333', pg_temp.day(5), pg_temp.day(5), '[]', '{}') x WHERE x.shift_code = 'T1';
  ASSERT EXISTS (SELECT 1 FROM jsonb_array_elements(l.stages) s WHERE s->>'line_equivalent' IS NULL AND (s->>'comparable')::boolean), 'precisa haver etapa sem meta: ' || l.stages::text;
  ASSERT l.bottleneck IS NOT NULL AND (SELECT s->>'line_equivalent' IS NOT NULL FROM jsonb_array_elements(l.stages) s WHERE s->>'stage_code' = l.bottleneck), 'gargalo sem número: ' || l.bottleneck;
END $$;

-- 3 e 4. Dados do plano: escala, ausentes e remanejados; a mesma pessoa não passa do turno; desfazer apaga.
SET ROLE authenticated;
DO $$ DECLARE d date := pg_temp.day(5); r jsonb; p jsonb; body jsonb; rid uuid := gen_random_uuid(); BEGIN
  p := public.cap_shift_plan_v1(d, 'T1');
  ASSERT jsonb_array_length(p->'staffing') >= 1 AND p->'staffing'->0 ? 'revision' AND p->'moves' = '[]'::jsonb, 'contexto: ' || p::text;
  body := jsonb_build_object('work_date', d, 'shift_code', 'T1', 'operator_id', 'a0000000-0000-0000-0000-0000000000a1', 'from_machine_id', 'e3000000-0000-0000-0000-000000000020',
    'to_machine_id', 'e3000000-0000-0000-0000-000000000071', 'minutes', 400);
  r := public.cap_command_v1(rid, 'reallocation', 'save', body, NULL);
  p := public.cap_shift_plan_v1(d, 'T1');
  ASSERT jsonb_array_length(p->'moves') = 1 AND p->'moves'->0->>'operator_name' = 'Pessoa Marcenaria' AND p->'moves'->0->>'to_machine_name' = 'Posto novo', 'remanejado: ' || p::text;
  BEGIN
    PERFORM public.cap_command_v1(gen_random_uuid(), 'reallocation', 'save', body, NULL);
    RAISE EXCEPTION 'aceitou a mesma pessoa duas vezes no turno';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_ALREADY_MOVED', SQLERRM; END;
  BEGIN
    PERFORM public.cap_command_v1(gen_random_uuid(), 'reallocation', 'save', body || '{"operator_id":"a0000000-0000-0000-0000-0000000000a2","minutes":1440}'::jsonb, NULL);
    RAISE EXCEPTION 'aceitou uma troca maior que o turno';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_MOVE_TOO_LONG', SQLERRM; END;
  PERFORM public.cap_command_v1(gen_random_uuid(), 'reallocation', 'delete', jsonb_build_object('id', p->'moves'->0->>'id', 'to_machine_id', p->'moves'->0->>'to_machine_id'), (p->'moves'->0->>'revision')::integer);
  ASSERT public.cap_shift_plan_v1(d, 'T1')->'moves' = '[]'::jsonb, 'desfeito';
  r := public.cap_command_v1(gen_random_uuid(), 'absence', 'save', jsonb_build_object('operator_id', 'a0000000-0000-0000-0000-0000000000a1', 'kind', 'folga', 'start_date', d, 'days', 1, 'status', 'confirmada'), NULL);
  p := public.cap_shift_plan_v1(d, 'T1');
  ASSERT p->'absent' = '["a0000000-0000-0000-0000-0000000000a1"]'::jsonb AND p::text !~ 'folga', 'ausente, sem o motivo: ' || p::text;
END $$;
-- Hora extra do dia conta no limite: a do setor e a da máquina da troca; a de outra máquina, não.
RESET ROLE;
DO $$ DECLARE d date := pg_temp.day(5); s uuid := '11111111-1111-1111-1111-111111111111'; o uuid := 'a0000000-0000-0000-0000-0000000000a1'; m1 uuid := 'e3000000-0000-0000-0000-000000000020'; m2 uuid := 'e3000000-0000-0000-0000-000000000071';
  other uuid; turno integer; BEGIN
  SELECT (w.window_minutes - w.break_minutes)::integer INTO turno FROM private.cap_shift_windows(s, d, d) w WHERE w.shift_code = 'T1';
  SELECT machine_id INTO other FROM public.cap_machines WHERE sector_id = s AND machine_id NOT IN (m1, m2) LIMIT 1;
  INSERT INTO public.cap_reallocations(sector_id, work_date, shift_code, operator_id, from_machine_id, to_machine_id, minutes) VALUES (s, d, 'T1', o, m1, m2, turno);
  INSERT INTO public.cap_calendar_exceptions(sector_id, work_date, shift_code, machine_id, kind, minutes_delta) VALUES (s, d, 'T1', other, 'hora_extra', 60);
  BEGIN
    INSERT INTO public.cap_reallocations(sector_id, work_date, shift_code, operator_id, from_machine_id, to_machine_id, minutes) VALUES (s, d, 'T1', o, m1, m2, 60);
    RAISE EXCEPTION 'hora extra de outra máquina valeu na troca';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_ALREADY_MOVED', SQLERRM; END;
  INSERT INTO public.cap_calendar_exceptions(sector_id, work_date, shift_code, machine_id, kind, minutes_delta) VALUES (s, d, 'T1', m2, 'hora_extra', 60);
  INSERT INTO public.cap_reallocations(sector_id, work_date, shift_code, operator_id, from_machine_id, to_machine_id, minutes) VALUES (s, d, 'T1', o, m1, m2, 60);
  INSERT INTO public.cap_calendar_exceptions(sector_id, work_date, shift_code, machine_id, kind, minutes_delta) VALUES (s, d, NULL, NULL, 'hora_extra', 30);
  INSERT INTO public.cap_reallocations(sector_id, work_date, shift_code, operator_id, from_machine_id, to_machine_id, minutes) VALUES (s, d, 'T1', o, m1, m2, 30);
  ASSERT (SELECT sum(minutes) FROM public.cap_reallocations WHERE work_date = d AND operator_id = o) = turno + 90, 'hora extra aceita';
  DELETE FROM public.cap_reallocations WHERE work_date = d AND operator_id = o; DELETE FROM public.cap_calendar_exceptions WHERE work_date = d AND kind = 'hora_extra';
END $$;
SET ROLE authenticated;
DO $$ BEGIN PERFORM public.cap_shift_plan_v1(NULL, 'T1'); RAISE EXCEPTION 'aceitou sem dia'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_INVALID_COMMAND', SQLERRM; END $$;
RESET ROLE;
SET test.perms = '{}';
SET ROLE authenticated;
DO $$ BEGIN PERFORM public.cap_shift_plan_v1(pg_temp.day(5), 'T1'); RAISE EXCEPTION 'sem permissão leu o plano'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';

-- 5. Nome de máquina: igual para quem lê é igual; outra célula pode; repetição antiga continua editável.
DO $$ DECLARE hint text; BEGIN
  BEGIN
    INSERT INTO public.production_machines(name, cell_name) VALUES ('  pósto   NOVO ', 'embalagem');
    RAISE EXCEPTION 'duplicou';
  EXCEPTION WHEN unique_violation THEN GET STACKED DIAGNOSTICS hint = PG_EXCEPTION_HINT;
    ASSERT hint = 'MACHINE_NAME_TAKEN' AND SQLERRM = 'Posto novo já está cadastrada em Embalagem.', SQLERRM; END;
  UPDATE public.production_machines SET active = false WHERE name = 'Posto novo';
  BEGIN
    INSERT INTO public.production_machines(name, cell_name) VALUES ('Posto novo', 'Embalagem');
    RAISE EXCEPTION 'duplicou a desativada';
  EXCEPTION WHEN unique_violation THEN ASSERT SQLERRM LIKE '%fora de uso%', SQLERRM; END;
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000073', 'Posto   novo', 'Verniz');
  ASSERT (SELECT name FROM public.production_machines WHERE id = 'e3000000-0000-0000-0000-000000000073') = 'Posto novo', 'espaços do nome';
  BEGIN
    UPDATE public.production_machines SET name = 'estufa' WHERE id = 'e3000000-0000-0000-0000-000000000073';
    RAISE EXCEPTION 'renomeou para um nome em uso';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  ALTER TABLE public.production_machines DISABLE TRIGGER production_machine_name_guard_v1;
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000074', 'ESTUFA', 'Verniz');
  ALTER TABLE public.production_machines ENABLE TRIGGER production_machine_name_guard_v1;
  UPDATE public.production_machines SET active = false WHERE id = 'e3000000-0000-0000-0000-000000000074';
  UPDATE public.production_machines SET name = 'ESTUFA' WHERE id = 'e3000000-0000-0000-0000-000000000074';
END $$;
DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.cap_shift_plan_v1(date,text)', 'EXECUTE'), 'anon lê o plano';
  ASSERT NOT has_function_privilege('authenticated', 'private.production_machine_key_v1(text)', 'EXECUTE'), 'função interna exposta';
END $$;
