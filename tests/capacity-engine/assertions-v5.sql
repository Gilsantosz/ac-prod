-- Verificações da etapa 5 (a Capacidade é a fonte única de jornada). Roda depois de seed-v5.sql e da migração v5.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '33333333-3333-3333-3333-333333333333';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';

CREATE FUNCTION pg_temp.hours(p_cell text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', shift_hours->>'shift1', shift_hours->>'shift2', shift_hours->>'shift3') FROM public.cells WHERE btrim(name) = p_cell $$;
-- meta vigente hoje: T1/T2/T3
CREATE FUNCTION pg_temp.goals(p_machine text, p_field text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(coalesce((to_jsonb(g)->>p_field)::numeric::float8::text, '-'), '/' ORDER BY g.shift) FROM (
    SELECT DISTINCT ON (x.shift) x.* FROM public.production_machine_goals x JOIN public.production_machines m ON m.id = x.machine_id
    WHERE m.name = p_machine AND x.date <= (now() AT TIME ZONE 'America/Sao_Paulo')::date ORDER BY x.shift, x.date DESC) g $$;
CREATE FUNCTION pg_temp.type_of(p_machine text) RETURNS text LANGUAGE sql AS $$
  SELECT t.name || '/' || t.stage_code FROM public.cap_machines c JOIN public.cap_machine_types t ON t.id = c.machine_type_id
  JOIN public.production_machines m ON m.id = c.machine_id WHERE m.name = p_machine $$;

-- 1. Acerto inicial
DO $$ BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261224_capacity_engine_single_source_v5', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v5';
  ASSERT pg_temp.hours('Embalagem') = '7.75/7.75/0' AND pg_temp.hours('Separação') = '7.75/7.75/0', 'horas da Capacidade nas células: ' || pg_temp.hours('Embalagem');
  ASSERT (SELECT shift_hours->>'source' = 'capacidade' AND shift_hours->'base' = '{"shift1":7.75,"shift2":7.75,"shift3":7.75}' FROM public.cells WHERE name = 'Embalagem'), 'origem e régua';
  ASSERT pg_temp.hours('Pintura') = '6/5/4', 'setor sem capacidade mantém as horas da célula';
  ASSERT pg_temp.goals('Projepack', 'target') = '1658.5/1658.5/1658.5', 'meta por hora acompanha (214/h): ' || pg_temp.goals('Projepack', 'target');
  ASSERT pg_temp.goals('Projepack', 'capacity') = '11625/11625/11625' AND pg_temp.goals('Projepack', 'nominal_capacity') = '12400/12400/12400', 'capacidades acompanham';
  ASSERT pg_temp.goals('Montagem de modulo', 'target') = '1500/1500' AND pg_temp.goals('Montagem de modulo', 'capacity') = '-/-', 'meta por turno fica como está';
  ASSERT (SELECT count(*) FROM public.production_machine_goals WHERE machine_id = 'e3000000-0000-0000-0000-000000000001') = 6, 'histórico preservado';
  ASSERT (SELECT count(*) FROM public.production_machine_goals WHERE machine_id = 'e3000000-0000-0000-0000-000000000002') = 2, 'sem revisão à toa';
END $$;

-- 2. Mudança na Capacidade chega às células e às metas; repetir não cria nada; célula não diverge.
SET ROLE authenticated;
DO $$ DECLARE t jsonb; r jsonb; BEGIN
  SELECT x INTO t FROM jsonb_array_elements(public.cap_setup_state_v1()->'shift_templates') x WHERE x->>'code' = 'T1';
  r := public.cap_setup_v1('00000000-0000-0000-0000-0000000005a1', jsonb_build_object('items', jsonb_build_array(jsonb_build_object('entity', 'shift_template',
    'payload', jsonb_build_object('id', t->>'id', 'code', 'T1', 'name', '1º turno', 'starts', '06:00', 'ends', '14:45', 'breaks', '[{"minutes":60,"kind":"refeicao"},{"minutes":15,"kind":"ds_dq"}]'::jsonb, 'active', true),
    'expected_revision', (t->>'revision')::int))));
  SELECT x INTO t FROM jsonb_array_elements(public.cap_setup_state_v1()->'shift_templates') x WHERE x->>'code' = 'T3';
  r := public.cap_command_v1('00000000-0000-0000-0000-0000000005a2', 'shift_template', 'save', jsonb_build_object('id', t->>'id', 'active', true), (t->>'revision')::int);
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT pg_temp.hours('Embalagem') = '7.5/7.75/7.75', 'refeição maior e 3º turno ativo: ' || pg_temp.hours('Embalagem');
  ASSERT pg_temp.goals('Projepack', 'target') = '1605/1658.5/1658.5', 'só o turno que mudou: ' || pg_temp.goals('Projepack', 'target');
  ASSERT (SELECT count(*) FROM public.production_machine_goals WHERE machine_id = 'e3000000-0000-0000-0000-000000000001') = 6, 'mesma revisão do dia';
  ASSERT private.cap_push_shift_hours('33333333-3333-3333-3333-333333333333') = 0, 'repetir não muda nada';
  UPDATE public.cells SET shift_hours = '{"shift1":8,"shift2":8,"shift3":8}', active = true WHERE name = 'Embalagem';
  ASSERT pg_temp.hours('Embalagem') = '7.5/7.75/7.75', 'a tela da célula não diverge';
  UPDATE public.cells SET shift_hours = '{"shift1":8,"shift2":8,"shift3":8}' WHERE name = 'Pintura';
  ASSERT pg_temp.hours('Pintura') = '8/8/8', 'sem capacidade a célula edita';
  INSERT INTO public.cells(id, name) VALUES ('c3000000-0000-0000-0000-000000000009', 'Montagem de módulo');
  INSERT INTO public.sector_cells VALUES ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000009');
  ASSERT pg_temp.hours('Montagem de módulo') = '7.5/7.75/7.75', 'célula nova nasce com as horas do setor';
  UPDATE public.sector_cells SET sector_id = '44444444-4444-4444-4444-444444444444' WHERE cell_id = 'c3000000-0000-0000-0000-000000000009';
  ASSERT (SELECT NOT shift_hours ? 'source' FROM public.cells WHERE name = 'Montagem de módulo'), 'transferida para setor sem capacidade volta a ser editável';
  UPDATE public.sector_cells SET sector_id = '33333333-3333-3333-3333-333333333333' WHERE cell_id = 'c3000000-0000-0000-0000-000000000009';
END $$;

-- 3. Setor que configura a Capacidade pela primeira vez: a régua das metas é a da célula até cada turno entrar.
DO $$ BEGIN
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e4000000-0000-0000-0000-000000000001', 'Cabine', 'Pintura');
  INSERT INTO public.production_machine_goals(date, shift, machine_id, metric_unit, target, target_basis) SELECT current_date - 3, s, 'e4000000-0000-0000-0000-000000000001', 'pieces', 800, 'hour'
    FROM unnest(ARRAY['1º Turno','2º Turno']) s;
  ASSERT NOT EXISTS (SELECT 1 FROM public.cap_machines WHERE machine_id = 'e4000000-0000-0000-0000-000000000001'), 'setor sem capacidade não ganha máquina no cálculo';
  INSERT INTO public.cap_shift_templates(sector_id, code, name, starts, ends, breaks) VALUES ('44444444-4444-4444-4444-444444444444', 'T1', '1º', '06:00', '14:00', '[{"minutes":60}]');
  INSERT INTO public.cap_shift_templates(sector_id, code, name, starts, ends, breaks) VALUES ('44444444-4444-4444-4444-444444444444', 'T2', '2º', '14:00', '20:00', '[{"minutes":0}]');
  ASSERT pg_temp.hours('Pintura') = '7/6/0' AND pg_temp.goals('Cabine', 'target') = '700/600', 'primeira configuração: ' || pg_temp.hours('Pintura') || ' ' || pg_temp.goals('Cabine', 'target');
END $$;

-- 4. Motor: a meta vale até a próxima revisão, e só etapas em peças entram na linha.
DO $$ DECLARE d date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; c record; l record; b jsonb; BEGIN
  SELECT * INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d + 7, d + 7) x WHERE x.machine_name = 'Projepack' AND x.shift_code = 'T1';
  ASSERT c.rate_source = 'meta_turno' AND c.target = 1605 AND c.rate_per_hour = 214, 'meta vigente uma semana depois: ' || row_to_json(c)::text;
  SELECT * INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d - 5, d - 5) x WHERE x.machine_name = 'Projepack' AND x.shift_code = 'T1';
  ASSERT c.target = 1712, 'dia passado usa a revisão daquele dia: ' || row_to_json(c)::text;
  SELECT * INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d - 11, d - 11) x WHERE x.machine_name = 'Projepack' AND x.shift_code = 'T1';
  ASSERT c.rate_source = 'sem_taxa', 'antes da primeira meta não há taxa';
  SELECT * INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d + 3, d + 3) x WHERE x.machine_name = 'Serra' AND x.shift_code = 'T1';
  ASSERT c.rate_source = 'meta_celula' AND c.target = 150 AND c.unit = 'chapas', 'meta da célula vigente: ' || row_to_json(c)::text;
  INSERT INTO public.cap_staffing(sector_id, operator_id, machine_id, shift_code, valid_from)
    VALUES ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-00000000000e', 'e3000000-0000-0000-0000-000000000001', 'T1', d - 20);
  SELECT * INTO l FROM private.cap_line('33333333-3333-3333-3333-333333333333', d + 3, d + 3) x WHERE x.shift_code = 'T1';
  ASSERT l.bottleneck = 'embalagem' AND l.line_capacity > 1000, 'chapas não viram gargalo em peças: ' || row_to_json(l)::text;
  ASSERT (SELECT (s->>'comparable')::boolean = false AND s->>'unit' = 'chapas' FROM jsonb_array_elements(l.stages) s WHERE s->>'stage_code' = 'corte'), 'corte continua na lista';
  b := public.cap_calendar_v1(d + 3, d + 3);
  ASSERT (SELECT (x->>'nominal_line')::numeric >= (x->>'line_capacity')::numeric AND (x->>'target_line')::numeric = 3105 FROM jsonb_array_elements(b->'days') x WHERE x->>'shift_code' = 'T1'), 'linhas do dia: ' || (b->'days')::text;
  -- revisão em outra unidade encerra a anterior, como nas telas de metas
  INSERT INTO public.production_daily_goals(date, shift, cell_name, metric_unit, target) VALUES (d + 5, '1º Turno', 'Chaparia corte', 'covers', 9);
  ASSERT (SELECT x.rate_source FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d + 5, d + 5) x WHERE x.machine_name = 'Serra' AND x.shift_code = 'T1') = 'sem_taxa', 'unidade trocada';
