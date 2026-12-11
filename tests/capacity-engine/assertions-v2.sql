-- Verificações da etapa 2 (leitura do assistente e meta da célula). Roda depois de assertions.sql e da migração v2.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

DO $$ BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261211_capacity_engine_setup_state_v2', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v2';
  ASSERT NOT has_function_privilege('anon', 'public.cap_setup_state_v1()', 'EXECUTE'), 'anon lê o assistente';
  ASSERT has_function_privilege('authenticated', 'public.cap_setup_state_v1()', 'EXECUTE'), 'authenticated sem assistente';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_shift_code(text)', 'EXECUTE'), 'authenticated executa cap_shift_code';
  ASSERT private.cap_shift_code('1') = 'T1' AND private.cap_shift_code('2º Turno') = 'T2' AND private.cap_shift_code(' t3 ') = 'T3'
    AND private.cap_shift_code('Turno A') IS NULL AND private.cap_shift_code(NULL) IS NULL, 'códigos de turno';
END $$;

SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '11111111-1111-1111-1111-111111111111';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';
SET ROLE authenticated;

-- 1. Retrato do setor para o assistente.
DO $$ DECLARE st jsonb; p jsonb; BEGIN
  st := public.cap_setup_state_v1();
  ASSERT (st->>'configured')::boolean AND (st->'permissions'->>'configure')::boolean, 'configurado: ' || (st)::text;
  ASSERT jsonb_array_length(st->'machines') = 3, 'só máquinas do setor: ' || ((st->'machines'))::text;
  ASSERT (SELECT bool_and((m->>'configured')::boolean AND m->>'unit' = 'pecas') FROM jsonb_array_elements(st->'machines') m), 'máquinas ligadas';
  ASSERT (SELECT m->>'cell_name' FROM jsonb_array_elements(st->'machines') m WHERE m->>'name' = 'Furadeira 2') = 'Furação', 'célula sem espaços';
  ASSERT jsonb_array_length(st->'operators') = 4 AND st->'operators'->0->>'name' = 'Ana' AND st->'operators'->0->>'shift_code' = 'T1', 'operadores: ' || ((st->'operators'))::text;
  ASSERT jsonb_array_length(st->'machine_types') = 2 AND jsonb_array_length(st->'shift_templates') = 1, 'tipos e turnos';
  ASSERT jsonb_array_length(st->'skills') = 1, 'habilidades';
  -- proposta de turnos: horário mais comum de cada turno
  ASSERT st->'proposal'->'shift_templates' = '[{"code":"T1","ends":"14:00","starts":"06:00"},{"code":"T2","ends":"22:30","starts":"14:30"}]'::jsonb,
    'turnos propostos: ' || ((st->'proposal'->'shift_templates'))::text;
  -- proposta de escala: Ana (máquina principal), Bruno (vínculo principal vence a máquina principal), Davi (alocação do RH no T2)
  p := st->'proposal'->'staffing';
  ASSERT jsonb_array_length(p) = 3, 'escala proposta: ' || (p)::text;
  ASSERT (SELECT x->>'machine_id' FROM jsonb_array_elements(p) x WHERE x->>'operator_id' = 'a0000000-0000-0000-0000-00000000000b') = 'e0000000-0000-0000-0000-000000000002', 'Bruno';
  ASSERT (SELECT x->>'source' FROM jsonb_array_elements(p) x WHERE x->>'operator_id' = 'a0000000-0000-0000-0000-00000000000b') = 'operator_machine_assignments', 'fonte Bruno';
  ASSERT (SELECT x->>'shift_code' || '/' || (x->>'source') FROM jsonb_array_elements(p) x WHERE x->>'operator_id' = 'a0000000-0000-0000-0000-00000000000d') = 'T2/hr_allocations', 'Davi';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p) x WHERE x->>'operator_id' = 'a0000000-0000-0000-0000-00000000000e'), 'outro setor fora';
END $$;

-- 2. Meta da célula vira taxa quando a máquina não tem meta: 800 peças na Furação ÷ 2 furadeiras ÷ 8 h = 50/h.
RESET ROLE;
INSERT INTO public.production_daily_goals(date, shift, cell_name, metric_unit, target) VALUES
  ('2026-12-16', '1º Turno', 'Furação ', 'pieces', 800),
  ('2026-12-16', '1º Turno', 'Corte', 'covers', 9),          -- capas não são unidade de máquina: não vale
  ('2026-12-15', '1º Turno', 'Furação', 'pieces', 2000);     -- no dia 15 a meta da Furadeira 1 vence a da célula
SET ROLE authenticated;
DO $$ DECLARE b jsonb; m jsonb; BEGIN
  b := public.cap_board_v1('2026-12-16', 'T1');
  SELECT x INTO m FROM jsonb_array_elements(b->'machines') x WHERE x->>'machine_name' = 'Furadeira 2';
  ASSERT m->>'rate_source' = 'meta_celula' AND (m->>'rate_per_hour')::numeric = 50 AND (m->>'target')::numeric = 400, 'meta da célula: ' || (m)::text;
  SELECT x INTO m FROM jsonb_array_elements(b->'machines') x WHERE x->>'machine_name' = 'Seccionadora';
  ASSERT m->>'rate_source' = 'tipo', 'capas não viram taxa: ' || (m)::text;
  SELECT x INTO m FROM jsonb_array_elements(public.cap_board_v1('2026-12-15', 'T1')->'machines') x WHERE x->>'machine_name' = 'Furadeira 1';
  ASSERT m->>'rate_source' = 'meta_turno' AND (m->>'rate_per_hour')::numeric = 60, 'meta da máquina vence: ' || (m)::text;
  SELECT x INTO m FROM jsonb_array_elements(public.cap_board_v1('2026-12-15', 'T1')->'machines') x WHERE x->>'machine_name' = 'Furadeira 2';
  ASSERT m->>'rate_source' = 'meta_celula' AND (m->>'target')::numeric = 1000, 'célula no dia 15: ' || (m)::text;
END $$;

-- 3. Sem permissão de ver capacidade, o assistente não abre.
SET test.perms = '{"view_capacity":false}';
DO $$ BEGIN
  BEGIN PERFORM public.cap_setup_state_v1(); RAISE EXCEPTION 'leu sem permissão';
  EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM = 'CAP_ACCESS_DENIED', SQLERRM; END;
END $$;
RESET ROLE;
SELECT 'capacity-engine v2: todas as verificações passaram' AS ok;
