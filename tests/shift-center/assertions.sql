SET ROLE authenticated;
DO $$ DECLARE r jsonb := public.get_shift_center_summary_v1(date '2026-11-08');
BEGIN
  ASSERT r->>'version' = '1', 'versão';
  ASSERT jsonb_array_length(r->'lots') = 2, 'só lotes abertos do setor: ' || (r->'lots')::text;
  ASSERT r->'lots'->0->>'code' = '16012' AND r->'lots'->1->>'code' = '16002', 'mais recente primeiro';
  ASSERT (r->'replacements'->>'open')::int = 3, 'reposições abertas do setor: ' || (r->'replacements')::text;
  ASSERT (r->'replacements'->>'delayed')::int = 2, 'mais de 24 h';
  ASSERT r->'replacements'->'by_lot'->0->>'order_number' = '147001' AND (r->'replacements'->'by_lot'->0->>'open')::int = 2, 'por pedido, mais antiga primeiro';
  ASSERT r->'replacements'->'by_cell'->0->>'cell' = 'Corte' AND r->'replacements'->'by_cell'->1->>'cell' = 'Sem célula', 'por célula';
  ASSERT (r->'quality'->>'open')::int = 2 AND (r->'quality'->>'critical')::int = 1 AND (r->'quality'->>'overdue')::int = 1, 'NCs: ' || (r->'quality')::text;
  ASSERT jsonb_array_length(r->'collection') = 1, 'coleta só do dia (fuso de São Paulo): ' || (r->'collection')::text;
  ASSERT (r->'collection'->0->>'readings')::int = 2 AND (r->'collection'->0->>'blocked')::int = 1, 'leituras e bloqueios';
  ASSERT (r->'downtime'->>'occurrences')::int = 2 AND (r->'downtime'->>'occurrence_minutes')::numeric = 42, 'ocorrências: ' || (r->'downtime')::text;
  ASSERT (r->'downtime'->>'entries_with_downtime')::int = 1 AND (r->'downtime'->>'entry_minutes')::numeric = 15, 'apontamentos com parada';
  RAISE NOTICE 'ok: %', r;
END $$;
DO $$ BEGIN
  PERFORM public.get_shift_center_summary_v1(date '2020-01-01');
  RAISE EXCEPTION 'data fora do intervalo deveria falhar';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'data inválida recusada';
END $$;
SET test.denied = 'on';
DO $$ BEGIN
  PERFORM public.get_shift_center_summary_v1(null);
  RAISE EXCEPTION 'sem acesso deveria falhar';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'acesso negado respeitado';
END $$;
RESET test.denied;
RESET ROLE;
DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.get_shift_center_summary_v1(date)', 'EXECUTE'), 'anon não executa';
  ASSERT has_function_privilege('authenticated', 'public.get_shift_center_summary_v1(date)', 'EXECUTE'), 'authenticated executa';
  RAISE NOTICE 'permissões ok';
END $$;
