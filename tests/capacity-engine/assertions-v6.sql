-- Verificações da etapa 6 (capacidade pelos lotes do PCP). Roda depois de seed-v6.sql e da migração v6.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '33333333-3333-3333-3333-333333333333';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';
CREATE FUNCTION pg_temp.skill(p_operator text, p_stage text) RETURNS integer LANGUAGE sql AS $$
  SELECT k.level::integer FROM public.cap_skills k JOIN public.operators o ON o.id = k.operator_id JOIN public.cap_machine_types t ON t.id = k.machine_type_id
  WHERE o.name = p_operator AND t.stage_code = p_stage $$;
CREATE FUNCTION pg_temp.line(p_offset integer) RETURNS TABLE (bottleneck text, line_capacity numeric, stages jsonb) LANGUAGE sql AS $$
  SELECT l.bottleneck, l.line_capacity, l.stages FROM private.cap_line('33333333-3333-3333-3333-333333333333', (now() AT TIME ZONE 'America/Sao_Paulo')::date + p_offset,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date + p_offset) l WHERE l.shift_code = 'T1' $$;
CREATE FUNCTION pg_temp.stage(p_offset integer, p_stage text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT s FROM pg_temp.line(p_offset) l, jsonb_array_elements(l.stages) s WHERE s->>'stage_code' = p_stage $$;

CREATE FUNCTION pg_temp.day(p_offset integer) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date + p_offset $$;

-- 1. Acerto inicial: Marcenaria com etapa própria antes da Separação, com a gente e as pessoas por máquina que já tinha.
DO $$ DECLARE t record; m record; BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261224_capacity_engine_lots_v6', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v6';
  SELECT * INTO m FROM public.cap_machines WHERE machine_id = 'e3000000-0000-0000-0000-000000000020';
  SELECT * INTO t FROM public.cap_machine_types WHERE id = m.machine_type_id;
  ASSERT t.name = 'Marcenaria' AND t.stage_code = 'marcenaria' AND t.unit = 'pecas', 'tipo próprio: ' || row_to_json(t)::text;
  ASSERT (SELECT string_agg(name, ' > ' ORDER BY stage_order) FROM public.cap_machine_types WHERE sector_id = '33333333-3333-3333-3333-333333333333')
    = 'Corte > Marcenaria > Separação > Montagem de módulo > Embalagem', 'ordem do fluxo: ' || (SELECT string_agg(name || stage_order, ' > ' ORDER BY stage_order)
      FROM public.cap_machine_types WHERE sector_id = '33333333-3333-3333-3333-333333333333');
  ASSERT m.crew_required = 2 AND m.active, 'pessoas por máquina preservadas';
  ASSERT (SELECT count(*) FROM public.cap_staffing WHERE machine_id = m.machine_id) = 1, 'escala preservada';
  ASSERT (SELECT count(*) FROM private.cap_record_revisions WHERE entity = 'machine' AND record_key = m.machine_id::text AND before->>'machine_type_id' = 'b3000000-0000-0000-0000-000000000006') = 1, 'mudança registrada';
  ASSERT pg_temp.skill('Pessoa Marcenaria', 'marcenaria') = 4 AND pg_temp.skill('Pessoa Marcenaria', 'embalagem') = 4, 'nível da Marcenaria';
  ASSERT pg_temp.skill('Pessoa Montagem', 'montagem_de_modulo') = 2, 'nível de quem mudou antes desta migração';
  ASSERT pg_temp.skill('Pessoa Embalagem', 'marcenaria') IS NULL AND pg_temp.skill('Pessoa Embalagem', 'montagem_de_modulo') IS NULL, 'sem nível a mais';
END $$;

-- 2. Roteiro do lote: cada peça conta nas etapas por onde passa; cava passa na Usinagem e na Marcenaria.
DO $$ DECLARE a jsonb := private.cap_lot_route_load('f1000000-0000-0000-0000-000000000001'); b jsonb := private.cap_lot_route_load('f1000000-0000-0000-0000-000000000002');
  m jsonb := private.cap_lot_route_pending('f1000000-0000-0000-0000-000000000002'); BEGIN
  ASSERT a @> '{"all":10,"cut":10,"edge":8,"drill":5,"machining":3,"joinery":2,"separation":10,"packaging":10,"edge_measured":4,"edge_m":16,"cut_m2":5}', 'carga: ' || a::text;
  ASSERT b @> '{"all":4,"cut":4,"edge":0,"joinery":0,"edge_m":0}', 'reposição e peça cancelada não contam: ' || b::text;
  ASSERT m @> '{"all":2,"cut":1,"separation":2,"packaging":2}', 'o que falta: ' || m::text;
END $$;

-- 3. Antes do plano: a tela sabe quais lotes faltam e a linha fica como era (só etapas em peças).
SET ROLE authenticated;
DO $$ DECLARE b jsonb; BEGIN
  b := public.cap_board_v2(pg_temp.day(3), 'T1');
  ASSERT NOT (b->>'by_lot')::boolean AND b->'lots'->>'mode' = 'auto', 'sem plano: ' || (b->'lots')::text;
  ASSERT (SELECT string_agg(x->>'code', ',') FROM jsonb_array_elements(b->'lots'->'lots') x WHERE (x->>'chosen')::boolean AND NOT (x->>'planned')::boolean) = '16191,16190', 'abertos, sem o encerrado';
  ASSERT jsonb_array_length(public.cap_lot_pieces_v1('f1000000-0000-0000-0000-000000000001')->'materials'->0->'pieces') = 1, 'peças iguais agrupadas';
  ASSERT public.cap_lot_pieces_v1('f1000000-0000-0000-0000-000000000001')::text !~* 'cliente|customer|barcode', 'sem dado de cliente';
END $$;
-- plano que não bate com as peças do banco é recusado
DO $$ BEGIN
  PERFORM public.cap_lot_plan_save_v1('f1000000-0000-0000-0000-000000000001', '{"version":1,"materials":[{"material":"MDF","thickness":15,"pieces":9,"sheets":2,"sheet_m2":5.0875,"area_m2":5,"offcut_m2":0,"scrap_m2":1,"grain":false,"from_offcut":false}]}');
  RAISE EXCEPTION 'aceitou plano errado';
EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_CUT_MISMATCH', SQLERRM; END $$;
DO $$ DECLARE r jsonb; BEGIN
  r := public.cap_lot_plan_save_v1('f1000000-0000-0000-0000-000000000001', '{"version":1,"materials":[{"material":"MDF BRANCO","thickness":15,"pieces":10,"sheets":2,"sheet_m2":5.0875,"area_m2":5,"offcut_m2":4,"scrap_m2":1.175,"grain":false,"from_offcut":false}]}');
  ASSERT (r->>'sheets')::int = 2 AND r->'route_load'->>'machining' = '3', 'plano salvo: ' || r::text;
  r := public.cap_lot_plan_save_v1('f1000000-0000-0000-0000-000000000002');
  ASSERT r->>'sheets' IS NULL AND (r->>'pieces')::int = 4, 'só a carga: ' || r::text;
END $$;
RESET ROLE;

-- 4. Conta por peça embalada: lote com mais peças pendentes pesa mais; a Marcenaria entra na proporção dela e não trava a linha.
DO $$ DECLARE f jsonb; l record; b jsonb; full_line jsonb; BEGIN
  f := private.cap_lot_fractions('33333333-3333-3333-3333-333333333333');
  -- 16191 pesa 10 e 16190 pesa 2: marcenaria (0,2*10 + 0*2)/12; chapas só do lote com plano de corte
  ASSERT (f->>'marcenaria')::numeric = 0.166667 AND (f->>'corte')::numeric = 0.2 AND (f->>'embalagem')::numeric = 1 AND (f->>'montagem_de_modulo')::numeric = 1, 'por peça: ' || f::text;
  f := private.cap_lot_fractions('33333333-3333-3333-3333-333333333333', ARRAY['f1000000-0000-0000-0000-000000000001']::uuid[]);
  ASSERT (f->>'marcenaria')::numeric = 0.2, 'só o lote pedido: ' || f::text;
  SELECT * INTO l FROM pg_temp.line(3);
  ASSERT l.bottleneck IS DISTINCT FROM 'marcenaria', 'gargalo: ' || l.bottleneck;
  ASSERT (pg_temp.stage(3, 'corte')->>'comparable')::boolean AND (pg_temp.stage(3, 'corte')->>'line_equivalent')::numeric = round((pg_temp.stage(3, 'corte')->>'available')::numeric / 0.2, 1), 'chapas lidas em peças';
  ASSERT (pg_temp.stage(3, 'marcenaria')->>'target')::numeric = 77.5, 'meta da Marcenaria intacta: ' || pg_temp.stage(3, 'marcenaria')::text;
  -- célula que o roteiro não identifica e metros que não são de borda: sem necessidade inventada
  INSERT INTO public.cap_machine_types(sector_id, name, stage_code, stage_order, unit) VALUES
    ('33333333-3333-3333-3333-333333333333', 'Expedição', 'expedicao', 20, 'pecas'), ('33333333-3333-3333-3333-333333333333', 'Usinagem em metros', 'usinagem', 21, 'metros');
  f := private.cap_lot_fractions('33333333-3333-3333-3333-333333333333');
  ASSERT NOT f ? 'expedicao' AND NOT f ? 'usinagem' AND f ? 'montagem_de_modulo', 'etapa sem dado fica de fora: ' || f::text;
  DELETE FROM public.cap_machine_types WHERE sector_id = '33333333-3333-3333-3333-333333333333' AND stage_order IN (20, 21);
  -- sem nenhuma peça na etapa, ela não limita
  f := private.cap_lot_fractions('33333333-3333-3333-3333-333333333333', ARRAY['f1000000-0000-0000-0000-000000000002']::uuid[]);
  SELECT s INTO b FROM private.cap_line('33333333-3333-3333-3333-333333333333', pg_temp.day(3), pg_temp.day(3), '[]', f) x, jsonb_array_elements(x.stages) s
    WHERE x.shift_code = 'T1' AND s->>'stage_code' = 'marcenaria';
  ASSERT NOT (b->>'comparable')::boolean, 'lote sem Marcenaria: ' || b::text;
END $$;

-- 5. Meta manda: célula com meta própria usa a dela, repartida pelas máquinas; equipe completa entrega a meta, sem desconto.
DO $$ DECLARE c record; total numeric; nominal numeric; d date := pg_temp.day(4); BEGIN
  INSERT INTO public.production_daily_goals(date, shift, cell_name, metric_unit, target) VALUES (pg_temp.day(-10), '1º Turno', 'Embalagem', 'pieces', 1500);
  SELECT sum(x.target), sum(x.nominal_capacity) INTO total, nominal FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d, d) x WHERE x.stage_code = 'embalagem' AND x.shift_code = 'T1' AND x.machine_name LIKE 'Projepack%';
  ASSERT round(total) = 1500 AND round(nominal) = 1500, 'soma da célula é a meta dela: ' || total || ' / ' || nominal;
  UPDATE public.cells SET goal_mode = 'machines' WHERE name = 'Embalagem';
  SELECT x.* INTO c FROM private.cap_compute('33333333-3333-3333-3333-333333333333', d, d) x WHERE x.machine_name = 'Projepack' AND x.shift_code = 'T1';
  ASSERT c.target = 1605 AND c.rate_source = 'meta_turno' AND c.efficiency = 1 AND c.nominal_capacity = 1605, 'por máquinas: ' || row_to_json(c)::text;
  UPDATE public.cells SET goal_mode = NULL WHERE name = 'Embalagem';
