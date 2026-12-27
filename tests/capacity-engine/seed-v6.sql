-- O que a etapa 6 lê do PCP: a visão dos lotes do setor, as peças com o roteiro e a metragem de borda.
CREATE SCHEMA sector_workspace;
CREATE TABLE sector_workspace.promob_import_batches (id uuid PRIMARY KEY, general_lot_code text, imported_at timestamptz, total_parts integer, pending_parts integer, status text,
  production_closed_at timestamptz, production_completed_at timestamptz, production_archived boolean);
CREATE TABLE public.production_lot_items (id uuid PRIMARY KEY, edge_meters numeric);
CREATE TABLE public.production_pieces (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), pcp_import_batch_id uuid, legacy_production_lot_item_id uuid, material text, color text,
  thickness numeric, width numeric, height numeric, is_active boolean, is_replacement boolean, route_steps text[], completed_steps text[]);
ALTER TABLE public.cells ADD COLUMN goal_mode text;
INSERT INTO sector_workspace.promob_import_batches VALUES
  ('f1000000-0000-0000-0000-000000000001', '16191', now() - interval '1 day', 10, 10, 'processed', NULL, NULL, false),
  ('f1000000-0000-0000-0000-000000000002', '16190', now() - interval '2 days', 4, 2, 'processed', NULL, NULL, false),
  ('f1000000-0000-0000-0000-000000000003', '16100', now() - interval '30 days', 5, 0, 'processed', now(), now(), false);
INSERT INTO public.production_lot_items SELECT ('ab000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, CASE WHEN n <= 4 THEN 2 ELSE 0 END FROM generate_series(1, 10) n;
-- 16191: 10 peças; todas cortadas, 8 com borda (4 medidas, 2 m cada), 5 furadas, 3 na usinagem, 1 Marcenaria direta e 1 porta com cava
INSERT INTO public.production_pieces(pcp_import_batch_id, legacy_production_lot_item_id, material, color, thickness, width, height, is_active, is_replacement, route_steps, completed_steps)
SELECT 'f1000000-0000-0000-0000-000000000001', ('ab000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'MDF BRANCO TX 2F 2750X1850X15MM', CASE WHEN n = 3 THEN 'COR CAVA PRETO' ELSE '0' END,
  15, 1000, 500, true, false, array_remove(ARRAY['cut', CASE WHEN n <= 8 THEN 'edge' END, CASE WHEN n <= 5 THEN 'drill' END, CASE WHEN n IN (1, 2) THEN 'canal' WHEN n = 3 THEN 'sorrento' END,
    CASE WHEN n = 9 THEN 'joinery' END, 'separation', 'packaging'], NULL), '{}' FROM generate_series(1, 10) n;
-- 16190: 4 peças sem usinagem, duas embaladas e uma só cortada; mais uma reposição e uma cancelada, que não contam
INSERT INTO public.production_pieces(pcp_import_batch_id, material, thickness, width, height, is_active, is_replacement, route_steps, completed_steps)
SELECT 'f1000000-0000-0000-0000-000000000002', 'MDF AURORA TRAMA 2F 2750X1850X18MM', 18, 800, 400, n <> 6, n = 5, ARRAY['cut','separation','packaging'],
  CASE WHEN n <= 2 THEN ARRAY['cut','separation','packaging'] WHEN n = 3 THEN ARRAY['cut'] ELSE '{}' END FROM generate_series(1, 6) n;
-- Marcenaria como estava na produção em 24/12/2026: máquina da célula Marcenaria no tipo Embalagem, com gente na escala.
-- Roda depois das verificações da etapa 5 e antes da migração v6.
\set ON_ERROR_STOP on
INSERT INTO public.cells(id, name) VALUES ('c3000000-0000-0000-0000-000000000020', 'Marcenaria');
INSERT INTO public.sector_cells VALUES ('33333333-3333-3333-3333-333333333333', 'c3000000-0000-0000-0000-000000000020');
INSERT INTO public.production_machines(id, name, cell_name) VALUES ('e3000000-0000-0000-0000-000000000020', 'Bancada', 'Marcenaria');
-- a etapa 5 cria o tipo próprio; na produção o assistente antigo tinha deixado a máquina na Embalagem
UPDATE public.cap_machines SET machine_type_id = 'b3000000-0000-0000-0000-000000000006', crew_required = 2 WHERE machine_id = 'e3000000-0000-0000-0000-000000000020';
DELETE FROM private.cap_record_revisions WHERE record_key = 'e3000000-0000-0000-0000-000000000020';
DELETE FROM public.cap_machine_types WHERE stage_code = 'marcenaria' AND sector_id = '33333333-3333-3333-3333-333333333333';
INSERT INTO public.production_machine_goals(date, shift, machine_id, cell_name, metric_unit, target)
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date - 10, s, 'e3000000-0000-0000-0000-000000000020', 'Marcenaria', 'pieces', 77.5 FROM unnest(ARRAY['1º Turno','2º Turno']) s;
INSERT INTO public.operators(id, name) VALUES ('a0000000-0000-0000-0000-0000000000a1', 'Pessoa Marcenaria'), ('a0000000-0000-0000-0000-0000000000a2', 'Pessoa Montagem'),
  ('a0000000-0000-0000-0000-0000000000a3', 'Pessoa Embalagem');
INSERT INTO public.sector_operators(sector_id, operator_id) SELECT '33333333-3333-3333-3333-333333333333', id FROM public.operators WHERE id::text LIKE 'a0000000-0000-0000-0000-0000000000a_';
INSERT INTO public.cap_staffing(sector_id, operator_id, machine_id, shift_code, valid_from) VALUES
  ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a1', 'e3000000-0000-0000-0000-000000000020', 'T1', current_date - 20),
  ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a2', 'e3000000-0000-0000-0000-000000000002', 'T1', current_date - 20),
  ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a3', 'e3000000-0000-0000-0000-000000000001', 'T2', current_date - 20);
-- todos com nível só na Embalagem; a Montagem mudou de etapa na etapa 5 sem levar o nível
INSERT INTO public.cap_skills(sector_id, operator_id, machine_type_id, level) VALUES
  ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a1', 'b3000000-0000-0000-0000-000000000006', 4),
  ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a2', 'b3000000-0000-0000-0000-000000000006', 2),
  ('33333333-3333-3333-3333-333333333333', 'a0000000-0000-0000-0000-0000000000a3', 'b3000000-0000-0000-0000-000000000006', 3);
