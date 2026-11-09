-- Volume parecido com a produção: :items itens de lote, leituras, peças com e sem desenho.
-- uuid determinístico a partir de um número.
CREATE FUNCTION pg_temp.u(kind int, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
 $$SELECT (lpad(to_hex(kind), 8, '0') || '-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid$$;
INSERT INTO public.production_lot_items
 SELECT pg_temp.u(1, g), (g % 7) + 1, round(((g % 13) * 1.37)::numeric, 2), (g % 5) + 1, (g % 3), 'Item ' || g FROM generate_series(1, :items) g;
INSERT INTO public.production_order_items
 SELECT pg_temp.u(2, g), (g % 4) + 2, (g % 9) * 0.5, (g % 6) + 1, 1 FROM generate_series(1, 500) g;
INSERT INTO public.production_stage_readings(id, item_id, created_at, client_event_id)
 SELECT pg_temp.u(3, g), pg_temp.u(1, (g * 37) % :items + 1), now() - (g || ' seconds')::interval, 'evt-' || g FROM generate_series(1, 2000) g;
-- Peças: 3 por item nos 3000 primeiros itens; metade com desenho analisado.
INSERT INTO public.production_pieces(id, traceability_code, legacy_production_lot_item_id, pcp_import_batch_id)
 SELECT pg_temp.u(4, g), 'TC' || g, pg_temp.u(1, (g - 1) / 3 + 1), pg_temp.u(9, 1) FROM generate_series(1, 9000) g;
INSERT INTO public.pcp_import_rows(id, batch_id, raw_cells, normalized_payload, barcode_normalized)
 SELECT pg_temp.u(5, g), pg_temp.u(9, 1),
   CASE WHEN g % 2 = 0 THEN (SELECT jsonb_agg(CASE WHEN i = 23 THEN to_jsonb('C:\desenhos\peca_' || g || '.png') ELSE to_jsonb('x'::text) END) FROM generate_series(0, 24) i) ELSE NULL END,
   CASE WHEN g % 2 = 1 THEN jsonb_build_object('raw_cells', (SELECT jsonb_agg(CASE WHEN i = 23 THEN to_jsonb('pasta/peca_' || g || '.png') ELSE to_jsonb('x'::text) END) FROM generate_series(0, 24) i)) ELSE '{}'::jsonb END,
   'TC' || g FROM generate_series(1, 9000) g;
INSERT INTO public.pcp_piece_images(id, batch_id, file_key, diagram_analysis)
 SELECT pg_temp.u(6, g), pg_temp.u(9, 1), upper('peca_' || g || '.png'),
   jsonb_build_object('status', CASE WHEN g % 6 = 0 THEN 'detected' WHEN g % 6 = 3 THEN 'reviewed' ELSE 'pending' END)
 FROM generate_series(1, 9000) g;
-- Linhas fora do setor selecionado (a visão as esconde).
INSERT INTO private.hidden_rows SELECT 'production_lot_items', pg_temp.u(1, g) FROM generate_series(1, :items, 97) g;
INSERT INTO private.hidden_rows SELECT 'production_stage_readings', pg_temp.u(3, g) FROM generate_series(5, 2000, 101) g;
INSERT INTO private.hidden_rows SELECT 'production_order_items', pg_temp.u(2, g) FROM generate_series(3, 500, 50) g;
INSERT INTO private.hidden_rows SELECT 'pcp_import_rows', pg_temp.u(5, g) FROM generate_series(12, 9000, 60) g;
ANALYZE;