END $$;

-- 6. Escolha dos lotes: vale para o setor, só com lote aberto; ajuste do corte refaz os planos; prazo e resumo.
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := public.cap_lot_scope_save_v1('manual', ARRAY['f1000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000003']::uuid[]);
  ASSERT r->>'mode' = 'manual' AND (SELECT string_agg(x->>'code', ',') FROM jsonb_array_elements(r->'lots') x WHERE (x->>'chosen')::boolean) = '16190', 'encerrado fica de fora: ' || r::text;
  ASSERT (SELECT string_agg(x->>'code', ',') FROM jsonb_array_elements(public.cap_board_v2(pg_temp.day(3), 'T1', ARRAY['f1000000-0000-0000-0000-000000000001']::uuid[])->'lots'->'lots') x WHERE (x->>'chosen')::boolean) = '16191', 'simular não muda a escolha';
  ASSERT public.cap_board_v2(pg_temp.day(3), 'T1')->'lots'->>'mode' = 'manual', 'escolha continua salva';
  ASSERT jsonb_typeof(public.cap_board_suggestions_v1(pg_temp.day(3), 'T1')) = 'array', 'remanejamentos à parte';
  ASSERT (SELECT bool_and(NOT (x->>'stale')::boolean) FROM jsonb_array_elements(public.cap_board_v2(pg_temp.day(3), 'T1')->'lots'->'lots') x), 'plano em dia';
  r := public.cap_lot_forecast_v1(pg_temp.day(1), 3, ARRAY['f1000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000002']::uuid[]);
  ASSERT (SELECT (x->>'pending')::numeric = 12 AND (x->>'required')::numeric = 14 FROM jsonb_array_elements(r->'stages') x WHERE x->>'stage_code' = 'embalagem'), 'falta embalar: ' || (r->'stages')::text;
  ASSERT (SELECT (x->>'pending')::numeric = 2 FROM jsonb_array_elements(r->'stages') x WHERE x->>'stage_code' = 'corte'), 'chapas que faltam: ' || (r->'stages')::text;
  ASSERT jsonb_array_length(r->'shifts') >= 6 AND r->'shifts'->0->'available' ? 'embalagem' AND r->'shifts'->0->'full' ? 'embalagem', 'turnos: ' || (r->'shifts'->0)::text;
  ASSERT public.cap_lot_plans_v1(ARRAY['f1000000-0000-0000-0000-000000000001']::uuid[])->0->'cut'->'materials'->0->>'sheets' = '2', 'resumo do corte';
  r := public.cap_lot_scope_save_v1('auto', '{}', '{"kerf":4,"trim":10}');
  ASSERT r->>'mode' = 'auto' AND r->'cut_settings'->>'kerf' = '4', 'ajustes do corte';
  ASSERT (SELECT bool_and(x->>'sheets' IS NULL) FROM jsonb_array_elements(r->'lots') x), 'serra nova refaz os planos';
