-- Verificações da etapa 1 do motor de capacidade. Roda depois de fixture.sql e da migração.
-- Cada bloco falha com ASSERT/exceção; ON_ERROR_STOP faz o script parar no primeiro erro.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- 1. Esquema pronto e fechado: nada de leitura direta das tabelas, nada de private para o app.
DO $$ BEGIN
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready';
  ASSERT NOT has_table_privilege('authenticated', 'public.cap_absences', 'SELECT'), 'authenticated lê cap_absences';
  ASSERT NOT has_table_privilege('anon', 'public.cap_settings', 'SELECT'), 'anon lê cap_settings';
  ASSERT NOT has_function_privilege('anon', 'public.cap_board_v1(date,text)', 'EXECUTE'), 'anon executa board';
  ASSERT has_function_privilege('authenticated', 'public.cap_board_v1(date,text)', 'EXECUTE'), 'authenticated sem board';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_compute(uuid,date,date,jsonb)', 'EXECUTE'), 'authenticated executa cap_compute';
END $$;

-- 2. "Pronto quando: as funções respondem com dados vazios sem erro" — como usuário do app.
SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '11111111-1111-1111-1111-111111111111';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';
SET ROLE authenticated;
DO $$ DECLARE b jsonb; c jsonb; s jsonb; BEGIN
  b := public.cap_board_v1('2026-12-14', 'T1');
  ASSERT b->'machines' = '[]'::jsonb AND b->'stages' = '[]'::jsonb AND b->'suggestions' = '[]'::jsonb, 'board vazio: ' || (b)::text;
  ASSERT (b->>'pieces_per_cover')::int = 380, 'capas padrão';
  c := public.cap_calendar_v1('2026-12-01', '2026-12-31');
  ASSERT c->'absences' = '[]'::jsonb AND c->'days' = '[]'::jsonb, 'calendário vazio: ' || (c)::text;
  s := public.cap_simulate_v1('2026-12-14', '2026-12-18', '[]');
  ASSERT s->'days' = '[]'::jsonb, 'simulação vazia: ' || (s)::text;
END $$;
DO $$ BEGIN
  BEGIN PERFORM 1 FROM public.cap_absences; RAISE EXCEPTION 'leu cap_absences direto';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- 3. Assistente monta o piloto numa transação: turno, tipos, máquinas, escala, habilidade.
