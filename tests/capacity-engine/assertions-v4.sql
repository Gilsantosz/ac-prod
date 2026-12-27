-- Verificações da etapa 4 (escala nova espelhada nas alocações antigas e tela Operadores ligada à escala).
-- Roda logo depois da migração v4, que já espelhou a escala salva pelas verificações da etapa 1.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '11111111-1111-1111-1111-111111111111';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';

-- 1. Versão, permissões e espelho inicial
DO $$ DECLARE today date := private.cap_sector_today('11111111-1111-1111-1111-111111111111'); a record; BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261212_capacity_engine_single_page_v4', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v4';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_mirror_staffing(uuid,uuid)', 'EXECUTE'), 'authenticated roda o espelho';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_sync_assignment(jsonb,jsonb)', 'EXECUTE'), 'authenticated roda a sincronia';

  -- Ana: escala T1 na Seccionadora reconhece a alocação antiga da mesma máquina (que mantém o fim em 2030)
  -- e a duplicada da célula inteira termina ontem
  SELECT x.*, k.adopted INTO a FROM public.hr_allocations x JOIN private.cap_staffing_allocations k ON k.allocation_id = x.id
  WHERE x.employee_id = 'd0000000-0000-0000-0000-00000000000a';
  ASSERT a.id = 'a1000000-0000-0000-0000-000000000004' AND a.adopted AND a.valid_until = '2030-12-31', 'Ana reconhecida: ' || row_to_json(a)::text;
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE id = 'a1000000-0000-0000-0000-000000000005') = today - 1, 'Ana duplicada encerrada';
  -- Ana: alocação fora do motor e alocação futura ficam como estavam
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE id = 'a1000000-0000-0000-0000-000000000002') IS NULL, 'célula fora do motor';
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE id = 'a1000000-0000-0000-0000-000000000003') IS NULL, 'alocação futura';

  -- Bruno: a alocação antiga igual (Furadeira 1, turno "1") é reconhecida, não duplicada
  ASSERT (SELECT adopted FROM private.cap_staffing_allocations WHERE allocation_id = 'a1000000-0000-0000-0000-000000000001'), 'Bruno reconhecido';
  ASSERT (SELECT count(*) FROM public.hr_allocations WHERE employee_id = 'd0000000-0000-0000-0000-00000000000b' AND split_part(shift, 'º', 1) = '1') = 1,
    'Bruno sem duplicata no 1º turno';
  -- Bruno: escala futura dividida no T2 vira três alocações futuras, com a participação de cada uma
  ASSERT (SELECT count(*) FROM public.hr_allocations WHERE employee_id = 'd0000000-0000-0000-0000-00000000000b' AND shift = '2º Turno'
    AND valid_from >= '2027-01-01' AND valid_until <= '2027-01-20' AND allocation_fraction IN (0.3, 0.4)) = 3, 'Bruno T2 futuro';

  -- Davi: mudou de turno e máquina na escala nova; a antiga (2º turno, Furação) termina ontem e fica no histórico
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE employee_id = 'd0000000-0000-0000-0000-00000000000d' AND shift = '2º Turno') = today - 1,
    'Davi antiga encerrada';
  ASSERT EXISTS (SELECT 1 FROM private.cap_allocation_changes c JOIN public.hr_allocations x ON x.id = c.allocation_id
    WHERE x.employee_id = 'd0000000-0000-0000-0000-00000000000d' AND c.action = 'encerrada' AND c.before->>'valid_until' IS NULL), 'Davi no histórico';
  ASSERT EXISTS (SELECT 1 FROM public.hr_allocations WHERE employee_id = 'd0000000-0000-0000-0000-00000000000d' AND shift = '1º Turno'
    AND machine_id = 'e0000000-0000-0000-0000-000000000001' AND valid_from = today), 'Davi nova';

  -- Carla não tem cadastro de RH: nada a espelhar
  ASSERT private.cap_mirror_staffing('11111111-1111-1111-1111-111111111111', 'a0000000-0000-0000-0000-00000000000c')->>'skipped' = 'sem_cadastro_rh', 'Carla';
  -- repetir não muda nada
  ASSERT private.cap_mirror_staffing('11111111-1111-1111-1111-111111111111', 'a0000000-0000-0000-0000-00000000000a')
    @> '{"created":0,"adopted":0,"retired":0,"closed_old":0}', 'idempotente';
END $$;