END $$;
DO $$ BEGIN PERFORM public.cap_lot_scope_save_v1('manual', '{}'); RAISE EXCEPTION 'manual sem lote'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_LOTS_REQUIRED', SQLERRM; END $$;
DO $$ BEGIN PERFORM public.cap_lot_scope_save_v1('auto', '{}', '{"kerf":99}'); RAISE EXCEPTION 'serra de 99 mm'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM = 'CAP_INVALID_COMMAND', SQLERRM; END $$;
SET test.perms = '{"view_capacity":true}';
DO $$ BEGIN PERFORM public.cap_lot_scope_save_v1('auto'); RAISE EXCEPTION 'quem só vê trocou os lotes'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';

-- 7. Lote encerrado sai da conta sozinho; escolha só com encerrados volta ao automático.
DO $$ BEGIN
  UPDATE public.cap_settings SET lot_mode = 'manual', lot_batches = ARRAY['f1000000-0000-0000-0000-000000000002']::uuid[] WHERE sector_id = '33333333-3333-3333-3333-333333333333';
  UPDATE sector_workspace.promob_import_batches SET production_completed_at = now() WHERE general_lot_code = '16190';
  ASSERT (SELECT bool_and(mode = 'auto') AND string_agg(code, ',') FILTER (WHERE chosen) = '16191' FROM private.cap_lot_scope('33333333-3333-3333-3333-333333333333')), 'volta ao automático';
  ASSERT (SELECT count(*) FROM private.cap_lot_scope('11111111-1111-1111-1111-111111111111')) = 0, 'outro setor não lê os lotes';