DO $$ DECLARE r jsonb; BEGIN
  r := public.cap_setup_v1('00000000-0000-0000-0000-0000000000a1', $j${"items":[
    {"entity":"settings","payload":{"pieces_per_cover":380}},
    {"entity":"shift_template","payload":{"id":"f0000000-0000-0000-0000-000000000001","code":"T1","name":"1º turno","starts":"06:00","ends":"14:45","breaks":[{"start":"10:00","minutes":45}],"weekdays":[1,2,3,4,5]}},
    {"entity":"machine_type","payload":{"id":"b0000000-0000-0000-0000-000000000001","name":"Seccionadora","stage_code":"corte","stage_order":1,"rate_per_hour":200,"crew_required":2}},
    {"entity":"machine_type","payload":{"id":"b0000000-0000-0000-0000-000000000002","name":"Furadeira","stage_code":"furacao","stage_order":2,"rate_per_hour":50}},
    {"entity":"machine","payload":{"machine_id":"e0000000-0000-0000-0000-000000000001","machine_type_id":"b0000000-0000-0000-0000-000000000001"}},
    {"entity":"machine","payload":{"machine_id":"e0000000-0000-0000-0000-000000000002","machine_type_id":"b0000000-0000-0000-0000-000000000002"}},
    {"entity":"machine","payload":{"machine_id":"e0000000-0000-0000-0000-000000000003","machine_type_id":"b0000000-0000-0000-0000-000000000002"}},
    {"entity":"staffing","payload":{"operator_id":"a0000000-0000-0000-0000-00000000000a","machine_id":"e0000000-0000-0000-0000-000000000001","shift_code":"T1","valid_from":"2026-12-01"}},
    {"entity":"staffing","payload":{"operator_id":"a0000000-0000-0000-0000-00000000000d","machine_id":"e0000000-0000-0000-0000-000000000001","shift_code":"T1","valid_from":"2026-12-01"}},
    {"entity":"staffing","payload":{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000002","shift_code":"T1","valid_from":"2026-12-01"}},
    {"entity":"staffing","payload":{"operator_id":"a0000000-0000-0000-0000-00000000000c","machine_id":"e0000000-0000-0000-0000-000000000003","shift_code":"T1","valid_from":"2026-12-01"}},
    {"entity":"skill","payload":{"operator_id":"a0000000-0000-0000-0000-00000000000a","machine_type_id":"b0000000-0000-0000-0000-000000000002","level":3}}
  ]}$j$);
  ASSERT (r->>'count')::int = 12, 'setup count';
  -- mesmo pedido de novo devolve o mesmo resultado sem duplicar
  ASSERT public.cap_setup_v1('00000000-0000-0000-0000-0000000000a1', $j${"items":[{"entity":"settings","payload":{"pieces_per_cover":380}}]}$j$) IS NOT NULL;
END $$;

-- 4. Quadro com todos presentes: corte 200×8h×0,85 = 1360; furação 2×(50×8×0,85) = 680; gargalo furação.
DO $$ DECLARE b jsonb; BEGIN
  b := public.cap_board_v1('2026-12-14', 'T1');
  ASSERT jsonb_array_length(b->'machines') = 3, 'máquinas: ' || (b)::text;
  ASSERT (b->'machines'->0->>'scheduled_minutes')::numeric = 480, 'minutos do turno: ' || ((b->'machines'->0))::text;
  ASSERT (b->>'line_capacity')::numeric = 680 AND b->>'bottleneck' = 'furacao', 'linha cheia: ' || (b)::text;
  ASSERT (b->>'line_covers')::numeric = 1.79, 'capas: ' || ((b->>'line_covers'))::text;
  ASSERT b->'suggestions' = '[]'::jsonb, 'sem buraco não sugere nada';
  -- sábado não tem turno
  ASSERT public.cap_board_v1('2026-12-19', 'T1')->'machines' = '[]'::jsonb, 'sábado';
END $$;

-- 5. Carla falta segunda: furação cai para 340 e o motor sugere Ana (nível 3) da seccionadora, com ganho de 340.
DO $$ DECLARE r jsonb; b jsonb; BEGIN
  r := public.cap_command_v1('00000000-0000-0000-0000-0000000000b1', 'absence', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000c","kind":"falta","starts_at":"2026-12-14T06:00:00-03:00","ends_at":"2026-12-14T14:45:00-03:00"}');
  ASSERT r->'record'->>'status' = 'confirmada' AND (r->'record'->>'justified')::boolean = false, 'falta: ' || (r)::text;
  b := public.cap_board_v1('2026-12-14', 'T1');
  ASSERT (b->>'line_capacity')::numeric = 340 AND b->>'bottleneck' = 'furacao', 'linha com falta: ' || (b)::text;
  ASSERT jsonb_array_length(b->'suggestions') = 1, 'sugestões: ' || ((b->'suggestions'))::text;
  ASSERT b->'suggestions'->0->>'operator_name' = 'Ana' AND (b->'suggestions'->0->>'gain_pieces')::numeric = 340, 'sugestão: ' || ((b->'suggestions'->0))::text;
  -- terça segue cheia
  ASSERT (public.cap_board_v1('2026-12-15', 'T1')->>'line_capacity')::numeric = 680, 'terça';
END $$;

-- 6. Simulador: Bruno fora meio turno na terça tira 170 peças da linha; nada é gravado.
DO $$ DECLARE s jsonb; BEGIN
  s := public.cap_simulate_v1('2026-12-15', '2026-12-15',
    '[{"type":"absence","operator_id":"a0000000-0000-0000-0000-00000000000b","starts_at":"2026-12-15T06:00:00-03:00","ends_at":"2026-12-15T10:22:30-03:00"}]');
  ASSERT (s->'days'->0->>'loss_pieces')::numeric = 170, 'perda simulada: ' || (s)::text;
  ASSERT (public.cap_board_v1('2026-12-15', 'T1')->>'line_capacity')::numeric = 680, 'simulação não grava';
END $$;

-- 7. Meta LSM do turno vira a taxa da máquina (400 peças em 8h = 50/h, origem meta_turno).
RESET ROLE;
INSERT INTO public.production_machine_goals(date, shift, machine_id, metric_unit, target, updated_at) VALUES
  ('2026-12-15', '1º Turno', 'e0000000-0000-0000-0000-000000000002', 'peças', 480, now() - interval '1 hour'),
  ('2026-12-15', '1º Turno', 'e0000000-0000-0000-0000-000000000002', 'meters', 9999, now());  -- meta mais nova em outra unidade não vale
SET ROLE authenticated;
DO $$ DECLARE m jsonb; BEGIN
  SELECT x INTO m FROM jsonb_array_elements(public.cap_board_v1('2026-12-15', 'T1')->'machines') x WHERE x->>'machine_name' = 'Furadeira 1';
  ASSERT m->>'rate_source' = 'meta_turno' AND (m->>'rate_per_hour')::numeric = 60 AND (m->>'target')::numeric = 480, 'taxa da meta: ' || (m)::text;
END $$;

-- 8. Regras de escrita.
DO $$ DECLARE r jsonb; BEGIN
  -- sobreposição de ausência
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c1', 'absence', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000c","kind":"atraso","starts_at":"2026-12-14T06:00:00-03:00","ends_at":"2026-12-14T07:00:00-03:00"}');
    RAISE EXCEPTION 'aceitou sobreposição'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_ABSENCE_OVERLAP', SQLERRM; END;
  -- dado de saúde não entra
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c2', 'absence', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","kind":"atestado","start_date":"2026-12-21","days":2,"note":"CID J11"}');
    RAISE EXCEPTION 'aceitou CID'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_HEALTH_DATA_NOT_ALLOWED', SQLERRM; END;
  -- máquina de outro setor
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c3', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000009","shift_code":"T1"}');
    RAISE EXCEPTION 'aceitou máquina de outro setor'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_MACHINE_OUTSIDE_SECTOR', SQLERRM; END;
  -- escala acima de 100% da pessoa no turno
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c4', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000003","shift_code":"T1","valid_from":"2026-12-01"}');
    RAISE EXCEPTION 'aceitou escala dupla'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_STAFFING_OVERLAP', SQLERRM; END;
  -- revisão velha
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c5', 'machine_type', 'save',
    '{"id":"b0000000-0000-0000-0000-000000000002","rate_per_hour":55}', 7);
    RAISE EXCEPTION 'aceitou revisão velha'; EXCEPTION WHEN serialization_failure THEN ASSERT SQLERRM = 'CAP_STALE_REVISION', SQLERRM; END;
  r := public.cap_command_v1('00000000-0000-0000-0000-0000000000c6', 'machine_type', 'save', '{"id":"b0000000-0000-0000-0000-000000000002","rate_per_hour":55}', 1);
  ASSERT (r->>'revision')::int = 2, 'revisão: ' || (r)::text;
  -- mesmo id de pedido com outro conteúdo
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c6', 'machine_type', 'save', '{"id":"b0000000-0000-0000-0000-000000000002","rate_per_hour":60}', 1);
    RAISE EXCEPTION 'aceitou conflito'; EXCEPTION WHEN serialization_failure THEN ASSERT SQLERRM = 'CAP_IDEMPOTENCY_CONFLICT', SQLERRM; END;
  -- repetir o mesmo pedido devolve o mesmo recibo
  ASSERT (public.cap_command_v1('00000000-0000-0000-0000-0000000000c6', 'machine_type', 'save', '{"id":"b0000000-0000-0000-0000-000000000002","rate_per_hour":55}', 1)->>'revision')::int = 2, 'recibo';
  -- campo desconhecido
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c7', 'machine_type', 'save', '{"id":"b0000000-0000-0000-0000-000000000002","sector_id":"22222222-2222-2222-2222-222222222222"}', 2);
    RAISE EXCEPTION 'aceitou sector_id'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_UNKNOWN_FIELD', SQLERRM; END;
  -- operador de outro setor
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c9', 'skill', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000e","machine_type_id":"b0000000-0000-0000-0000-000000000002","level":4}');
    RAISE EXCEPTION 'aceitou operador de outro setor'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_UNKNOWN_OPERATOR', SQLERRM; END;
  -- frações que não se cruzam no tempo não somam: 0,4 (1–10/1) + 0,4 (11–20/1) + 0,3 (1–20/1) passa; mais 0,4 em 5/1 estoura
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000ca', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000003","shift_code":"T2","fraction":0.4,"valid_from":"2027-01-01","valid_until":"2027-01-10"}');
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000cb', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000003","shift_code":"T2","fraction":0.4,"valid_from":"2027-01-11","valid_until":"2027-01-20"}');
  PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000cc', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000002","shift_code":"T2","fraction":0.3,"valid_from":"2027-01-01","valid_until":"2027-01-20"}');
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000cd', 'staffing', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000b","machine_id":"e0000000-0000-0000-0000-000000000001","shift_code":"T2","fraction":0.4,"valid_from":"2027-01-05","valid_until":"2027-01-05"}');
    RAISE EXCEPTION 'aceitou 110%% no dia 5'; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CAP_STAFFING_OVERLAP', SQLERRM; END;
  -- cancelar ausência devolve a capacidade
  r := public.cap_command_v1('00000000-0000-0000-0000-0000000000c8', 'absence', 'cancel',
    jsonb_build_object('id', (SELECT x->>'id' FROM jsonb_array_elements(public.cap_calendar_v1('2026-12-14','2026-12-14')->'absences') x LIMIT 1)), 1);
  ASSERT r->'record'->>'status' = 'cancelada', 'cancelar: ' || (r)::text;