-- 2. Mudanças feitas no assistente chegam às alocações
DO $$ DECLARE today date := private.cap_sector_today('11111111-1111-1111-1111-111111111111'); st record; old_alloc uuid; sched uuid; BEGIN
  -- Ana troca de máquina: a alocação antiga reconhecida termina ontem (fica no histórico) e nasce uma na Furação
  SELECT * INTO st FROM public.cap_staffing WHERE operator_id = 'a0000000-0000-0000-0000-00000000000a' AND shift_code = 'T1';
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004a0', 'staffing', 'save',
    jsonb_build_object('id', st.id, 'machine_id', 'e0000000-0000-0000-0000-000000000002'), st.revision);
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE id = 'a1000000-0000-0000-0000-000000000004') = today - 1, 'reconhecida encerrada';
  -- e troca de novo no mesmo dia: a alocação que o espelho criou hoje é apagada e recriada na máquina nova
  SELECT * INTO st FROM public.cap_staffing WHERE id = st.id;
  SELECT allocation_id INTO old_alloc FROM private.cap_staffing_allocations WHERE staffing_id = st.id;
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004a1', 'staffing', 'save',
    jsonb_build_object('id', st.id, 'machine_id', 'e0000000-0000-0000-0000-000000000003'), st.revision);
  ASSERT NOT EXISTS (SELECT 1 FROM public.hr_allocations WHERE id = old_alloc), 'alocação de hoje apagada';
  ASSERT EXISTS (SELECT 1 FROM private.cap_allocation_changes WHERE allocation_id = old_alloc AND action = 'apagada'), 'apagada no histórico';
  ASSERT (SELECT x.cell_id FROM public.hr_allocations x JOIN private.cap_staffing_allocations k ON k.allocation_id = x.id WHERE k.staffing_id = st.id)
    = 'c0000000-0000-0000-0000-000000000002', 'Ana na Furação';

  -- Bruno sai da Furadeira 1 no T1: a alocação antiga reconhecida não é apagada, só termina ontem
  SELECT * INTO st FROM public.cap_staffing WHERE operator_id = 'a0000000-0000-0000-0000-00000000000b' AND shift_code = 'T1';
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004a2', 'staffing', 'delete', jsonb_build_object('id', st.id), st.revision);
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE id = 'a1000000-0000-0000-0000-000000000001') = today - 1, 'Bruno encerrado';
  ASSERT NOT EXISTS (SELECT 1 FROM private.cap_staffing_allocations WHERE allocation_id = 'a1000000-0000-0000-0000-000000000001'), 'vínculo solto';

  -- Davi sai da escala, mas a alocação dele já tem jornada lançada: não é apagada, termina
  SELECT * INTO st FROM public.cap_staffing WHERE operator_id = 'a0000000-0000-0000-0000-00000000000d' AND shift_code = 'T1';
  SELECT allocation_id INTO old_alloc FROM private.cap_staffing_allocations WHERE staffing_id = st.id;
  INSERT INTO public.hr_schedules(allocation_id) VALUES (old_alloc) RETURNING id INTO sched;
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004a3', 'staffing', 'delete', jsonb_build_object('id', st.id), st.revision);
  ASSERT (SELECT valid_until FROM public.hr_allocations WHERE id = old_alloc) = today, 'alocação com jornada só termina';
  DELETE FROM public.hr_schedules WHERE id = sched;

  -- prazo: escala ganha fim, a alocação acompanha
  SELECT * INTO st FROM public.cap_staffing WHERE operator_id = 'a0000000-0000-0000-0000-00000000000a' AND shift_code = 'T1';
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004a4', 'staffing', 'save',
    jsonb_build_object('id', st.id, 'valid_until', (today + 60)::text), st.revision);
  ASSERT (SELECT x.valid_until FROM public.hr_allocations x JOIN private.cap_staffing_allocations k ON k.allocation_id = x.id WHERE k.staffing_id = st.id)
    = today + 60, 'prazo acompanha';
END $$;