END $$;

-- 5. Máquina ou posto novo entra no cálculo sozinho, no tipo da célula.
DO $$ BEGIN
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000011', 'Projepack 2', 'Embalagem');
  ASSERT pg_temp.type_of('Projepack 2') = 'Embalagem/embalagem', 'mesma célula, mesmo tipo';
  UPDATE public.production_machines SET cell_name = 'Montagem de módulo' WHERE name = 'Montagem de modulo';
  ASSERT pg_temp.type_of('Montagem de modulo') = 'Montagem de módulo/montagem_de_modulo', 'mudou de célula: ' || pg_temp.type_of('Montagem de modulo');
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000012', 'Mesa de separação', 'Separação');
  ASSERT pg_temp.type_of('Mesa de separação') = 'Separação/separacao', 'etapa conhecida: ' || pg_temp.type_of('Mesa de separação');
  ASSERT (SELECT string_agg(name, ' > ' ORDER BY stage_order) FROM public.cap_machine_types WHERE sector_id = '33333333-3333-3333-3333-333333333333')
    = 'Corte > Separação > Montagem de módulo > Embalagem', 'ordem do fluxo: ' || (SELECT string_agg(name || stage_order, ' > ' ORDER BY stage_order) FROM public.cap_machine_types
      WHERE sector_id = '33333333-3333-3333-3333-333333333333');
  -- mesma etapa numa célula com outro nome usa o tipo que já existe
  INSERT INTO public.cells(id, name) VALUES ('c3000000-0000-0000-0000-000000000010', 'Embalagem B'); INSERT INTO public.sector_cells VALUES ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000010');
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000013', 'Bancada B', 'Embalagem B');
  ASSERT pg_temp.type_of('Bancada B') = 'Embalagem/embalagem', 'mesma etapa';
  -- célula renomeada: máquina não muda de tipo
  UPDATE public.cells SET name = 'Montagem final' WHERE name = 'Montagem de módulo';
  UPDATE public.production_machines SET cell_name = 'Montagem final' WHERE cell_name = 'Montagem de módulo';
  ASSERT pg_temp.type_of('Montagem de modulo') = 'Montagem de módulo/montagem_de_modulo', 'renomear a célula não cria tipo';
  ASSERT (SELECT count(*) FROM public.cap_machine_types WHERE sector_id = '33333333-3333-3333-3333-333333333333') = 4, 'sem tipos a mais';
  ASSERT NOT (SELECT active FROM public.cap_machines WHERE machine_id = 'e3000000-0000-0000-0000-000000000004'), 'quem o líder tirou continua fora';
  INSERT INTO public.production_machines(id, name, cell_name, active) VALUES ('e3000000-0000-0000-0000-000000000014', 'Desligada', 'Embalagem', false),
    ('e3000000-0000-0000-0000-000000000015', 'Sem célula cadastrada', 'Inexistente', true);
  ASSERT (SELECT count(*) FROM public.cap_machines WHERE machine_id IN ('e3000000-0000-0000-0000-000000000014', 'e3000000-0000-0000-0000-000000000015')) = 0, 'inativa ou sem célula fica fora';
  ASSERT (SELECT count(*) FROM private.cap_record_revisions WHERE entity = 'machine' AND sector_id = '33333333-3333-3333-3333-333333333333') = 4, 'fica registrado';
END $$;

-- 6. Relógio dos turnos: horário do setor, sem expor o motor.
SET test.perms = '';
SET ROLE authenticated;
DO $$ DECLARE c jsonb := public.get_capacity_shift_clock_v1(); BEGIN
  ASSERT jsonb_array_length(c) = 3 AND c->0 = '{"code":"T1","starts":"06:00","ends":"14:45","breaks":[{"minutes":60,"kind":"refeicao"},{"minutes":15,"kind":"ds_dq"}],"active":true}'::jsonb, 'relógio: ' || c::text;
  PERFORM set_config('test.sector', '', false);
  ASSERT public.get_capacity_shift_clock_v1() = '[]'::jsonb, 'sem setor não há relógio';
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.get_capacity_shift_clock_v1()', 'EXECUTE'), 'anon lê o relógio';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_push_shift_hours(uuid)', 'EXECUTE'), 'authenticated grava horas direto';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_type_for_cell(uuid,text,text,uuid)', 'EXECUTE'), 'authenticated cria tipo direto';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_compute(uuid,date,date,jsonb)', 'EXECUTE'), 'authenticated executa cap_compute';
END $$;