END $$;

-- 9. Férias: quem não aprova lança como prévia; data inicial + 10 dias vira o período no fuso do setor.
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"approve_vacations":false}';
DO $$ DECLARE r jsonb; BEGIN
  r := public.cap_command_v1('00000000-0000-0000-0000-0000000000d1', 'absence', 'save',
    '{"operator_id":"a0000000-0000-0000-0000-00000000000d","kind":"ferias","start_date":"2027-01-04","days":10}');
  ASSERT r->'record'->>'status' = 'previa' AND (r->'record'->>'days')::int = 10, 'férias prévia: ' || (r)::text;
  ASSERT (r->'record'->>'period') = '["2027-01-04 03:00:00+00","2027-01-14 03:00:00+00")', 'período: ' || ((r->'record'->>'period'))::text;
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000d2', 'absence', 'save',
    jsonb_build_object('id', r->'record'->>'id', 'kind', 'ferias', 'status', 'confirmada'), 1);
    RAISE EXCEPTION 'confirmou sem aprovar'; EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM = 'CAP_ACCESS_DENIED', SQLERRM; END;
END $$;

-- 10. Quem só vê capacidade enxerga "ausencia" sem tipo nem nota; quem perdeu a permissão não recebe repetição de recibo.
SET test.perms = '{"view_capacity":true}';
DO $$ DECLARE a jsonb; BEGIN
  SELECT x INTO a FROM jsonb_array_elements(public.cap_calendar_v1('2027-01-01', '2027-01-31')->'absences') x LIMIT 1;
  ASSERT a->>'kind' = 'ausencia' AND a->'note' = 'null'::jsonb AND a->>'operator_name' = 'Davi', 'redação: ' || (a)::text;
  BEGIN PERFORM public.cap_command_v1('00000000-0000-0000-0000-0000000000c6', 'machine_type', 'save', '{"id":"b0000000-0000-0000-0000-000000000002","rate_per_hour":55}', 1);
    RAISE EXCEPTION 'devolveu recibo sem permissão'; EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM = 'CAP_ACCESS_DENIED', SQLERRM; END;
END $$;
SET test.perms = '{"view_capacity":true,"manage_hr_records":true}';
DO $$ BEGIN
  ASSERT (SELECT x->>'kind' FROM jsonb_array_elements(public.cap_calendar_v1('2027-01-01', '2027-01-31')->'absences') x LIMIT 1) = 'ferias', 'RH vê o tipo';
END $$;

-- 11. Sem permissão de ver capacidade, nada sai; sem setor, nada sai.
SET test.perms = '{"view_capacity":false}';
DO $$ BEGIN
  BEGIN PERFORM public.cap_board_v1('2026-12-14', 'T1'); RAISE EXCEPTION 'leu sem permissão';
  EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM = 'CAP_ACCESS_DENIED', SQLERRM; END;
END $$;
SET test.perms = '';
DO $$ BEGIN
  BEGIN PERFORM public.cap_board_v1('2026-12-14', 'T1'); RAISE EXCEPTION 'leu sem acesso ao setor';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'capacity-engine: todas as verificações passaram' AS ok;