END $$;

-- 8. Posto que muda de célula leva o nível de quem está na escala; máquina nova da Marcenaria entra na etapa dela.
DO $$ BEGIN
  UPDATE public.production_machines SET cell_name = 'Separação' WHERE name = 'Projepack';
  ASSERT pg_temp.skill('Pessoa Embalagem', 'separacao') = 3 AND pg_temp.skill('Pessoa Embalagem', 'embalagem') = 3, 'nível acompanha a mudança';
  UPDATE public.production_machines SET cell_name = 'Embalagem' WHERE name = 'Projepack';
  ASSERT (SELECT count(*) FROM public.cap_skills k JOIN public.operators o ON o.id = k.operator_id WHERE o.name = 'Pessoa Embalagem') = 2, 'voltar não duplica';
  INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000021', 'Bancada 2', 'Marcenaria');
  ASSERT (SELECT t.stage_code = 'marcenaria' FROM public.cap_machines m JOIN public.cap_machine_types t ON t.id = m.machine_type_id
    WHERE m.machine_id = 'e3000000-0000-0000-0000-000000000021'), 'máquina nova da Marcenaria';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_carry_skills(uuid,uuid,uuid)', 'EXECUTE'), 'authenticated copia habilidades';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_lot_scope(uuid,uuid[])', 'EXECUTE'), 'authenticated lê lotes de outro setor';
  ASSERT NOT has_function_privilege('anon', 'public.cap_board_v2(date,text,uuid[])', 'EXECUTE'), 'anon abre o painel';
  ASSERT NOT has_table_privilege('authenticated', 'public.cap_lot_plans', 'SELECT'), 'authenticated lê a tabela direto';
  -- nada foi pendurado nas tabelas da Coleta
  ASSERT (SELECT count(*) FROM pg_trigger WHERE tgrelid IN ('public.production_pieces'::regclass, 'public.production_lot_items'::regclass) AND NOT tgisinternal) = 0, 'gatilho nas peças';
END $$;