-- 3. Tela Operadores → escala
DO $$ DECLARE today date := private.cap_sector_today('11111111-1111-1111-1111-111111111111'); asg uuid; st record; n integer; BEGIN
  -- Carla passa a ter a Seccionadora como máquina principal: a escala dela no T1 (Furadeira 2, desde 1/12) termina ontem
  -- e começa uma nova na Seccionadora hoje
  INSERT INTO public.operator_machine_assignments(operator_id, machine_id, is_primary) VALUES
    ('a0000000-0000-0000-0000-00000000000c', 'e0000000-0000-0000-0000-000000000001', true) RETURNING id INTO asg;
  ASSERT (SELECT valid_until FROM public.cap_staffing WHERE operator_id = 'a0000000-0000-0000-0000-00000000000c'
    AND machine_id = 'e0000000-0000-0000-0000-000000000003' AND shift_code = 'T1') = today - 1, 'Carla: escala antiga termina';
  SELECT s.* INTO st FROM public.cap_staffing s JOIN private.cap_assignment_staffing k ON k.staffing_id = s.id WHERE k.assignment_id = asg;
  ASSERT st.machine_id = 'e0000000-0000-0000-0000-000000000001' AND st.shift_code = 'T1' AND st.valid_from = today AND st.source = 'operadores',
    'Carla: escala nova ' || row_to_json(st)::text;
  ASSERT EXISTS (SELECT 1 FROM private.cap_record_revisions WHERE record_key = st.id::text AND after->>'motivo' = 'tela Operadores'), 'revisão gravada';

  -- tirar o vínculo apaga a escala que nasceu dele hoje e ninguém editou
  UPDATE public.operator_machine_assignments SET active = false WHERE id = asg;
  ASSERT NOT EXISTS (SELECT 1 FROM public.cap_staffing WHERE id = st.id), 'vínculo desligado encerra a escala';

  -- de novo, mas a escala é editada na página nova: desligar o vínculo não mexe nela
  INSERT INTO public.operator_machine_assignments(operator_id, machine_id, is_primary) VALUES
    ('a0000000-0000-0000-0000-00000000000c', 'e0000000-0000-0000-0000-000000000001', true) RETURNING id INTO asg;
  SELECT s.* INTO st FROM public.cap_staffing s JOIN private.cap_assignment_staffing k ON k.staffing_id = s.id WHERE k.assignment_id = asg;
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004b1', 'staffing', 'save', jsonb_build_object('id', st.id, 'fraction', 0.5), st.revision);
  DELETE FROM public.operator_machine_assignments WHERE id = asg;
  ASSERT (SELECT fraction FROM public.cap_staffing WHERE id = st.id) = 0.5, 'escala editada fica';

  -- máquina fora do motor (outro setor) não mexe na escala
  SELECT count(*) INTO n FROM public.cap_staffing;
  INSERT INTO public.operator_machine_assignments(operator_id, machine_id, is_primary) VALUES
    ('a0000000-0000-0000-0000-00000000000e', 'e0000000-0000-0000-0000-000000000009', true);
  ASSERT (SELECT count(*) FROM public.cap_staffing) = n, 'máquina de outro setor';
  -- vínculo secundário não vira escala
  INSERT INTO public.operator_machine_assignments(operator_id, machine_id, is_primary) VALUES
    ('a0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-000000000002', false);
  ASSERT (SELECT count(*) FROM public.cap_staffing) = n, 'vínculo secundário';

  -- operador desativado sai da escala a partir de hoje
  UPDATE public.operators SET active = false WHERE id = 'a0000000-0000-0000-0000-00000000000c';
  ASSERT NOT EXISTS (SELECT 1 FROM public.cap_staffing WHERE operator_id = 'a0000000-0000-0000-0000-00000000000c'
    AND coalesce(valid_until, 'infinity'::date) >= today), 'desativado fora da escala';
  UPDATE public.operators SET active = true WHERE id = 'a0000000-0000-0000-0000-00000000000c';

  -- erro no espelho nunca bloqueia a escala: sem vínculo de RH ativo, a escala é salva e nada é espelhado
  UPDATE public.hr_employments SET status = 'terminated' WHERE employee_id = 'd0000000-0000-0000-0000-00000000000d';
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000004c1', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000d","machine_id":"e0000000-0000-0000-0000-000000000001","shift_code":"T1"}');
  ASSERT NOT EXISTS (SELECT 1 FROM private.cap_staffing_allocations k JOIN public.cap_staffing s ON s.id = k.staffing_id
    WHERE s.operator_id = 'a0000000-0000-0000-0000-00000000000d' AND coalesce(s.valid_until, 'infinity'::date) >= today), 'sem vínculo ativo';
  UPDATE public.hr_employments SET status = 'active' WHERE employee_id = 'd0000000-0000-0000-0000-00000000000d';
END $$;

SELECT 'capacity-engine v4: todas as verificações passaram' AS ok;
